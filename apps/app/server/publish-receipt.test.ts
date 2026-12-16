import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { convexTest } from "convex-test";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { drainScheduled } from "../convex/lib/drain-scheduled.testutil";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "../convex/lib/serviceAuth";
import { handlePublishRequest } from "./publish-api";

// End to end against real Convex functions: a scoped run's finish requests a
// receipt, the full and delta builders write it in their install transaction,
// and the publisher's readiness check reads it instead of the snapshot.
const siteSlug = "alpha";
const scope = { documents: ["pub", "secret", "never-written"], assets: ["pdf:a.pdf", "file:img.png", "file:data.csv"] };
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

async function fixture(manifestFormat?: 3) {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../convex/documents"),
    "../sites.ts": () => import("../convex/sites"),
    "../manifestCache.ts": () => import("../convex/manifestCache"),
    "../manifestBuilder.ts": () => import("../convex/manifestBuilder"),
    "../manifestDeltaBuilder.ts": () => import("../convex/manifestDeltaBuilder"),
    "../manifestBuildEvents.ts": () => import("../convex/manifestBuildEvents"),
    "../manifestChunks.ts": () => import("../convex/manifestChunks"),
    "../manifestRootBuilder.ts": () => import("../convex/manifestRootBuilder"),
    "../manifestRootFullBuilder.ts": () => import("../convex/manifestRootFullBuilder"),
    "../_generated/server.js": () => import("../convex/_generated/server"),
  }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  const siteId = await t.run(ctx => ctx.db.insert("sites", {
    slug: siteSlug, name: siteSlug, status: "active", ownerEmail: "owner@example.test", domains: [],
    publishTokenHash: "sha256:" + createHash("sha256").update(siteSlug).digest("hex"),
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false, ...(manifestFormat ? { manifestFormat } : {}) },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1, manifestRevision: 0,
  }));
  const site = () => t.run(ctx => ctx.db.get(siteId));
  // Finish under a held build lease, so the test runs each builder itself.
  const publish = async (runId: string, pubHash: string) => {
    await t.run(ctx => ctx.db.patch(siteId, { manifestBuildQueuedAt: Date.now(), manifestRootBuildQueuedAt: Date.now() }));
    await t.mutation(api.sites.beginPublish, { slug: siteSlug, runId, scope });
    const doc = { siteSlug, runId, title: "T", content: "body", tags: [] };
    await t.mutation(api.documents.upsert, { ...doc, slug: "pub", contentHash: pubHash });
    await t.mutation(api.documents.upsert, { ...doc, slug: "secret", contentHash: "h-secret", sensitive: true });
    const asset = { siteSlug, runId, blobUrl: "https://example.test/blob", sizeBytes: 1, ownerSlugs: ["pub"], sensitive: false };
    await t.mutation(api.documents.upsertPdfAsset, { ...asset, path: "a.pdf", contentHash: "h-pdf" });
    await t.mutation(api.documents.upsertFileAsset, { ...asset, path: "img.png", contentHash: "h-img" });
    await t.mutation(api.documents.upsertFileAsset, { ...asset, path: "data.csv", contentHash: "h-csv" });
    const { revision } = await t.mutation(api.sites.finishPublish, { slug: siteSlug, runId });
    await t.run(ctx => ctx.db.patch(siteId, { manifestBuildQueuedAt: undefined, manifestRootBuildQueuedAt: undefined }));
    return revision;
  };
  const status = async (body: object) => {
    const response = await handlePublishRequest({ step: "status", client: t as never,
      request: new Request("http://localhost/api/publish/status", { method: "POST",
        headers: { Authorization: "Bearer " + siteSlug, "X-Publisher-Version": "1" }, body: JSON.stringify({ siteSlug, ...body }) }) });
    expect(response.status).toBe(200);
    return response.json();
  };
  // The snapshot download, served from Convex storage and counted.
  const downloads = { count: 0 };
  globalThis.fetch = (async () => {
    downloads.count++;
    const snapshot = (await site())!.manifestSnapshot!;
    return new Response(await t.run(async ctx => (await ctx.storage.get(snapshot.storageId))!.text()));
  }) as unknown as typeof fetch;
  return { t, site, publish, status, downloads };
}

const expected = (pubHash: string) => ({
  documents: [{ slug: "pub", hash: pubHash, sensitive: false }, { slug: "secret", hash: "h-secret", sensitive: true }, { slug: "never-written", hash: "h-none", sensitive: true }],
  assets: [{ path: "a.pdf", kind: "pdf", hash: "h-pdf", sensitive: false }, { path: "img.png", kind: "file", hash: "h-img", sensitive: false }, { path: "data.csv", kind: "file", hash: "h-csv", sensitive: false }],
});

/** The verdict for the correct scope, then for each kind of mismatch. */
async function verdicts(status: (body: object) => Promise<any>, runId: string, minimumRevision: number, pubHash: string) {
  const base = { runId, minimumRevision, ...expected(pubHash) };
  const doc = (index: number, patch: object) => base.documents.map((d, i) => i === index ? { ...d, ...patch } : d);
  return {
    ready: await status(base),
    missingPage: await status({ ...base, documents: doc(2, { sensitive: false }) }),
    wrongHash: await status({ ...base, documents: doc(0, { hash: "stale" }) }),
    sensitivePresent: await status({ ...base, documents: doc(0, { sensitive: true }) }),
    assetMismatch: await status({ ...base, assets: base.assets.map(a => a.path === "img.png" ? { ...a, hash: "stale" } : a) }),
  };
}

test("full and delta installs write the run's receipt, and readiness reads it instead of the snapshot", async () => {
  const { t, site, publish, status, downloads } = await fixture();
  try {
    const first = "scoped:11111111-1111-1111-1111-111111111111";
    const revision = await publish(first, "h-pub");
    expect(revision).toBe(1);
    // No build yet: not ready, and nothing to download.
    expect(await status({ runId: first, minimumRevision: revision, ...expected("h-pub") })).toEqual({ ready: false, revision: 1 });

    await t.action(internal.manifestBuilder.build, { siteSlug });
    const full = await t.run(ctx => ctx.db.query("manifestReceipts").first());
    // Images are not in the global manifest (W2): the receipt lists them as absent, and readiness checks their rows.
    expect(full!.receipt).toMatchObject({ revision: 1, documents: ["h-pub", null, null], assets: ["h-pdf", null, null] });
    const fromFull = await verdicts(status, first, revision, "h-pub");
    expect(downloads.count).toBe(0);
    expect(fromFull.ready).toMatchObject({ ready: true, readiness: "receipt", documentMismatches: 0, assetMismatches: 0 });
    expect(fromFull.missingPage).toMatchObject({ ready: false, readiness: "receipt", documentMismatches: 1 });
    expect(fromFull.wrongHash).toMatchObject({ ready: false, readiness: "receipt", documentMismatches: 1 });
    expect(fromFull.sensitivePresent).toMatchObject({ ready: false, readiness: "receipt", documentMismatches: 1 });
    expect(fromFull.assetMismatch).toMatchObject({ ready: false, readiness: "receipt", assetMismatches: 1 });

    // Without the run's identity (`--coordination steps`) the snapshot is
    // downloaded, and gives the same verdicts.
    const downloaded = await verdicts(body => status({ ...body, runId: undefined }), first, revision, "h-pub");
    expect(downloads.count).toBe(5);
    for (const [name, verdict] of Object.entries(downloaded)) {
      expect({ name, ...verdict }).toEqual({ name, ...(fromFull as any)[name], readiness: "download" });
    }

    // A second run patches the snapshot with the delta builder.
    const second = "scoped:22222222-2222-2222-2222-222222222222";
    expect(await publish(second, "h-pub2")).toBe(2);
    await t.action(internal.manifestDeltaBuilder.build, { siteSlug, delta: { baseRevision: 1, slugs: ["pub", "secret"], assets: scope.assets } });
    const event = await t.run(ctx => ctx.db.query("manifestBuildEvents").order("desc").first());
    expect(event).toMatchObject({ revision: 2, incremental: true, outcome: "installed" });
    expect((await t.run(ctx => ctx.db.query("manifestReceipts").first()))!.receipt).toMatchObject({ revision: 2, documents: ["h-pub2", null, null], assets: ["h-pdf", null, null] });
    downloads.count = 0;
    const fromDelta = await verdicts(status, second, 2, "h-pub2");
    expect(downloads.count).toBe(0);
    for (const [name, verdict] of Object.entries(fromDelta)) expect({ name, ...verdict }).toEqual({ name, ...(fromFull as any)[name], revision: 2 });
    // The earlier run's receipt is gone: it falls back to the download.
    expect(await status({ runId: first, minimumRevision: 1, ...expected("h-pub2") })).toMatchObject({ ready: true, readiness: "download" });
    expect(downloads.count).toBe(1);
    expect((await site())!.manifestSnapshot!.revision).toBe(2);
  } finally {
    await drainScheduled(t);
  }
});

test("the first install at or past the finish answers; later revisions and retirements fall back", async () => {
  const { t, publish, status, downloads } = await fixture();
  try {
    const runId = "scoped:33333333-3333-3333-3333-333333333333";
    await publish(runId, "h-pub");
    // Another write lands before the build: the first install covering the
    // run's revision (here 2) answers its request.
    await t.run(async ctx => {
      const s = (await ctx.db.query("sites").first())!;
      await ctx.db.patch(s._id, { manifestRevision: 2 });
    });
    await t.action(internal.manifestBuilder.build, { siteSlug });
    expect((await t.run(ctx => ctx.db.query("manifestReceipts").first()))!.receipt?.revision).toBe(2);
    expect(await status({ runId, minimumRevision: 1, ...expected("h-pub") })).toMatchObject({ ready: true, readiness: "receipt", revision: 2 });
    // Once answered, a newer snapshot does not refresh it: readiness downloads.
    await t.run(async ctx => {
      const s = (await ctx.db.query("sites").first())!;
      await ctx.db.patch(s._id, { manifestRevision: 3 });
    });
    await t.action(internal.manifestBuilder.build, { siteSlug });
    expect((await t.run(ctx => ctx.db.query("manifestReceipts").first()))!.receipt?.revision).toBe(2);
    expect(await status({ runId, minimumRevision: 1, ...expected("h-pub") })).toMatchObject({ ready: true, readiness: "download", revision: 3 });
    expect(downloads.count).toBe(1);
    // A retirement run's finish clears any request.
    await t.run(async ctx => {
      const s = (await ctx.db.query("sites").first())!;
      await ctx.db.patch(s._id, { manifestBuildQueuedAt: Date.now() });
    });
    const retiring = "scoped:44444444-4444-4444-4444-444444444444";
    await t.mutation(api.sites.beginPublish, { slug: siteSlug, runId: retiring, scope: { documents: [], assets: [], retire: { paths: ["old.md"], referenced: [] } } });
    await t.mutation(api.sites.finishPublish, { slug: siteSlug, runId: retiring });
    expect(await t.run(ctx => ctx.db.query("manifestReceipts").first())).toBeNull();
  } finally {
    await drainScheduled(t);
  }
});

test("format 3: readiness reads the root's receipt, or the root's chunks, never a snapshot file", async () => {
  // Prod 2026-12-16: on a format-3 site v2 snapshots stop, and publisherStatus
  // reported only the v2 snapshot, so every publish timed out at verify.reader.
  const { t, site, publish, status, downloads } = await fixture(3);
  try {
    const first = "scoped:55555555-5555-5555-5555-555555555555";
    const revision = await publish(first, "h-pub");
    expect(await status({ runId: first, minimumRevision: revision, ...expected("h-pub") })).toEqual({ ready: false, revision: 1 });

    await t.action(internal.manifestRootFullBuilder.build, { siteSlug });
    const current = await site();
    expect(current!.manifestRoot?.revision).toBe(1);
    expect(current!.manifestSnapshot).toBeUndefined();
    const fromReceipt = await verdicts(status, first, revision, "h-pub");
    expect(fromReceipt.ready).toMatchObject({ ready: true, readiness: "receipt", documentMismatches: 0, assetMismatches: 0 });
    expect(fromReceipt.missingPage).toMatchObject({ ready: false, readiness: "receipt", documentMismatches: 1 });
    expect(fromReceipt.wrongHash).toMatchObject({ ready: false, readiness: "receipt", documentMismatches: 1 });
    expect(fromReceipt.sensitivePresent).toMatchObject({ ready: false, readiness: "receipt", documentMismatches: 1 });
    expect(fromReceipt.assetMismatch).toMatchObject({ ready: false, readiness: "receipt", assetMismatches: 1 });

    // Without a matching receipt the root's covering chunks give the same verdicts.
    const fromRoot = await verdicts(body => status({ ...body, runId: undefined }), first, revision, "h-pub");
    for (const [name, verdict] of Object.entries(fromRoot)) {
      expect({ name, ...verdict }).toEqual({ name, ...(fromReceipt as any)[name], readiness: "root" });
    }
    // A retired page that is still listed is a mismatch; an unknown one is not.
    expect(await status({ minimumRevision: revision, ...expected("h-pub"), retired: ["pub.md"] })).toMatchObject({ ready: false, readiness: "root", documentMismatches: 1 });
    expect(await status({ minimumRevision: revision, ...expected("h-pub"), retired: ["gone.md"] })).toMatchObject({ ready: true, readiness: "root" });
    expect(downloads.count).toBe(0);
  } finally {
    await drainScheduled(t);
  }
});
