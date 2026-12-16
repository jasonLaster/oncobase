import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { requireSite } from "./lib/site";
import { patchDocument } from "./lib/documentMeta";
import {
  EMBEDDING_LEASE_MS,
  EMBEDDING_MAX_ATTEMPTS,
  EMBEDDING_STATS_CAP,
  embeddingQueueStats,
  embeddingRetryDelayMs,
  embeddingWorkerState,
  enqueueEmbedding,
  reclaimExpiredEmbeddingJobs,
  scheduleEmbeddingWorker,
  wakeEmbeddingWorker,
} from "./lib/embeddingQueue";
import type { EmbeddingQueueTelemetry } from "../shared/embedding-telemetry";

// Every function here is internal: the worker, the cron and operators
// (`npx convex run embeddingQueue:status`) call them. No public endpoint
// touches the queue or the OpenAI key.

export const RETENTION_MS = 7 * 86400_000;
const PURGE_BATCH_SIZE = 200;
const MAX_CHAINED_BATCHES = 50;

const failureKind = v.union(v.literal("rateLimit"), v.literal("auth"), v.literal("timeout"), v.literal("other"));
const failureCounts = v.object({ rateLimit: v.number(), auth: v.number(), timeout: v.number(), other: v.number() });

/** Take up to `limit` ready jobs and lease them to the calling worker. */
export const claim = internalMutation({
  args: { limit: v.number() },
  handler: async (ctx, { limit }) => {
    const now = Date.now();
    const { deadLettered } = await reclaimExpiredEmbeddingJobs(ctx, now);
    // eslint-disable-next-line no-restricted-syntax -- One worker serves every site; readiness, not tenant, selects jobs.
    const ready = await ctx.db.query("embeddingJobs").withIndex("by_state_runAt", q => q.eq("state", "pending").lte("runAt", now)).take(Math.max(0, Math.min(limit, 100)));
    for (const job of ready) await ctx.db.patch(job._id, { state: "running", runAt: now + EMBEDDING_LEASE_MS });
    const state = await embeddingWorkerState(ctx);
    // Running: further enqueues must not start a second chain.
    if (state) await ctx.db.patch(state._id, { scheduledFor: now });
    else await ctx.db.insert("embeddingQueueState", { key: "worker", scheduledFor: now });
    return {
      deadLettered,
      jobs: ready.map(job => ({ jobId: job._id, contentHash: job.contentHash, attempts: job.attempts })),
      rateLimit: state?.rateLimitResetAt !== undefined && state.rateLimitResetAt > now
        ? { remaining: state.rateLimitRemaining, resetAt: state.rateLimitResetAt }
        : undefined,
    };
  },
});

/** The text to embed for a claimed job, or why there is nothing to do. The
 * unredacted source is embedded when stored, as the CLI always has. */
export const load = internalQuery({
  args: { jobId: v.id("embeddingJobs"), contentHash: v.string() },
  handler: async (ctx, { jobId, contentHash }) => {
    const job = await ctx.db.get(jobId);
    if (!job || job.contentHash !== contentHash) return { status: "superseded" as const };
    const doc = await ctx.db.get(job.documentId);
    if (!doc || doc.deletedAt !== undefined || doc.contentHash !== contentHash || doc.embeddingHash === contentHash) return { status: "stale" as const };
    return { status: "ready" as const, text: doc.rawContent ?? doc.content };
  },
});

/** Write a vector if the job and the document still carry the hash it was
 * computed for; otherwise drop it. */
export const complete = internalMutation({
  args: { jobId: v.id("embeddingJobs"), contentHash: v.string(), embedding: v.optional(v.array(v.float64())) },
  handler: async (ctx, { jobId, contentHash, embedding }) => {
    const job = await ctx.db.get(jobId);
    // Re-enqueued for newer content while this run worked: leave the new job.
    if (!job || job.contentHash !== contentHash) return "superseded" as const;
    await ctx.db.delete(job._id);
    const doc = await ctx.db.get(job.documentId);
    if (!embedding || !doc || doc.deletedAt !== undefined || doc.contentHash !== contentHash || doc.embeddingHash === contentHash) return "stale" as const;
    await patchDocument(ctx, doc, { embedding, embeddingHash: contentHash });
    return "embedded" as const;
  },
});

/** Return jobs to the queue after a failure, or before they were started. A
 * job's own failures (`countAttempt`) back off exponentially and dead-letter
 * at EMBEDDING_MAX_ATTEMPTS; queue-wide conditions (rate limit, auth) wait
 * `retryAfterMs` without using an attempt. */
export const settle = internalMutation({
  args: { jobs: v.array(v.object({ jobId: v.id("embeddingJobs"), contentHash: v.string(), kind: v.optional(failureKind), countAttempt: v.boolean(), retryAfterMs: v.optional(v.number()) })) },
  handler: async (ctx, { jobs }) => {
    const now = Date.now();
    let deadLettered = 0;
    for (const { jobId, contentHash, kind, countAttempt, retryAfterMs } of jobs) {
      const job = await ctx.db.get(jobId);
      if (!job || job.contentHash !== contentHash || job.state !== "running") continue;
      const attempts = job.attempts + (countAttempt ? 1 : 0);
      if (attempts >= EMBEDDING_MAX_ATTEMPTS) {
        deadLettered++;
        await ctx.db.patch(job._id, { state: "dead", attempts, runAt: now, ...(kind ? { lastError: kind } : {}) });
        continue;
      }
      const delay = Math.max(retryAfterMs ?? 0, countAttempt ? embeddingRetryDelayMs(attempts) : 0);
      await ctx.db.patch(job._id, { state: "pending", attempts, runAt: now + delay, ...(kind ? { lastError: kind } : {}) });
    }
    return { deadLettered };
  },
});

const batchArgs = {
  startedAt: v.number(), noKey: v.optional(v.boolean()), claimed: v.number(), embedded: v.number(), stale: v.number(),
  failures: failureCounts, deadLettered: v.number(), tokens: v.number(),
  /** Earliest time the whole queue may run again (rate limit, auth, no key). */
  holdUntil: v.optional(v.number()),
  rateLimit: v.optional(v.object({ remaining: v.optional(v.number()), resetAt: v.number() })),
};

/** End a worker run: schedule the next one (or go idle) in the same
 * transaction that observes the queue, so an enqueue can never be missed, and
 * record the batch. Returns the event, or null for a run with nothing to report. */
export const finishRun = internalMutation({
  args: batchArgs,
  handler: async (ctx, batch): Promise<EmbeddingQueueTelemetry | null> => {
    const now = Date.now();
    const state = await embeddingWorkerState(ctx);
    // eslint-disable-next-line no-restricted-syntax -- One worker serves every site; the next ready job decides when it runs.
    const next = await ctx.db.query("embeddingJobs").withIndex("by_state_runAt", q => q.eq("state", "pending")).first();
    // eslint-disable-next-line no-restricted-syntax -- Same: a running job whose lease lapses needs a run to reclaim it.
    const leased = await ctx.db.query("embeddingJobs").withIndex("by_state_runAt", q => q.eq("state", "running")).first();
    const candidates = [next?.runAt, leased ? leased.runAt + 1 : undefined].filter((at): at is number => at !== undefined);
    const nextAt = candidates.length ? Math.max(Math.min(...candidates), batch.holdUntil ?? 0) : undefined;
    await scheduleEmbeddingWorker(ctx, state, nextAt);
    const current = state ? await ctx.db.get(state._id) : await embeddingWorkerState(ctx);
    if (current && batch.rateLimit) await ctx.db.patch(current._id, { rateLimitRemaining: batch.rateLimit.remaining, rateLimitResetAt: batch.rateLimit.resetAt });

    const stats = await embeddingQueueStats(ctx, undefined, now);
    const queueDepth = stats.pending + stats.running;
    const failed = batch.failures.rateLimit + batch.failures.auth + batch.failures.timeout + batch.failures.other;
    const outcome: EmbeddingQueueTelemetry["outcome"] = batch.noKey ? "no-key"
      : batch.claimed === 0 ? "idle"
      : batch.failures.auth ? "auth"
      : batch.failures.rateLimit ? "rate-limited"
      : failed === 0 ? "ok"
      : batch.embedded + batch.stale > 0 ? "partial" : "failed";
    // Idle runs (an old CLI already embedded everything) and no-key runs with
    // nothing waiting are not worth a row.
    if (outcome === "idle" && batch.deadLettered === 0) return null;
    if (outcome === "no-key" && queueDepth === 0) return null;
    const event: EmbeddingQueueTelemetry = {
      version: 1, startedAt: batch.startedAt, durationMs: Math.max(0, now - batch.startedAt), outcome,
      claimed: batch.claimed, embedded: batch.embedded, stale: batch.stale, failures: batch.failures,
      deadLettered: batch.deadLettered, tokens: batch.tokens,
      queueDepth, ...(stats.capped ? { depthCapped: true } : {}), oldestPendingAgeMs: queueDepth ? stats.oldestPendingAgeMs : 0, deadLetterDepth: stats.dead,
      ...(nextAt !== undefined ? { nextRunInMs: Math.max(0, nextAt - now) } : {}),
    };
    const { version: _version, ...row } = event;
    await ctx.db.insert("embeddingQueueEvents", row);
    return event;
  },
});

/** Cron, every minute: reclaim jobs whose worker died and start the chain if
 * work is waiting and nothing is scheduled. Reads two rows when idle. */
export const ensureWorker = internalMutation({
  args: {},
  handler: async (ctx) => {
    await reclaimExpiredEmbeddingJobs(ctx);
    // eslint-disable-next-line no-restricted-syntax -- One worker serves every site.
    const waiting = await ctx.db.query("embeddingJobs").withIndex("by_state_runAt", q => q.eq("state", "pending")).first();
    if (!waiting) return { scheduled: false };
    return { scheduled: await wakeEmbeddingWorker(ctx, Math.max(0, waiting.runAt - Date.now())) };
  },
});

/** Operator: run the worker now, e.g. right after setting OPENAI_API_KEY.
 * `npx convex run embeddingQueue:kick` */
export const kick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    // eslint-disable-next-line no-restricted-syntax -- One worker serves every site; an operator lifts the queue-wide hold.
    for (const job of await ctx.db.query("embeddingJobs").withIndex("by_state_runAt", q => q.eq("state", "pending").gt("runAt", now)).take(EMBEDDING_STATS_CAP)) {
      await ctx.db.patch(job._id, { runAt: now });
    }
    const state = await embeddingWorkerState(ctx);
    if (state) await ctx.db.patch(state._id, { rateLimitRemaining: undefined, rateLimitResetAt: undefined });
    await wakeEmbeddingWorker(ctx, 0, true);
    return null;
  },
});

/** Operator status: `npx convex run embeddingQueue:status '{"siteSlug":"diana"}'`.
 * Counts only. */
export const status = internalQuery({
  args: { siteSlug: v.optional(v.string()) },
  handler: async (ctx, { siteSlug }) => {
    let siteId: Id<"sites"> | undefined;
    if (siteSlug !== undefined) {
      const site = await requireSite(ctx, siteSlug);
      if (!site.siteId) return null;
      siteId = site.siteId;
    }
    const stats = await embeddingQueueStats(ctx, siteId);
    const state = await embeddingWorkerState(ctx);
    // eslint-disable-next-line no-restricted-syntax -- Deployment-wide dead letters; filtered to one site below when asked.
    const dead = (await ctx.db.query("embeddingJobs").withIndex("by_state_enqueued", q => q.eq("state", "dead")).take(EMBEDDING_STATS_CAP))
      .filter(job => !siteId || job.siteId === siteId);
    const deadByLastError: Record<string, number> = {};
    for (const job of dead) deadByLastError[job.lastError ?? "unknown"] = (deadByLastError[job.lastError ?? "unknown"] ?? 0) + 1;
    return {
      ...stats,
      deadByLastError,
      keyConfigured: Boolean(process.env.OPENAI_API_KEY),
      worker: { scheduledFor: state?.scheduledFor ?? null, rateLimitResetAt: state?.rateLimitResetAt ?? null },
    };
  },
});

/** Operator: give dead-lettered jobs another full set of attempts.
 * `npx convex run embeddingQueue:retryDeadLettered '{"siteSlug":"diana"}'` */
export const retryDeadLettered = internalMutation({
  args: { siteSlug: v.optional(v.string()), limit: v.optional(v.number()) },
  handler: async (ctx, { siteSlug, limit = 500 }) => {
    let siteId: Id<"sites"> | undefined;
    if (siteSlug !== undefined) {
      const site = await requireSite(ctx, siteSlug);
      if (!site.siteId) return { retried: 0, more: false };
      siteId = site.siteId;
    }
    const now = Date.now();
    const take = Math.max(1, Math.min(limit, 1000));
    // eslint-disable-next-line no-restricted-syntax -- Deployment-wide dead letters; filtered to one site below when asked.
    const dead = await ctx.db.query("embeddingJobs").withIndex("by_state_enqueued", q => q.eq("state", "dead")).take(siteId ? EMBEDDING_STATS_CAP : take + 1);
    const selected = dead.filter(job => !siteId || job.siteId === siteId);
    for (const job of selected.slice(0, take)) await ctx.db.patch(job._id, { state: "pending", attempts: 0, runAt: now, lastError: undefined });
    const retried = Math.min(selected.length, take);
    if (retried) await wakeEmbeddingWorker(ctx, 0);
    return { retried, more: selected.length > take };
  },
});

/** Operator backfill: enqueue every live document of a site whose embedding
 * is missing or stale (e.g. once after deploy, for pages chat edited before
 * the queue existed). Chains itself one page at a time.
 * `npx convex run embeddingQueue:enqueueMissing '{"siteSlug":"diana"}'` */
export const enqueueMissing = internalMutation({
  args: { siteSlug: v.string(), cursor: v.optional(v.union(v.string(), v.null())), numItems: v.optional(v.number()), enqueued: v.optional(v.number()) },
  handler: async (ctx, { siteSlug, cursor = null, numItems = 200, enqueued = 0 }): Promise<{ enqueued: number; isDone: boolean }> => {
    const site = await requireSite(ctx, siteSlug);
    const siteId = site.siteId;
    if (!siteId) return { enqueued, isDone: true };
    const pageSize = Math.max(1, Math.min(numItems, 500));
    let page: Array<{ _id: Id<"documents">; siteId?: Id<"sites">; contentHash?: string; embeddingHash?: string; deletedAt?: number }>;
    let next: { isDone: boolean; continueCursor: string };
    if (site.site?.documentMetaReadyAt) {
      // Body-free rows: the backfill reads no content or vectors.
      // eslint-disable-next-line no-restricted-syntax -- Site resolved above; the index is scoped by siteId.
      const result = await ctx.db.query("documentMeta").withIndex("by_site_slug", q => q.eq("siteId", siteId)).paginate({ cursor, numItems: pageSize });
      page = result.page.map(row => ({ _id: row.documentId, siteId: row.siteId, contentHash: row.contentHash, embeddingHash: row.embeddingHash, deletedAt: row.deletedAt }));
      next = result;
    } else {
      // eslint-disable-next-line no-restricted-syntax -- Site resolved above; the index is scoped by siteId.
      const result = await ctx.db.query("documents").withIndex("by_site_slug", q => q.eq("siteId", siteId)).paginate({ cursor, numItems: Math.min(pageSize, 50) });
      page = result.page;
      next = result;
    }
    let added = 0;
    for (const doc of page) if (await enqueueEmbedding(ctx, doc)) added++;
    if (!next.isDone) await ctx.scheduler.runAfter(0, internal.embeddingQueue.enqueueMissing, { siteSlug, cursor: next.continueCursor, numItems: pageSize, enqueued: enqueued + added });
    else console.info("publish.embeddings.backfill", JSON.stringify({ enqueued: enqueued + added }));
    return { enqueued: enqueued + added, isDone: next.isDone };
  },
});

/** `npx convex run embeddingQueue:listEvents '{"sinceMs": 86400000}'` */
export const listEvents = internalQuery({
  args: { sinceMs: v.optional(v.number()) },
  handler: async (ctx, { sinceMs = RETENTION_MS }) => {
    // eslint-disable-next-line no-restricted-syntax -- Deployment-wide batch history; rows hold counts only.
    const rows = await ctx.db.query("embeddingQueueEvents").withIndex("by_started", q => q.gte("startedAt", Date.now() - sinceMs)).take(5000);
    return rows.map(({ _id, _creationTime, ...row }) => row);
  },
});

export const purgeExpiredEvents = internalMutation({
  args: { batches: v.optional(v.number()) },
  handler: async (ctx, { batches = 0 }): Promise<{ deleted: number }> => {
    // eslint-disable-next-line no-restricted-syntax -- Cross-tenant maintenance by design: age, not tenant, selects rows.
    const expired = await ctx.db.query("embeddingQueueEvents").withIndex("by_started", q => q.lt("startedAt", Date.now() - RETENTION_MS)).take(PURGE_BATCH_SIZE);
    await Promise.all(expired.map(row => ctx.db.delete(row._id)));
    if (expired.length === PURGE_BATCH_SIZE && batches + 1 < MAX_CHAINED_BATCHES) {
      await ctx.scheduler.runAfter(0, internal.embeddingQueue.purgeExpiredEvents, { batches: batches + 1 });
    }
    return { deleted: expired.length };
  },
});
