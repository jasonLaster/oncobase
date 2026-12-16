import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { MANIFEST_SNAPSHOT_VERSION } from "./manifestRevision";
import { drainScheduled } from "./drain-scheduled.testutil";

test("owned publish writes stay in scope, coalesce invalidation, and reject old writers/abort/finish", async () => {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../documents"),
    "../sites.ts": () => import("../sites"),
    "../_generated/server.js": () => import("../_generated/server"),
  }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  const siteId = await t.run(ctx => ctx.db.insert("sites", {
    slug: "fixture", name: "fixture", ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
    manifestRevision: 10, manifestBuildQueuedAt: Date.now(),
  }));
  const site = () => t.run(ctx => ctx.db.get(siteId));
  const runId = "scoped:11111111-1111-1111-1111-111111111111";
  const newer = "scoped:22222222-2222-2222-2222-222222222222";
  const scope = { documents: ["first", "second"], assets: ["file:shared.png"] };
  const write = (slug: string, id: string | undefined = runId) => t.mutation(api.documents.upsert, {
    siteSlug: "fixture", runId: id, slug, title: slug, content: "body", rawContent: "body", contentHash: "hash", tags: [],
  });
  await t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope });
  await t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope }); // same-run retry
  await expect(t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope: { ...scope, documents: ["unreviewed"] } })).rejects.toThrow("already running");
  await expect(write("outside")).rejects.toThrow("outside the run scope");
  await expect(write("first", "legacy-run")).rejects.toThrow("does not own");
  await write("first");
  await write("second");
  await t.mutation(api.documents.upsert, { siteSlug: "fixture", runId, slug: "second", title: "second", content: "replacement", contentHash: "replacement-hash", tags: [], replaceRawContent: true });
  const withoutRaw = await t.query(api.documents.publisherState, { siteSlug: "fixture", slugs: ["second"], assets: [] });
  expect(withoutRaw.documents[0].observedHash).toBeNull();
  await t.mutation(api.documents.upsertFileAsset, { siteSlug: "fixture", runId, path: "shared.png", blobUrl: "https://example.test/hash/shared.png", sizeBytes: 5 });
  expect((await site())!.manifestRevision).toBe(10); // no shared manifest writes per worker
  await expect(t.mutation(api.documents.deleteBySlug, { siteSlug: "fixture", slug: "first" })).rejects.toThrow("does not own");
  await expect(t.mutation(api.sites.failPublish, { slug: "fixture", error: "late", runId: newer })).rejects.toThrow("does not own");
  await t.mutation(api.sites.finishPublish, { slug: "fixture", runId });
  expect((await site())!.manifestRevision).toBe(11);
  expect((await site())!.publishRunId).toBeUndefined();
  await expect(write("first")).rejects.toThrow("does not own");
  await expect(t.mutation(api.documents.upsertEmbedding, { siteSlug: "fixture", runId, slug: "first", embedding: [] })).rejects.toThrow("does not own");

  await t.mutation(api.sites.beginPublish, { slug: "fixture", runId: newer, scope });
  expect(await write("first", newer)).toEqual({ skipped: true });
  expect((await site())!.publishRunChanged).toBe(false);
  await expect(t.mutation(api.sites.finishPublish, { slug: "fixture", runId })).rejects.toThrow("does not own");
  await expect(t.mutation(api.sites.failPublish, { slug: "fixture", runId, error: "late abort" })).rejects.toThrow("does not own");
  await t.mutation(internal.sites.expirePublish, { slug: "fixture", runId });
  expect((await site())!.publishRunId).toBe(newer);
  await t.mutation(api.documents.bulkSetContentHash, { siteSlug: "fixture", runId: (await site())!.publishRunId, entries: [{ slug: "first", contentHash: `changed-${(await site())!.manifestRevision}` }] });
  await t.run(ctx => ctx.db.patch(siteId, { publishLockUntil: Date.now() - 1 }));
  await expect(write("first", newer)).rejects.toThrow("lease expired");
  await t.mutation(api.sites.failPublish, { slug: "fixture", runId: newer, error: "abort expired own run" });
  expect((await site())!.manifestRevision).toBe(12); // partial writes are made visible on abort too
  expect((await site())!.lastPublishStatus).toBe("failed");
  await t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope });
  await t.mutation(api.documents.bulkSetContentHash, { siteSlug: "fixture", runId: (await site())!.publishRunId, entries: [{ slug: "first", contentHash: `changed-${(await site())!.manifestRevision}` }] });
  await t.run(ctx => ctx.db.patch(siteId, { publishLockUntil: Date.now() - 1 }));
  await t.mutation(internal.sites.expirePublish, { slug: "fixture", runId });
  expect((await site())!.publishRunId).toBeUndefined();
  expect((await site())!.manifestRevision).toBe(13);
  // Each independent write route must mark a fresh run; a preceding document
  // write must not hide a missing asset/backfill marker.
  // An image changes the manifest only through the page bodies showing it (W2).
  const mutations = [
    () => t.mutation(api.documents.upsertFileAsset, { siteSlug: "fixture", runId, path: "shared.png", blobUrl: "https://example.test/new.png", sizeBytes: 6,
      contentHash: "image-1", ownerSlugs: ["first"], sensitive: false }),
    () => t.mutation(api.documents.upsertPdfAsset, { siteSlug: "fixture", runId, path: "shared.pdf", blobUrl: "https://example.test/new.pdf", sizeBytes: 6 }),
    () => t.mutation(api.documents.bulkSetContentHash, { siteSlug: "fixture", runId, entries: [{ slug: "first", contentHash: "bulk-changed" }] }),
    () => t.mutation(api.documents.backfillAssetHashes, { siteSlug: "fixture", runId, entries: [{ kind: "file", path: "shared.png", contentHash: "asset-changed", ownerSlugs: ["first"], sensitive: true, sensitiveInclude: ["team"], visibilityHash: "visibility-changed" }] }),
  ];
  for (const mutate of mutations) {
    const revision = (await site())!.manifestRevision!;
    await t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope: { ...scope, assets: [...scope.assets, "pdf:shared.pdf"] } });
    await mutate();
    expect((await site())!.publishRunChanged).toBe(true);
    expect((await site())!.manifestRevision).toBe(revision);
    expect(await t.mutation(api.sites.finishPublish, { slug: "fixture", runId })).toEqual({ revision: revision + 1 });
  }
  await drainScheduled(t);
});


test("owned no-ops preserve revisions; missing snapshots rebuild and old runs invalidate conservatively", async () => {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../documents"),
    "../sites.ts": () => import("../sites"),
    "../_generated/server.js": () => import("../_generated/server"),
  }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  const id = await t.run(async ctx => {
    const storageId = await ctx.storage.store(new Blob(["snapshot"]));
    return ctx.db.insert("sites", {
      slug: "fixture", name: "fixture", ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
      config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
      quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
      manifestRevision: 10, manifestSnapshot: { revision: 10, formatVersion: MANIFEST_SNAPSHOT_VERSION, storageId, hash: "snapshot" },
    });
  });
  const site = () => t.run(ctx => ctx.db.get(id));
  const runId = "scoped:no-op", scope = { documents: ["first"], assets: [] };
  const begin = () => t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope });
  const finish = () => t.mutation(api.sites.finishPublish, { slug: "fixture", runId });
  const snapshot = (await site())!.manifestSnapshot;
  await begin();
  expect((await site())!.publishRunChanged).toBe(false);
  expect(await finish()).toEqual({ revision: 10 });
  expect((await site())!.manifestSnapshot).toEqual(snapshot);
  expect((await site())!.manifestBuildQueuedAt).toBeUndefined();
  expect((await site())!.publishRunChanged).toBeUndefined();
  await begin();
  await t.mutation(api.sites.failPublish, { slug: "fixture", runId, error: "unchanged abort" });
  expect((await site())!.manifestRevision).toBe(10);
  await begin();
  await t.run(ctx => ctx.db.patch(id, { publishLockUntil: Date.now() - 1 }));
  await t.mutation(internal.sites.expirePublish, { slug: "fixture", runId });
  expect((await site())!.manifestRevision).toBe(10);
  // Missing storage bytes also force repair even with matching metadata.
  await t.run(ctx => ctx.storage.delete(snapshot!.storageId));
  await begin();
  expect(await finish()).toEqual({ revision: 10 });
  expect((await site())!.manifestBuildQueuedAt).toBeNumber();
  await t.run(ctx => ctx.db.patch(id, { manifestBuildQueuedAt: undefined }));
  // A revision changed elsewhere cannot use the old snapshot.
  await t.run(ctx => ctx.db.patch(id, { manifestRevision: 11 }));
  await begin();
  expect(await finish()).toEqual({ revision: 11 });
  expect((await site())!.manifestBuildQueuedAt).toBeNumber();
  // A run started before change tracking shipped must rebuild even if no
  // mutation in this process was observed.
  await begin();
  await t.run(ctx => ctx.db.patch(id, { publishRunChanged: undefined }));
  expect(await finish()).toEqual({ revision: 12 });
  await drainScheduled(t);
});


test("manifest strategy follows actual writes, with bounded journals and conservative fallbacks", async () => {
  for (const scenario of ["one", "129", "asset", "legacy", "bulk", "visibility", "backfill", "failed"] as const) {
    const t = convexTest(schema, {
      "../documents.ts": () => import("../documents"), "../sites.ts": () => import("../sites"),
      "../_generated/server.js": () => import("../_generated/server"),
    }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
    const siteId = await t.run(ctx => ctx.db.insert("sites", {
      slug: "fixture", name: "fixture", ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
      config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
      quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1, manifestRevision: 10,
    }));
    const runId = `scoped:${scenario}`;
    await t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope: { documents: Array.from({ length: 1000 }, (_, i) => `doc-${i}`), assets: ["pdf:asset.pdf"] } });
    if (scenario === "visibility") await t.run(ctx => ctx.db.insert("documents", { siteId, slug: "doc-0", title: "fixture", content: "body", tags: [], sensitive: true, updatedAt: 1 }));
    if (scenario === "backfill") await t.run(ctx => ctx.db.insert("pdfAssets", { siteId, path: "asset.pdf", blobUrl: "https://fixture.invalid/asset.pdf", sizeBytes: 4, contentHash: "old", ownerSlugs: [], sensitive: false, sensitiveInclude: [], visibilityHash: "v", uploadedAt: 1 }));
    for (let i = 0; i < (scenario === "129" ? 129 : 1); i++) await t.mutation(api.documents.upsert, {
      siteSlug: "fixture", runId, slug: `doc-${i}`, title: "fixture", content: "body", contentHash: "hash", tags: [],
    });
    // Multiple metadata writes to the same page count once.
    await t.mutation(api.documents.bulkSetContentHash, { siteSlug: "fixture", runId, entries: [{ slug: "doc-0", contentHash: "second" }] });
    if (scenario === "bulk") await t.mutation(api.documents.bulkSetContentHash, { siteSlug: "fixture", runId, entries: [{ slug: "doc-0", contentHash: "third" }] });
    if (scenario === "asset") await t.mutation(api.documents.upsertPdfAsset, { siteSlug: "fixture", runId, path: "asset.pdf", blobUrl: "https://fixture.invalid/asset.pdf", sizeBytes: 4 });
    if (scenario === "legacy") await t.run(ctx => ctx.db.patch(siteId, { publishJournalVersion: undefined }));
    if (scenario === "backfill") await t.mutation(api.documents.backfillAssetHashes, { siteSlug: "fixture", runId,
      entries: [{ kind: "pdf", path: "asset.pdf", contentHash: "new", ownerSlugs: ["doc-0"], sensitive: true, sensitiveInclude: [], visibilityHash: "v2" }] });
    // Cleanup cannot race a live owner and lose changes.
    await t.mutation(internal.sites.cleanupPublishChanges, { siteId, runId });
    // eslint-disable-next-line no-restricted-syntax -- Test fixture queries its explicit site/run index.
    expect((await t.run(ctx => ctx.db.query("publishChanges").withIndex("by_run_kind_key", q => q.eq("siteId", siteId).eq("runId", runId)).collect())).length).toBeGreaterThan(0);
    // A failed run patches exactly the writes that landed, like a finished one.
    if (scenario === "failed") await t.mutation(api.sites.failPublish, { slug: "fixture", runId, error: "fixture" });
    else await t.mutation(api.sites.finishPublish, { slug: "fixture", runId });
    const jobs = await t.run(ctx => ctx.db.system.query("_scheduled_functions").collect());
    // Every journaled write names its page or asset, so only an oversized
    // journal or a legacy run without one needs the full builder.
    const deltaScenario = scenario !== "129" && scenario !== "legacy";
    // Deltas run in the default runtime; everything else goes straight to the Node full builder.
    const build = jobs.find(job => job.name === (deltaScenario ? "manifestDeltaBuilder:build" : "manifestBuilder:build"))!;
    expect(build).toBeDefined();
    const args = build.args[0] as { delta?: { baseRevision: number; slugs: string[]; assets?: string[] } };
    if (deltaScenario) expect(args.delta).toEqual({ baseRevision: 10, slugs: ["doc-0"], ...(scenario === "asset" || scenario === "backfill" ? { assets: ["pdf:asset.pdf"] } : {}) });
    else expect(args.delta).toBeUndefined();
    await t.mutation(internal.sites.cleanupPublishChanges, { siteId, runId });
    // eslint-disable-next-line no-restricted-syntax -- Test fixture queries its explicit site/run index.
    if (scenario !== "129") expect(await t.run(ctx => ctx.db.query("publishChanges").withIndex("by_run_kind_key", q => q.eq("siteId", siteId).eq("runId", runId)).collect())).toEqual([]);
    await drainScheduled(t);
  }
});

test("delta asset reads agree with the public asset listing the full builder uses", async () => {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../documents"), "../sites.ts": () => import("../sites"),
    "../_generated/server.js": () => import("../_generated/server"),
  });
  const siteId = await t.run(ctx => ctx.db.insert("sites", {
    slug: "fixture", name: "fixture", ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
  }));
  const row = { siteId, blobUrl: "https://fixture.invalid/a", sizeBytes: 1, uploadedAt: 1 };
  await t.run(async ctx => {
    await ctx.db.insert("pdfAssets", { ...row, path: "public.pdf", contentHash: "p", ownerSlugs: ["home"], sensitive: false });
    await ctx.db.insert("pdfAssets", { ...row, path: "secret.pdf", contentHash: "s", ownerSlugs: [], sensitive: true });
    await ctx.db.insert("pdfAssets", { ...row, path: "legacy.pdf" }); // incomplete visibility is treated as sensitive
    await ctx.db.insert("pdfAssets", { ...row, path: "gone.pdf", ownerSlugs: [], sensitive: false, deletedAt: 2 });
    await ctx.db.insert("fileAssets", { ...row, path: "img/a.png", ownerSlugs: ["home"], sensitive: false });
  });
  const keys = ["pdf:public.pdf", "pdf:secret.pdf", "pdf:legacy.pdf", "pdf:gone.pdf", "pdf:missing.pdf", "file:img/a.png"];
  const reads = await t.query(internal.documents.internal_publisherManifestAssets, { siteSlug: "fixture", keys });
  const listed = async (kind: "pdf" | "file") => (await t.query(kind === "pdf" ? internal.documents.internal_listPdfAssetVisibilityPage : internal.documents.internal_listFileAssetVisibilityPage,
    { siteSlug: "fixture", cursor: null, numItems: 100 })).page.map(asset => ({ kind, path: asset.path, contentHash: asset.contentHash }));
  expect(reads.filter(read => read.listed).map(({ kind, path, contentHash }) => ({ kind, path, contentHash })))
    .toEqual([...await listed("pdf"), ...await listed("file")]);
  expect(reads.map(read => read.listed)).toEqual([true, false, false, false, false, true]);
  await expect(t.query(internal.documents.internal_publisherManifestAssets, { siteSlug: "fixture", keys: ["doc:x"] })).rejects.toThrow();
});

test("batched asset registration journals each asset and rejects the whole batch if one is out of scope", async () => {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../documents"),
    "../sites.ts": () => import("../sites"),
    "../_generated/server.js": () => import("../_generated/server"),
  }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  const siteId = await t.run(ctx => ctx.db.insert("sites", {
    slug: "fixture", name: "fixture", ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
  }));
  const runId = "scoped:33333333-3333-3333-3333-333333333333";
  await t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope: { documents: [], assets: ["file:a.png", "pdf:b.pdf"] } });
  const asset = (kind: "file" | "pdf", path: string) => ({ kind, path, blobUrl: `https://example.test/${path}`, sizeBytes: 3, contentHash: "h", ownerSlugs: [], sensitive: false });
  await expect(t.mutation(api.documents.upsertAssets, { siteSlug: "fixture", runId, assets: [asset("file", "a.png"), asset("file", "outside.png")] }))
    .rejects.toThrow("outside the run scope");
  // eslint-disable-next-line no-restricted-syntax -- Test oracle reads the single fixture site's rows.
  expect(await t.run(ctx => ctx.db.query("fileAssets").collect())).toHaveLength(0);
  await expect(t.mutation(api.documents.upsertAssets, { siteSlug: "fixture", runId, assets: [] })).rejects.toThrow("1 to 64");
  expect(await t.mutation(api.documents.upsertAssets, { siteSlug: "fixture", runId, assets: [asset("file", "a.png"), asset("pdf", "b.pdf")] })).toEqual({ count: 2 });
  // eslint-disable-next-line no-restricted-syntax -- Test oracle reads the single fixture site's rows.
  const journal = await t.run(ctx => ctx.db.query("publishChanges").collect());
  // Images are not manifest assets (W2); an image no page owns changes no body.
  expect(journal.map(entry => entry.key).sort()).toEqual(["pdf:b.pdf"]);
  expect((await t.run(ctx => ctx.db.get(siteId)))!.publishRunChanged).toBe(true);
  await drainScheduled(t);
});
