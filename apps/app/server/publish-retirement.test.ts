import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { drainScheduled } from "../convex/lib/drain-scheduled.testutil";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "../convex/lib/serviceAuth";
import { handlePublishRequest } from "./publish-api";

const runId = "scoped:11111111-1111-1111-1111-111111111111";
const manifest = { documents: [], assets: [] };
const siteSlug = "alpha";

async function fixture() {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../convex/documents"),
    "../sites.ts": () => import("../convex/sites"),
    "../_generated/server.js": () => import("../convex/_generated/server"),
  }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  const seed = (slug: string) => t.run(ctx => ctx.db.insert("sites", {
    slug, name: slug, status: "active", ownerEmail: "owner@example.test", domains: [],
    publishTokenHash: "sha256:" + createHash("sha256").update(slug).digest("hex"),
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
    manifestRevision: 10, manifestBuildQueuedAt: Date.now(),
  }));
  const siteId = await seed(siteSlug);
  const other = await seed("beta");
  const old = await t.run(async ctx => {
    const doc = { slug: "old", title: "Private title", content: "Restricted text", tags: [], updatedAt: 1, sensitive: true };
    await ctx.db.insert("documents", { siteId: other, ...doc });
    await ctx.db.insert("documents", { siteId, ...doc, slug: "live" });
    await ctx.db.insert("documents", { siteId, ...doc, slug: "gone", deletedAt: 5 });
    const common = { siteId, blobUrl: "https://example.test/asset", sizeBytes: 10, uploadedAt: 1, sensitive: true };
    await ctx.db.insert("pdfAssets", { ...common, path: "old.PDF", ownerSlugs: ["old", "gone"] });
    await ctx.db.insert("fileAssets", { ...common, path: "shared.png", ownerSlugs: ["old", "live"] });
    await ctx.db.insert("fileAssets", { ...common, path: "live.png", ownerSlugs: [] });
    await ctx.db.insert("fileAssets", { ...common, path: "legacy.png" });
    await ctx.db.insert("fileAssets", { ...common, path: "incoming.png", ownerSlugs: [] });
    await ctx.db.insert("fileAssets", { ...common, path: "untouched.png", ownerSlugs: ["old"] });
    return ctx.db.insert("documents", { siteId, ...doc, embedding: [1], embeddingHash: "v" });
  });
  const request = (step: string, args: object, token = siteSlug) => handlePublishRequest({ step, client: t as never,
    request: new Request("http://localhost/api/publish/" + step, { method: "POST",
      headers: { Authorization: "Bearer " + token, "X-Publisher-Version": "1" },
      body: JSON.stringify({ siteSlug, runId, ...args }) }),
  });
  const site = () => t.run(ctx => ctx.db.get(siteId));
  return { t, siteId, old, request, site };
}

test("retirement uses the site lease and journal, clears restricted vectors and retains live owners", async () => {
  const { t, old, request, site } = await fixture();
  try {
    const retire = { paths: ["old.PDF", "shared.png", "old.mdx", "live.png", "legacy.png", "incoming.png", "gone.md", "missing.md"],
      referenced: ["incoming.png"] };
    const plan = ["remove", "owned", "remove", "owned", "unknown", "owned", "absent", "absent"];
    const dry = await request("scoped/begin", { manifest, retire, dryRun: true });
    const result = await dry.json();
    expect(result.retirement).toEqual(plan);
    expect(JSON.stringify(result)).not.toMatch(/Private title|Restricted text/);
    expect((await site())!.publishRunId).toBeUndefined();
    expect((await t.run(ctx => ctx.db.get(old)))!.deletedAt).toBeUndefined();
    const begin = await request("scoped/begin", { manifest, retire });
    expect((await begin.json()).retirement).toEqual(plan);
    expect((await site())!.publishRunId).toBe(runId);
    await expect(t.mutation(api.documents.retireBatch, { siteSlug, runId, paths: ["live.md"] })).rejects.toThrow("outside");
    await expect(t.mutation(api.documents.retireBatch, { siteSlug, runId, paths: ["old.PDF"] })).rejects.toThrow("owned");
    await expect(t.mutation(api.documents.retireBatch, { siteSlug, runId: "scoped:other", paths: ["old.mdx"] })).rejects.toThrow("does not own");
    const finish = await request("scoped/finish", { retire: { paths: ["old.PDF", "old.mdx"], count: 2 } });
    expect(await finish.json()).toMatchObject({ ok: true, revision: 11, retiredCount: 2 });
    const doc = await t.run(ctx => ctx.db.get(old));
    expect(doc!.deletedAt).toBeNumber();
    expect(doc!.embedding).toBeUndefined();
    expect(doc!.embeddingHash).toBeUndefined();
    expect((await t.run(ctx => ctx.db.query("documentMeta").first()))!.deletedAt).toEqual(doc!.deletedAt);
    expect(await t.query(internal.documents.searchHitsByIds, { siteSlug, ids: [old], includeSensitive: true })).toEqual([null]);
    expect(await t.query(internal.documents.internal_publisherManifestPages, { siteSlug, slugs: ["old"] })).toEqual([null]);
    expect((await t.run(ctx => ctx.db.query("pdfAssets").first()))!.deletedAt).toBeNumber();
    expect((await t.run(ctx => ctx.db.query("fileAssets").collect())).every(row => !row.deletedAt)).toBe(true);
    expect((await t.query(api.documents.publisherState, { siteSlug: "beta", slugs: ["old"], assets: [] })).documents[0].exists).toBe(true);
    expect((await t.run(ctx => ctx.db.query("publishChanges").collect())).map(row => row.key).sort()).toEqual(["old", "pdf:old.PDF"]);
    const repeat = await request("scoped/begin", { manifest, retire, runId: "scoped:22222222-2222-2222-2222-222222222222" });
    expect((await repeat.json()).retirement).toEqual(plan.map(status => status === "remove" ? "absent" : status));
    const noop = await request("scoped/finish", { runId: "scoped:22222222-2222-2222-2222-222222222222", retire: { paths: [], count: 0 } });
    expect(await noop.json()).toMatchObject({ retiredCount: 0, revision: 11 });
    expect((await t.run(ctx => ctx.db.get(old)))!.deletedAt).toBe(doc!.deletedAt);
  } finally { await drainScheduled(t); }
});

test("retirement rejects bad credentials, malformed or overlapping scopes, plain runs and changed confirmations", async () => {
  const { t, old, request, site } = await fixture();
  try {
    const retire = { paths: ["old.md"], referenced: [] };
    expect((await request("scoped/begin", { manifest, retire }, "beta")).status).toBe(401);
    for (const paths of [["../old.md"], ["old.md", "old.mdx"], ["*.md"], []]) {
      expect((await request("scoped/begin", { manifest, retire: { ...retire, paths } })).status).toBe(400);
    }
    expect((await request("begin", { manifest, retire })).status).toBe(400);
    expect((await request("scoped/begin", { manifest: { ...manifest, documents: [{ slug: "old", hash: "v" }] }, retire })).status).toBe(400);
    expect((await site())!.publishRunId).toBeUndefined();
    expect((await request("scoped/begin", { manifest })).status).toBe(200);
    expect((await request("scoped/finish", { retire: { paths: retire.paths, count: 1 } })).status).toBe(409);
    await expect(t.mutation(api.documents.retireBatch, { siteSlug, runId, paths: retire.paths })).rejects.toThrow("outside");
    await request("scoped/abort", {});
    for (const confirmation of [{ paths: retire.paths, count: 0 }, { paths: ["live.md"], count: 1 }]) {
      expect((await request("scoped/begin", { manifest, retire })).status).toBe(200);
      expect((await request("scoped/finish", {})).status).toBe(409);
      expect((await request("scoped/finish", { retire: confirmation })).status).toBe(409);
      expect((await site())!.publishRunId).toBeUndefined();
      expect((await t.run(ctx => ctx.db.get(old)))!.deletedAt).toBeUndefined();
    }
  } finally { await drainScheduled(t); }
});

test("a 233-page, 833-asset retirement stays scoped across query and mutation batches", async () => {
  const { t, siteId, request, site } = await fixture();
  try {
    const docs = Array.from({ length: 233 }, (_, i) => `wiki/research/reviews/old/${i}-review`);
    const assets = Array.from({ length: 833 }, (_, i) => `sources/research/reviews/old/${i}-image.png`);
    await t.run(async ctx => {
      for (const slug of docs) {
        await ctx.db.insert("documents", { siteId, slug, title: "Title", content: "Body", tags: [], updatedAt: 1 });
      }
      for (const path of assets) {
        await ctx.db.insert("fileAssets", { siteId, path, blobUrl: "https://example.test/blob", sizeBytes: 1,
          ownerSlugs: [docs[0]], sensitive: false, uploadedAt: 1 });
      }
    });
    const paths = [...assets, ...docs.map(slug => slug + ".md")];
    const retire = { paths, referenced: [] };
    const begin = await request("scoped/begin", { manifest, retire });
    expect((await begin.json()).retirement).toEqual(Array(1066).fill("remove"));
    const finish = await request("scoped/finish", { retire: { paths, count: 1066 } });
    expect(await finish.json()).toMatchObject({ ok: true, retiredCount: 1066, revision: 11 });
    expect((await site())!.publishRunId).toBeUndefined();
    expect((await t.run(ctx => ctx.db.query("documents").collect())).filter(row => row.deletedAt && row.slug !== "gone")).toHaveLength(233);
    expect((await t.run(ctx => ctx.db.query("fileAssets").collect())).filter(row => row.deletedAt)).toHaveLength(833);
  } finally { await drainScheduled(t); }
}, 30000);
