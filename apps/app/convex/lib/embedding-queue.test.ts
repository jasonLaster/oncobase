/* eslint-disable no-restricted-syntax -- fixture inspection of raw queue and document tables inside t.run, not a tenant read path. */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { drainScheduled } from "./drain-scheduled.testutil";
import { EMBEDDING_MAX_ATTEMPTS, EMBEDDING_NO_KEY_RETRY_MS } from "./embeddingQueue";

const modules = {
  "../documents.ts": () => import("../documents"),
  "../embeddingQueue.ts": () => import("../embeddingQueue"),
  "../embeddingWorker.ts": () => import("../embeddingWorker"),
  "../_generated/server.js": () => import("../_generated/server"),
};
const service = { issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" };
const siteRow = (slug: string) => ({
  slug, name: slug, ownerEmail: "owner@example.test", status: "active" as const, domains: [], publishTokenHash: "fixture",
  config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
  quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
});
const vector = (value: number) => Array.from({ length: 1536 }, (_, i) => (i === 0 ? value : 0));

type FetchCall = { url: string; body: any };
const realFetch = globalThis.fetch;
const saved = { key: process.env.OPENAI_API_KEY, origin: process.env.WIKI_TELEMETRY_ORIGIN };
let calls: FetchCall[] = [];
let respond: (call: FetchCall) => Response | Promise<Response> = () => Response.json({});

beforeEach(() => {
  calls = [];
  process.env.OPENAI_API_KEY = "sk-synthetic-test-key";
  delete process.env.WIKI_TELEMETRY_ORIGIN;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(call);
    return respond(call);
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (saved.key === undefined) delete process.env.OPENAI_API_KEY; else process.env.OPENAI_API_KEY = saved.key;
  if (saved.origin !== undefined) process.env.WIKI_TELEMETRY_ORIGIN = saved.origin;
});

const ok = (value = 0.5) => (call: FetchCall) => Response.json(
  { data: (Array.isArray(call.body.input) ? call.body.input : [call.body.input]).map((_: string, index: number) => ({ index, embedding: vector(value) })) },
  { headers: { "x-ratelimit-limit-tokens": "5000000", "x-ratelimit-remaining-tokens": "4999000", "x-ratelimit-reset-tokens": "12ms" } },
);

async function setup() {
  const t = convexTest(schema, modules).withIdentity(service);
  await t.run(async ctx => { await ctx.db.insert("sites", siteRow("alpha")); });
  return t;
}
type T = Awaited<ReturnType<typeof setup>>;
const publish = (t: T, slug: string, content: string) =>
  t.mutation(api.documents.upsert, { siteSlug: "alpha", slug, title: slug, content, tags: [], contentHash: `h:${content}` });
const jobs = (t: T) => t.run(ctx => ctx.db.query("embeddingJobs").collect());
const doc = (t: T, slug: string) => t.run(ctx => ctx.db.query("documents").withIndex("by_slug", q => q.eq("slug", slug)).first());
const events = (t: T) => t.run(ctx => ctx.db.query("embeddingQueueEvents").collect());
/** Stop the debounced kick and manifest builds; tests run the worker by hand. */
const quiesce = (t: T) => drainScheduled(t);
const makeReady = (t: T) => t.run(async ctx => { for (const job of await ctx.db.query("embeddingJobs").collect()) if (job.state === "pending") await ctx.db.patch(job._id, { runAt: 0 }); });

test("a changed document is enqueued in its upsert transaction; unchanged or already-embedded content is not", async () => {
  const t = await setup();
  await publish(t, "page", "one");
  let queued = await jobs(t);
  expect(queued).toMatchObject([{ contentHash: "h:one", state: "pending", attempts: 0 }]);
  // Writes never touch the shared worker row; the minute cron starts the worker, once.
  expect(await t.run(ctx => ctx.db.query("embeddingQueueState").first())).toBeNull();
  expect(await t.mutation(internal.embeddingQueue.ensureWorker, {})).toEqual({ scheduled: true });
  expect(await t.mutation(internal.embeddingQueue.ensureWorker, {})).toEqual({ scheduled: false });

  await publish(t, "page", "one");
  expect(await jobs(t)).toHaveLength(1);

  // An older CLI embeds inline: its vector for the current content completes the job.
  await t.mutation(api.documents.upsertEmbedding, { siteSlug: "alpha", slug: "page", embedding: vector(1), embeddingHash: "h:one" });
  expect(await jobs(t)).toHaveLength(0);
  await publish(t, "page", "one");
  expect(await jobs(t)).toHaveLength(0);

  // New content replaces the job; a second page gets its own.
  await publish(t, "page", "two");
  await publish(t, "other", "x");
  queued = await jobs(t);
  expect(queued.map(job => job.contentHash).sort()).toEqual(["h:two", "h:x"]);
  await quiesce(t);
});

test("the worker embeds the stored source with the shared model, writes the vector and records a content-free event", async () => {
  const t = await setup();
  await publish(t, "secret-slug", "SOURCE_BODY");
  await quiesce(t);
  respond = ok();
  await t.action(internal.embeddingWorker.run, {});
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe("https://api.openai.com/v1/embeddings");
  expect(calls[0].body).toEqual({ model: "text-embedding-3-small", input: ["SOURCE_BODY"] });
  const stored = await doc(t, "secret-slug");
  expect(stored?.embeddingHash).toBe("h:SOURCE_BODY");
  expect(stored?.embedding?.[0]).toBe(0.5);
  expect(await jobs(t)).toHaveLength(0);
  const [event] = await events(t);
  expect(event).toMatchObject({ outcome: "ok", claimed: 1, embedded: 1, stale: 0, queueDepth: 0, deadLetterDepth: 0, failures: { rateLimit: 0, auth: 0, timeout: 0, other: 0 } });
  expect(event.tokens).toBeGreaterThan(0);
  expect(JSON.stringify(event)).not.toMatch(/secret-slug|SOURCE_BODY|openai/);
  await quiesce(t);
});

test("a vector computed for content that changed meanwhile is dropped and the newer content stays queued", async () => {
  const t = await setup();
  await publish(t, "page", "old");
  await quiesce(t);
  respond = async call => {
    await publish(t, "page", "new");
    return ok()(call);
  };
  await t.action(internal.embeddingWorker.run, {});
  const stored = await doc(t, "page");
  expect(stored?.content).toBe("new");
  expect(stored?.embedding).toBeUndefined();
  expect(stored?.embeddingHash).toBeUndefined();
  expect(await jobs(t)).toMatchObject([{ contentHash: "h:new", state: "pending", attempts: 0 }]);
  expect((await events(t)).at(-1)).toMatchObject({ outcome: "ok", claimed: 1, embedded: 0, stale: 1, queueDepth: 1 });
  await quiesce(t);

  // A deleted page's job is dropped without an OpenAI call.
  await t.mutation(api.documents.deleteBySlug, { siteSlug: "alpha", slug: "page" });
  calls = [];
  await t.action(internal.embeddingWorker.run, {});
  expect(calls).toHaveLength(0);
  expect(await jobs(t)).toHaveLength(0);
  expect((await events(t)).at(-1)).toMatchObject({ claimed: 1, stale: 1, embedded: 0 });
  await quiesce(t);
});

test("a document's own failures back off, then dead-letter; operators see and retry them", async () => {
  const t = await setup();
  await publish(t, "page", "body");
  await quiesce(t);
  respond = () => new Response(JSON.stringify({ error: { code: "server_error" } }), { status: 500 });
  const before = Date.now();
  await t.action(internal.embeddingWorker.run, {});
  let [job] = await jobs(t);
  expect(job).toMatchObject({ state: "pending", attempts: 1, lastError: "other" });
  expect(job.runAt).toBeGreaterThanOrEqual(before + 30_000);
  expect((await events(t)).at(-1)).toMatchObject({ outcome: "failed", failures: { other: 1 }, queueDepth: 1 });

  for (let attempt = 2; attempt <= EMBEDDING_MAX_ATTEMPTS; attempt++) {
    await makeReady(t);
    await t.action(internal.embeddingWorker.run, {});
  }
  [job] = await jobs(t);
  expect(job).toMatchObject({ state: "dead", attempts: EMBEDDING_MAX_ATTEMPTS, lastError: "other" });
  expect((await events(t)).at(-1)).toMatchObject({ deadLettered: 1, deadLetterDepth: 1, queueDepth: 0 });
  // Dead jobs are not retried by the worker.
  calls = [];
  await t.action(internal.embeddingWorker.run, {});
  expect(calls).toHaveLength(0);
  expect(await t.query(internal.embeddingQueue.status, { siteSlug: "alpha" })).toMatchObject({ pending: 0, running: 0, dead: 1, deadByLastError: { other: 1 }, keyConfigured: true });

  expect(await t.mutation(internal.embeddingQueue.retryDeadLettered, { siteSlug: "alpha" })).toEqual({ retried: 1, more: false });
  await quiesce(t);
  respond = ok();
  await t.action(internal.embeddingWorker.run, {});
  expect((await doc(t, "page"))?.embeddingHash).toBe("h:body");
  expect(await jobs(t)).toHaveLength(0);
  await quiesce(t);
});

test("a rate limit holds the queue for the advertised time without spending attempts", async () => {
  const t = await setup();
  await publish(t, "a", "one");
  await publish(t, "b", "two");
  await quiesce(t);
  respond = () => new Response(JSON.stringify({ error: { code: "rate_limit_exceeded" } }), { status: 429, headers: { "retry-after": "7", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "7s" } });
  const before = Date.now();
  await t.action(internal.embeddingWorker.run, {});
  const queued = await jobs(t);
  expect(queued.every(job => job.state === "pending" && job.attempts === 0)).toBe(true);
  expect(queued.every(job => job.runAt >= before + 6_000)).toBe(true);
  expect((await events(t)).at(-1)).toMatchObject({ outcome: "rate-limited", claimed: 2, embedded: 0 });
  expect((await events(t)).at(-1)?.failures.rateLimit).toBeGreaterThanOrEqual(1);
  const state = await t.run(ctx => ctx.db.query("embeddingQueueState").first());
  expect(state?.rateLimitResetAt).toBeGreaterThanOrEqual(before + 6_000);
  expect(state?.scheduledFor).toBeGreaterThanOrEqual(before + 6_000);
  await quiesce(t);
});

test("without OPENAI_API_KEY the queue stays pending, warns once per run and backs off", async () => {
  const t = await setup();
  await publish(t, "page", "body");
  await quiesce(t);
  delete process.env.OPENAI_API_KEY;
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args.join(" ")); };
  try {
    const before = Date.now();
    await t.action(internal.embeddingWorker.run, {});
    await t.action(internal.embeddingWorker.run, {});
    expect(calls).toHaveLength(0);
    expect(warnings.filter(w => w.includes("OPENAI_API_KEY"))).toHaveLength(2);
    expect(await jobs(t)).toMatchObject([{ state: "pending", attempts: 0 }]);
    expect((await events(t)).map(event => event.outcome)).toEqual(["no-key", "no-key"]);
    const state = await t.run(ctx => ctx.db.query("embeddingQueueState").first());
    expect(state?.scheduledFor).toBeGreaterThanOrEqual(before + EMBEDDING_NO_KEY_RETRY_MS);
    // The cron does not cut the hold short.
    await publish(t, "page", "body two");
    expect(await t.mutation(internal.embeddingQueue.ensureWorker, {})).toEqual({ scheduled: false });
    expect((await t.run(ctx => ctx.db.query("embeddingQueueState").first()))?.scheduledFor).toBe(state?.scheduledFor);
  } finally { console.warn = warn; }
  await quiesce(t);
});

test("the backfill enqueues every live page whose vector is missing or stale; events purge after a week", async () => {
  const t = await setup();
  await publish(t, "a", "one");
  await publish(t, "b", "two");
  await t.mutation(api.documents.upsertEmbedding, { siteSlug: "alpha", slug: "b", embedding: vector(1), embeddingHash: "h:two" });
  await t.run(async ctx => { for (const job of await ctx.db.query("embeddingJobs").collect()) await ctx.db.delete(job._id); });
  expect(await t.mutation(internal.embeddingQueue.enqueueMissing, { siteSlug: "alpha" })).toEqual({ enqueued: 1, isDone: true });
  expect((await jobs(t)).map(job => job.contentHash)).toEqual(["h:one"]);

  await t.run(ctx => ctx.db.insert("embeddingQueueEvents", { startedAt: Date.now() - 8 * 86400_000, durationMs: 1, outcome: "embedded", claimed: 1, embedded: 1, stale: 0, deadLettered: 0, tokens: 1,
    failures: { rateLimit: 0, auth: 0, timeout: 0, other: 0 }, queueDepth: 0, oldestPendingAgeMs: 0, deadLetterDepth: 0 }));
  expect(await t.mutation(internal.embeddingQueue.purgeExpiredEvents, {})).toEqual({ deleted: 1 });
  await quiesce(t);
});
