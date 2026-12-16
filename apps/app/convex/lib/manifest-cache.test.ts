import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { expect, test } from "bun:test";
import { current, install, requestBuild, status, deltaBase, failed } from "../manifestCache";
import { invalidateManifest, MANIFEST_SNAPSHOT_VERSION, queueManifestBuild } from "./manifestRevision";
import { finishPublish } from "../sites";
import { upsert, bulkSetContentHash, deleteBySlug, upsertPdfAsset, upsertFileAsset, deletePdfAssetByPath, deleteFileAssetByPath, backfillAssetHashes } from "../documents";

function handler(fn: unknown) {
  return (fn as { _handler: (ctx: any, args: any) => Promise<any> })._handler;
}
function fixture() {
  const rows: Record<string, any[]> = {
    sites: [{ _id: "a", slug: "alpha", status: "active" }, { _id: "b", slug: "beta", status: "active" }],
    documents: [{ _id: "doc", siteId: "a", slug: "one", title: "One", contentHash: "one", content: "Body", sizeBytes: 4, sensitive: false, tags: [] }],
    pdfAssets: [{ _id: "pdf", siteId: "a", path: "one.pdf" }],
    fileAssets: [{ _id: "file", siteId: "a", path: "one.png" }],
    documentMeta: [],
    documentVersions: [],
    documentVersionBodies: [],
    embeddingJobs: [],
    embeddingQueueState: [],
    manifestReceipts: [],
  };
  const jobs: any[] = [], deleted: string[] = [], delays: number[] = [];
  const ctx: any = {
    auth: { getUserIdentity: async () => ({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" }) },
    db: {
      get: async (id: string) => { const row = Object.values(rows).flat().find(row => row._id === id); return row ? structuredClone(row) : null; },
      patch: async (id: string, patch: any) => Object.assign(Object.values(rows).flat().find(row => row._id === id)!, patch),
      insert: async (table: string, data: any) => rows[table].push({ _id: `new-${rows[table].length}`, ...data }),
      replace: async (id: string, data: any) => { for (const table of Object.values(rows)) { const index = table.findIndex(row => row._id === id); if (index !== -1) table[index] = { _id: id, ...data }; } },
      delete: async (id: string) => { for (const table of Object.values(rows)) { const index = table.findIndex(row => row._id === id); if (index !== -1) table.splice(index, 1); } },
      query: (table: string) => {
        const filters: [string, unknown][] = [];
        const builder = {
          withIndex: (_name: string, filter: any) => { const q = { eq: (key: string, value: unknown) => { filters.push([key, value]); return q; } }; filter(q); return builder; },
          order: () => builder,
          first: async () => { const row = rows[table].find(row => filters.every(([key, value]) => row[key] === value)); return row ? structuredClone(row) : null; },
          collect: async () => rows[table].filter(row => filters.every(([key, value]) => row[key] === value)),
        };
        return builder;
      },
    },
    // runAt: the embedding queue's worker kick, not a manifest build.
    scheduler: { runAfter: async (delay: number, _ref: unknown, args: any) => { delays.push(delay); jobs.push(args); }, runAt: async () => {} },
    storage: { getUrl: async (id: string) => deleted.includes(id) ? null : `https://storage.invalid/${id}`, delete: async (id: string) => deleted.push(id) },
  };
  return { ctx, rows, jobs, deleted, delays };
}

test("snapshot builds coalesce writes, reject concurrent revisions, and recover an expired lease", async () => {
  const { ctx, rows, jobs, deleted } = fixture();
  await invalidateManifest(ctx, "a" as never);
  await invalidateManifest(ctx, "a" as never);
  expect(rows.sites[0].manifestRevision).toBe(2);
  expect(rows.sites[1].manifestRevision).toBeUndefined();
  expect(jobs).toHaveLength(1);
  expect(await handler(install)(ctx, { siteSlug: "alpha", formatVersion: MANIFEST_SNAPSHOT_VERSION, generation: jobs[0].generation, revision: 1, hash: "old", storageId: "old-blob" })).toBe("stale-revision");
  expect(deleted).toContain("old-blob");
  expect(rows.sites[0].manifestSnapshot).toBeUndefined();
  expect(jobs).toHaveLength(2);
  expect(await handler(install)(ctx, { siteSlug: "alpha", formatVersion: MANIFEST_SNAPSHOT_VERSION, generation: jobs[1].generation, revision: 2, hash: "new", storageId: "new-blob" })).toBe("installed");
  expect(rows.sites[0].manifestBuildQueuedAt).toBeUndefined();
  rows.sites[0].manifestBuildQueuedAt = Date.now() - 120_001;
  await queueManifestBuild(ctx, "a" as never);
  expect(jobs).toHaveLength(3);
});

test("snapshot URLs require a service credential, active tenant, matching revision and format", async () => {
  const saved = process.env.WIKI_PREFETCH_SECRET;
  const secret = "synthetic-manifest-test-00000000000000000";
  process.env.WIKI_PREFETCH_SECRET = secret;
  try {
    const { ctx, rows, deleted } = fixture();
    const args = { siteSlug: "alpha", serverSecret: secret };
    await expect(handler(current)(ctx, { ...args, serverSecret: "wrong" })).rejects.toThrow("Unauthorized");
    await expect(handler(requestBuild)(ctx, { ...args, serverSecret: "wrong" })).rejects.toThrow("Unauthorized");
    await handler(install)(ctx, { siteSlug: "alpha", formatVersion: MANIFEST_SNAPSHOT_VERSION, revision: 0, hash: "v0", storageId: "blob" });
    expect(await handler(current)(ctx, args)).toEqual({ hash: "v0", revision: 0, url: "https://storage.invalid/blob" });
    expect(await handler(current)(ctx, { ...args, siteSlug: "beta" })).toBeNull();
    rows.sites[0].manifestSnapshot.formatVersion = 999;
    expect(await handler(current)(ctx, args)).toBeNull();
    rows.sites[0].manifestSnapshot.formatVersion = 1;
    deleted.push("blob");
    expect(await handler(current)(ctx, args)).toBeNull();
    await invalidateManifest(ctx, "a" as never);
    expect(await handler(current)(ctx, args)).toBeNull();
    rows.sites[0].status = "archived";
    await expect(handler(current)(ctx, args)).rejects.toThrow("not active");
  } finally {
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
    else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});

test("every document and asset write invalidates its tenant's manifest", async () => {
  const cases: [unknown, Record<string, unknown>][] = [
    [upsert, { slug: "one", title: "Updated", content: "New body", contentHash: "two", tags: [], sensitive: true }],
    [upsert, { slug: "new", title: "New", content: "New body", contentHash: "two", tags: [] }],
    [bulkSetContentHash, { entries: [{ slug: "one", contentHash: "two" }] }],
    [deleteBySlug, { slug: "one" }],
    [upsertPdfAsset, { path: "one.pdf", url: "https://fixture.invalid/one", contentHash: "two" }],
    [upsertFileAsset, { path: "one.png", url: "https://fixture.invalid/one", contentHash: "two" }],
    [deletePdfAssetByPath, { path: "one.pdf" }],
    [deleteFileAssetByPath, { path: "one.png" }],
    [backfillAssetHashes, { entries: [{ kind: "pdf", path: "one.pdf", contentHash: "two", ownerSlugs: ["one"], sensitive: true, sensitiveInclude: [], visibilityHash: "two" }] }],
  ];
  for (const [fn, args] of cases) {
    const { ctx, rows, jobs } = fixture();
    await handler(fn)(ctx, { siteSlug: "alpha", ...args });
    expect(rows.sites[0].manifestRevision).toBe(1);
    expect(rows.sites[1].manifestRevision).toBeUndefined();
    expect(jobs).toHaveLength(1);
  }
});

test("unchanged documents and missing deletion targets do not queue rebuilds", async () => {
  const { ctx, jobs } = fixture();
  await handler(upsert)(ctx, { siteSlug: "alpha", slug: "one", title: "One", content: "Body", contentHash: "one", tags: [] });
  await handler(bulkSetContentHash)(ctx, { siteSlug: "alpha", entries: [{ slug: "one", contentHash: "one" }] });
  await handler(deleteBySlug)(ctx, { siteSlug: "alpha", slug: "missing" });
  await handler(deleteFileAssetByPath)(ctx, { siteSlug: "alpha", path: "missing" });
  expect(jobs).toHaveLength(0);
});


test("operator snapshot inventory excludes archived sites and site credentials", async () => {
  const { ctx, rows } = fixture();
  rows.sites[0].config = { passwordHash: "synthetic-private-setting" };
  rows.sites[1].status = "archived";
  await handler(install)(ctx, { siteSlug: "alpha", formatVersion: MANIFEST_SNAPSHOT_VERSION, revision: 0, hash: "ready", storageId: "blob" });
  expect(await handler(status)(ctx, {})).toEqual([{ siteSlug: "alpha", revision: 0, hash: "ready", url: "https://storage.invalid/blob" }]);
  await invalidateManifest(ctx, "a" as never);
  expect(await handler(status)(ctx, { siteSlug: "alpha" })).toEqual([{ siteSlug: "alpha", revision: 1, hash: null, url: null }]);
});

test("an overlapping builder cannot install while an owned publisher is active", async () => {
  const { ctx, rows, jobs, deleted } = fixture();
  Object.assign(rows.sites[0], { publishRunId: "scoped:run", publishLockUntil: Date.now() + 60_000, manifestRevision: 2, manifestBuildQueuedAt: Date.now() });
  expect(await handler(install)(ctx, { siteSlug: "alpha", formatVersion: MANIFEST_SNAPSHOT_VERSION, revision: 2, hash: "mixed", storageId: "mixed-blob" })).toBe("active-writer");
  expect(deleted).toContain("mixed-blob");
  expect(rows.sites[0].manifestSnapshot).toBeUndefined();
  expect(rows.sites[0].manifestBuildQueuedAt).toBeUndefined();
  expect(jobs).toHaveLength(0); // The writer's finish owns scheduling the next build.
});

test("incremental bases must belong to the site and immediately precede the new revision", async () => {
  const { ctx, rows } = fixture();
  Object.assign(rows.sites[0], { manifestRevision: 5, manifestSnapshot: { revision: 4, hash: "base", storageId: "blob", formatVersion: MANIFEST_SNAPSHOT_VERSION } });
  expect(await handler(deltaBase)(ctx, { siteSlug: "alpha", baseRevision: 4 })).toEqual({ hash: "base", storageId: "blob" });
  expect(await handler(deltaBase)(ctx, { siteSlug: "beta", baseRevision: 4 })).toBeNull();
  expect(await handler(deltaBase)(ctx, { siteSlug: "alpha", baseRevision: 3 })).toBeNull();
  rows.sites[0].manifestSnapshot.formatVersion = 0;
  expect(await handler(deltaBase)(ctx, { siteSlug: "alpha", baseRevision: 4 })).toBeNull();
});

test("scheduled builds retain queue time and correlation without document telemetry", async () => {
  const { ctx, jobs } = fixture();
  const id = "1234567890abcdef1234567890abcdef";
  await queueManifestBuild(ctx, "a" as never, 0, undefined, id);
  expect(jobs[0].queuedAt).toBeGreaterThan(0);
  expect(jobs[0].clientTraceId).toBe(id);
});


test("transient failures retry durably, retain delta/correlation, and stop after two retries", async () => {
  const { ctx, rows, jobs, delays } = fixture();
  const delta = { baseRevision: 1, slugs: ["one"] }, clientTraceId = "a".repeat(32);
  await queueManifestBuild(ctx, "a" as never, 0, delta, clientTraceId);
  for (let attempt = 0; attempt < 3; attempt++) {
    expect(jobs[attempt].attempt).toBe(attempt);
    await handler(failed)(ctx, jobs[attempt]);
  }
  expect(jobs).toHaveLength(3);
  expect(delays).toEqual([0, 250, 1000]);
  expect(jobs[2].delta).toEqual(delta);
  expect(jobs[2].clientTraceId).toBe(clientTraceId);
  expect(rows.sites[0].manifestBuildQueuedAt).toBeUndefined();
  await queueManifestBuild(ctx, "a" as never, 0);
  expect(jobs[3].generation).toBe(4); // A later explicit request can recover.
  expect(jobs[3].attempt).toBe(0);
});

test("late success and failure cannot clear or replace a successor's lease or snapshot", async () => {
  const { ctx, rows, jobs, deleted } = fixture();
  await queueManifestBuild(ctx, "a" as never, 0);
  const old = jobs[0];
  rows.sites[0].manifestBuildQueuedAt = Date.now() - 120001;
  await queueManifestBuild(ctx, "a" as never, 0);
  const successor = jobs[1];
  await handler(failed)(ctx, old);
  expect(jobs).toHaveLength(2);
  expect(rows.sites[0].manifestBuildQueuedAt).toBe(successor.queuedAt);
  expect(await handler(install)(ctx, { ...old, revision: 0, hash: "late", storageId: "late", formatVersion: MANIFEST_SNAPSHOT_VERSION })).toBe("stale-revision");
  expect(deleted).toContain("late");
  expect(rows.sites[0].manifestSnapshot).toBeUndefined();
  expect(await handler(install)(ctx, { ...successor, revision: 0, hash: "new", storageId: "new", formatVersion: MANIFEST_SNAPSHOT_VERSION })).toBe("installed");
  await handler(failed)(ctx, old);
  expect(jobs).toHaveLength(2);
  expect(rows.sites[0].manifestSnapshot.hash).toBe("new");
});

test("legacy jobs cannot erase generation-owned leases, and active writers defer retries", async () => {
  const { ctx, rows, jobs } = fixture();
  await queueManifestBuild(ctx, "a" as never, 0);
  await handler(failed)(ctx, { siteSlug: "alpha" });
  expect(rows.sites[0].manifestBuildQueuedAt).toBeDefined();
  Object.assign(rows.sites[0], { publishRunId: "scoped:writer", publishLockUntil: Date.now() + 60000 });
  await handler(failed)(ctx, jobs[0]);
  expect(rows.sites[0].manifestBuildQueuedAt).toBeUndefined();
  expect(jobs).toHaveLength(1);
});

test("reader build requests defer to an active scoped writer; finish still queues the build", async () => {
  const saved = process.env.WIKI_PREFETCH_SECRET;
  const secret = "synthetic-manifest-test-00000000000000000";
  process.env.WIKI_PREFETCH_SECRET = secret;
  try {
    for (const changed of [false, true]) {
      const { ctx, rows, jobs } = fixture();
      Object.assign(rows.sites[0], { publishRunId: "scoped:run", publishRunChanged: changed, publishScope: { documents: ["one"], assets: [] }, publishLockUntil: Date.now() + 60_000 });
      for (let i = 0; i < 3; i++) await handler(requestBuild)(ctx, { siteSlug: "alpha", serverSecret: secret });
      expect(jobs).toHaveLength(0); // Each would have been discarded as active-writer.
      expect(rows.sites[0].manifestBuildQueuedAt).toBeUndefined();
      await handler(finishPublish)(ctx, { slug: "alpha", runId: "scoped:run" });
      expect(jobs).toHaveLength(1);
      expect(rows.sites[0].publishRunId).toBeUndefined();
    }
    // Legacy (unscoped) runs and expired scoped leases keep the existing behavior.
    for (const lease of [{ publishRunId: "legacy", publishLockUntil: Date.now() + 60_000 }, { publishRunId: "scoped:run", publishLockUntil: Date.now() - 1 }]) {
      const { ctx, rows, jobs } = fixture();
      Object.assign(rows.sites[0], lease);
      await handler(requestBuild)(ctx, { siteSlug: "alpha", serverSecret: secret });
      expect(jobs).toHaveLength(1);
    }
    // A late request after install (the reader saw `current` null) is a no-op;
    // a stale or old-format snapshot still queues.
    for (const [snapshot, queued] of [[{ revision: 4 }, 0], [{ revision: 3 }, 1], [{ revision: 4, formatVersion: 0 }, 1]] as const) {
      const { ctx, rows, jobs } = fixture();
      Object.assign(rows.sites[0], { manifestRevision: 4, manifestSnapshot: { hash: "h", storageId: "s", formatVersion: MANIFEST_SNAPSHOT_VERSION, ...snapshot } });
      await handler(requestBuild)(ctx, { siteSlug: "alpha", serverSecret: secret });
      expect(jobs).toHaveLength(queued);
    }
  } finally {
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
    else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});
