/* eslint-disable no-restricted-syntax -- Test fixtures read tables directly; every read is keyed by the fixture site. */
// Format v3 (W1): storage, builders, fences and GC against convex-test.
import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { assetFromRow, assetVersionsFromPageRows, chunkRun, compactTreeFromDirs, entryOf, CHUNK_RULE, MANIFEST_ROOT_VERSION, pageFromRow, parseChunkBody, rootOf,
  type ChunkEntry, type DirRow, type PageRow, type AssetRow, type Section } from "@oncobase/wiki-content/manifest-chunks";
import type { WikiManifest } from "@oncobase/wiki-content";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { drainScheduled } from "./drain-scheduled.testutil";
import { CHUNK_GC_GRACE_MS, ChunkStager, sectionsJson, STAGE_BATCH_BYTES, type RootSections } from "./manifestRoot";
import { patchDocument } from "./documentMeta";
import { MANIFEST_SNAPSHOT_VERSION } from "./manifestRevision";

const modules = {
  "../documents.ts": () => import("../documents"),
  "../sites.ts": () => import("../sites"),
  "../manifestCache.ts": () => import("../manifestCache"),
  "../manifestChunks.ts": () => import("../manifestChunks"),
  "../manifestRootBuilder.ts": () => import("../manifestRootBuilder"),
  "../manifestRootFullBuilder.ts": () => import("../manifestRootFullBuilder"),
  "../manifestBuilder.ts": () => import("../manifestBuilder"),
  "../manifestDeltaBuilder.ts": () => import("../manifestDeltaBuilder"),
  "../manifestBuildEvents.ts": () => import("../manifestBuildEvents"),
  "../_generated/server.js": () => import("../_generated/server"),
};
const service = { issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" };
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const make = () => convexTest(schema, modules);
type T = ReturnType<typeof make>;
function setup() {
  const saved = process.env.WIKI_TELEMETRY_ORIGIN;
  delete process.env.WIKI_TELEMETRY_ORIGIN;
  const t = make();
  return { t, service: t.withIdentity(service), restore: () => { if (saved !== undefined) process.env.WIKI_TELEMETRY_ORIGIN = saved; } };
}

async function insertSite(t: T, slug: string, format?: 2 | "shadow" | 3) {
  return t.run(ctx => ctx.db.insert("sites", {
    slug, name: slug, ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false, ...(format === undefined ? {} : { manifestFormat: format }) },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
  }));
}

/** Run due scheduled jobs (builds at 0-1 s) until none is due. Later jobs (GC, shadow verification) stay pending. */
async function settle(t: T, horizonMs = 1500) {
  for (let round = 0; round < 200; round++) {
    await sleep(15);
    await t.finishInProgressScheduledFunctions();
    const due = await t.run(async ctx => (await ctx.db.system.query("_scheduled_functions").collect())
      .filter(job => job.state.kind === "pending" && job.scheduledTime <= Date.now() + horizonMs).length);
    if (due === 0) return;
  }
  throw new Error("scheduled jobs did not settle");
}

async function siteRow(t: T, siteId: Id<"sites">) {
  return (await t.run(ctx => ctx.db.get(siteId)))!;
}

/** The installed root, its chunk rows and what they assemble to. */
async function assembled(t: T, siteId: Id<"sites">) {
  return t.run(async ctx => {
    const site = (await ctx.db.get(siteId))!;
    const root = (await ctx.db.get(site.manifestRoot!.rootId))!;
    const sections = JSON.parse(root.sections) as RootSections;
    const rows = async <S extends Section>(section: S) => {
      const out = [];
      for (const [, hash] of sections[section].entries) {
        const chunk = await ctx.db.query("manifestChunks").withIndex("by_site_hash", q => q.eq("siteId", siteId).eq("hash", hash)).first();
        if (!chunk) throw new Error("chunk missing");
        out.push(...parseChunkBody(section, chunk.body));
      }
      return out;
    };
    return { site, root, sections, pages: await rows("pages") as PageRow[], assets: await rows("assets") as AssetRow[], dirs: await rows("dirs") as DirRow[] };
  });
}

async function v2Snapshot(t: T, siteId: Id<"sites">): Promise<WikiManifest> {
  return t.run(async ctx => {
    const site = (await ctx.db.get(siteId))!;
    expect(site.manifestSnapshot?.revision).toBe(site.manifestRevision ?? 0);
    expect(site.manifestSnapshot?.formatVersion).toBe(MANIFEST_SNAPSHOT_VERSION);
    return JSON.parse(await (await ctx.storage.get(site.manifestSnapshot!.storageId))!.text()) as WikiManifest;
  });
}

const jsOrder = <X,>(key: (x: X) => string) => (a: X, b: X) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0;

// Seeded PRNG (mulberry32).
function rng(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

for (const seed of [7, 2026]) test(`shadow builds: v3 deltas equal v3 full builds and the v2 output after random publish sequences (seed ${seed})`, async () => {
  const { t, service: svc, restore } = setup();
  try {
    const siteId = await insertSite(t, "alpha", "shadow");
    const random = rng(seed);
    const pick = <X,>(list: X[]) => list[Math.floor(random() * list.length)]!;
    // Synthetic paths only: nested dirs, a page and directory of the same name,
    // a week-number directory, and non-ASCII and astral keys.
    const slugPool = ["index", "notes/a", "notes/b", "notes", "notes/deep/x", "week-1/day", "week-10/day", "zeta/é", "zeta/\u{1F600}", "zeta/", "updates/2026-01-01", "a/b/c/d"];
    for (let i = 0; i < 160; i++) slugPool.push(`bulk/${String(i).padStart(3, "0")}`);
    const pdfPool = ["notes/a.pdf", "papers/one.pdf", "papers/two.pdf", "zeta/\u{1F600}.pdf", "index.pdf"];
    const live = new Set<string>();
    let run = 0;
    const page = (slug: string, runId?: string, sensitive = false) => svc.mutation(api.documents.upsert, {
      siteSlug: "alpha", ...(runId ? { runId } : {}), slug, title: `T ${slug} ${Math.floor(random() * 4)}`, content: `body ${random()}`, contentHash: `h${Math.floor(random() * 1e9)}`, tags: random() < 0.3 ? ["tag"] : [], sensitive,
    });
    // Seed: an unscoped bulk write (full builds).
    for (const slug of slugPool.slice(0, 60)) { await page(slug); live.add(slug); }
    await svc.mutation(api.documents.upsertPdfAsset, { siteSlug: "alpha", path: "papers/one.pdf", blobUrl: "https://fixture.invalid/p1", sizeBytes: 3, contentHash: "p1", ownerSlugs: [], sensitive: false });
    await settle(t);
    let deltas = 0;
    for (let step = 0; step < 14; step++) {
      const runId = `scoped:${String(++run).padStart(8, "0")}-0000-0000-0000-000000000000`;
      const documents = [...new Set(Array.from({ length: 1 + Math.floor(random() * 24) }, () => pick(slugPool)))];
      const pdfs = [...new Set(Array.from({ length: Math.floor(random() * 3) }, () => pick(pdfPool)))];
      const images = step % 4 === 3 ? ["img/shared.png"] : [];
      await svc.mutation(api.sites.beginPublish, { slug: "alpha", runId, scope: { documents, assets: [...pdfs.map(path => `pdf:${path}`), ...images.map(path => `file:${path}`)] } });
      for (const slug of documents) {
        const sensitive = random() < 0.12;
        await page(slug, runId, sensitive);
        if (sensitive) live.delete(slug); else live.add(slug);
      }
      for (const path of pdfs) {
        const restricted = random() < 0.25;
        await svc.mutation(api.documents.upsertPdfAsset, { siteSlug: "alpha", runId, path, blobUrl: `https://fixture.invalid/${step}`, sizeBytes: 3, contentHash: `p${step}`, ownerSlugs: [], sensitive: restricted });
      }
      for (const path of images) {
        // An image-only change: its owner pages get a new asset version.
        await svc.mutation(api.documents.upsertFileAsset, { siteSlug: "alpha", runId, path, blobUrl: `https://fixture.invalid/i${step}`, sizeBytes: 3, contentHash: `i${step}`,
          ownerSlugs: [...live].slice(0, 2), sensitive: false });
      }
      await svc.mutation(api.sites.finishPublish, { slug: "alpha", runId });
      if (step === 6) {
        // An unjournaled deletion: invalidates without a delta (full builds).
        const victim = [...live][0]!;
        await svc.mutation(api.documents.deleteBySlug, { siteSlug: "alpha", slug: victim });
        live.delete(victim);
      }
      await settle(t);

      const site = await siteRow(t, siteId);
      expect(site.manifestRoot?.revision).toBe(site.manifestRevision);
      const deltaHash = site.manifestRoot!.rootHash;
      // Same state, built from scratch: byte-identical root.
      await t.action(internal.manifestRootFullBuilder.build, { siteSlug: "alpha" });
      await settle(t);
      expect((await siteRow(t, siteId)).manifestRoot!.rootHash).toBe(deltaHash);

      // Assembled v3 content equals the v2 snapshot of the same revision.
      const v2 = await v2Snapshot(t, siteId);
      const v3 = await assembled(t, siteId);
      expect(v3.pages.map(row => pageFromRow(row).page).sort(jsOrder(p => p.slug))).toEqual(v2.pages);
      expect(assetVersionsFromPageRows(v3.pages)).toEqual(v2.assetVersions);
      expect(v3.assets.map(assetFromRow).sort(jsOrder(a => a.path))).toEqual(v2.assets);
      expect(compactTreeFromDirs(v3.dirs)).toEqual(v2.compactTree);
      // And the shadow verifier agrees.
      expect(await t.action(internal.manifestRootBuilder.verifyShadow, { siteSlug: "alpha" })).toEqual({ match: true, section: null });
      const events = await t.query(internal.manifestBuildEvents.list, { siteSlug: "alpha" });
      deltas = events.filter(event => event.format === 3 && event.strategy === "delta" && event.outcome === "installed").length;
    }
    // Most steps took the delta path; the deletion and the seed took full builds.
    expect(deltas).toBeGreaterThanOrEqual(8);
    const events = await t.query(internal.manifestBuildEvents.list, { siteSlug: "alpha" });
    expect(events.some(event => event.strategy === "verify" && event.shadowMatch === true)).toBe(true);
    expect(events.every(event => event.shadowMatch !== false)).toBe(true);
    // The v2 install owns the receipt in shadow mode.
    const receipt = await t.run(ctx => ctx.db.query("manifestReceipts").withIndex("by_site", q => q.eq("siteId", siteId)).first());
    expect(receipt?.receipt?.hash).toBe((await siteRow(t, siteId)).manifestSnapshot!.hash);
    await drainScheduled(t);
  } finally { restore(); }
}, 120_000);

test("format 3: only v3 builds run, the receipt carries the root hash, the fence uses it, and currentRoot follows D7", async () => {
  const { t, service: svc, restore } = setup();
  try {
    const siteId = await insertSite(t, "alpha", 3);
    await svc.mutation(api.documents.upsert, { siteSlug: "alpha", slug: "index", title: "Home", content: "x", contentHash: "h0", tags: [] });
    await settle(t);
    let site = await siteRow(t, siteId);
    expect(site.manifestSnapshot).toBeUndefined();
    expect(site.manifestRoot?.revision).toBe(1);
    const runId = "scoped:00000001-0000-0000-0000-000000000000";
    await svc.mutation(api.sites.beginPublish, { slug: "alpha", runId, scope: { documents: ["index", "guide/start", "never"], assets: ["pdf:guide/a.pdf", "file:x.png"] } });
    expect((await svc.query(api.manifestChunks.currentRoot, { siteSlug: "alpha" })).root).toBeNull(); // D7: publisher holds the lease
    await svc.mutation(api.documents.upsert, { siteSlug: "alpha", runId, slug: "guide/start", title: "Start", content: "y", contentHash: "h1", tags: [] });
    await svc.mutation(api.documents.upsertPdfAsset, { siteSlug: "alpha", runId, path: "guide/a.pdf", blobUrl: "https://fixture.invalid/a", sizeBytes: 1, contentHash: "pa", ownerSlugs: [], sensitive: false });
    await svc.mutation(api.sites.finishPublish, { slug: "alpha", runId });
    await settle(t);
    site = await siteRow(t, siteId);
    expect(site.manifestSnapshot).toBeUndefined();
    const current = await svc.query(api.manifestChunks.currentRoot, { siteSlug: "alpha" });
    expect(current.format).toBe(3);
    expect(current.root).toMatchObject({ revision: 2, rootHash: site.manifestRoot!.rootHash, rootVersion: MANIFEST_ROOT_VERSION, ruleId: CHUNK_RULE.id });
    const sections = JSON.parse(current.root!.sections) as RootSections;
    expect(sections.pages.entries.reduce((n, e) => n + e[2], 0)).toBe(2);
    const receipt = await t.run(ctx => ctx.db.query("manifestReceipts").withIndex("by_site", q => q.eq("siteId", siteId)).first());
    expect(receipt?.receipt).toEqual({ revision: 2, hash: site.manifestRoot!.rootHash, documents: ["h0", "h1", null], assets: ["pa", null] });
    expect(await t.query(api.manifestCache.knownState, { siteSlug: "alpha" }).catch(() => null)).toBeNull(); // service-only
    expect((await svc.query(api.manifestCache.knownState, { siteSlug: "alpha" }))?.snapshotHash).toBe(site.manifestRoot!.rootHash);
    const events = await t.query(internal.manifestBuildEvents.list, { siteSlug: "alpha" });
    expect(events.find(event => event.strategy === "delta")).toMatchObject({ format: 3, outcome: "installed", changedDocuments: 1, changedAssets: 1 });
    expect(events.some(event => event.format === undefined)).toBe(false); // no v2 builds
    // Chunk reads: in input order, null for unknown hashes, bounded.
    const [first] = sections.pages.entries;
    const read = await svc.query(api.manifestChunks.chunks, { siteSlug: "alpha", hashes: ["0".repeat(24), first![1]] });
    expect(read[0]).toBeNull();
    expect(read[1]).toMatchObject({ hash: first![1], section: "pages" });
    await expect(svc.query(api.manifestChunks.chunks, { siteSlug: "alpha", hashes: Array(33).fill("x") })).rejects.toThrow("limit");
    // A new revision makes the root stale until rebuilt.
    await t.run(ctx => ctx.db.patch(siteId, { manifestRevision: 3 }));
    expect((await svc.query(api.manifestChunks.currentRoot, { siteSlug: "alpha" })).root).toBeNull();
    expect((await svc.query(api.manifestCache.knownState, { siteSlug: "alpha" }))?.snapshotHash).toBeNull();
    // Format 2 and shadow never serve a root.
    await t.run(async ctx => ctx.db.patch(siteId, { manifestRevision: 2, config: { ...(await ctx.db.get(siteId))!.config, manifestFormat: "shadow" } }));
    expect(await svc.query(api.manifestChunks.currentRoot, { siteSlug: "alpha" })).toEqual({ format: "shadow", root: null });
    await drainScheduled(t);
  } finally { restore(); }
}, 60_000);

test("service auth: root and chunk reads deny without a verified service identity", async () => {
  const { t, restore } = setup();
  try {
    await insertSite(t, "alpha", 3);
    await expect(t.query(api.manifestChunks.currentRoot, { siteSlug: "alpha" })).rejects.toThrow("Unauthorized");
    await expect(t.query(api.manifestChunks.chunks, { siteSlug: "alpha", hashes: [] })).rejects.toThrow("Unauthorized");
    await expect(t.withIdentity({ ...service, role: "reader" }).query(api.manifestChunks.chunks, { siteSlug: "alpha", hashes: [] })).rejects.toThrow("Unauthorized");
  } finally { restore(); }
});

// --- Direct root installation: fences and GC ---------------------------------

const pageRow = (slug: string, hash = "h"): PageRow => [slug, slug, [], null, hash, false, 1];
function rootFor(siteSlug: string, slugs: string[], hash = "h") {
  const chunks = chunkRun("pages", slugs.sort().map(slug => pageRow(slug, hash)));
  const root = rootOf({ schemaVersion: 1, siteSlug, sections: { pages: chunks.map(entryOf), assets: [], dirs: [] } });
  return { chunks, root };
}
async function stageAndInstall(t: T, siteSlug: string, built: ReturnType<typeof rootFor>, extra: { revision?: number; generation?: number; baseRootHash?: string | null } = {}) {
  await t.mutation(internal.manifestChunks.stageChunks, { siteSlug, chunks: built.chunks.map(chunk => ({ section: "pages" as const, hash: chunk.hash, body: chunk.body, count: chunk.count, bytes: chunk.bytes })) });
  const site = await t.run(ctx => ctx.db.query("sites").withIndex("by_slug", q => q.eq("slug", siteSlug)).first());
  return t.mutation(internal.manifestChunks.installRoot, {
    siteSlug, revision: extra.revision ?? site!.manifestRevision ?? 0, ...(extra.generation !== undefined ? { generation: extra.generation } : {}),
    ...(extra.baseRootHash !== undefined ? { baseRootHash: extra.baseRootHash } : {}),
    rootHash: built.root.rootHash, rootVersion: MANIFEST_ROOT_VERSION, ruleId: CHUNK_RULE.id, schemaVersion: 1, sections: sectionsJson(built.root.sections), generatedAt: 1,
  });
}
const chunkRows = (t: T, siteId: Id<"sites">) => t.run(ctx => ctx.db.query("manifestChunks").withIndex("by_site_hash", q => q.eq("siteId", siteId)).collect());

test("installRoot fences: missing site, generation, active writer, stale revision, base root changed", async () => {
  const { t, restore } = setup();
  try {
    const siteId = await insertSite(t, "alpha", 3);
    const one = rootFor("alpha", ["a", "b"]);
    expect(await t.mutation(internal.manifestChunks.installRoot, { siteSlug: "nosuch", revision: 0, rootHash: "x", rootVersion: 1, ruleId: 1, schemaVersion: 1, sections: "{}", generatedAt: 1 })).toBe("missing-site");
    // A queued job owns the lease: a build without its generation cannot install.
    await t.run(ctx => ctx.db.patch(siteId, { manifestRootBuildQueuedAt: Date.now(), manifestRootBuildGeneration: 4 }));
    expect(await stageAndInstall(t, "alpha", one)).toBe("stale-revision");
    expect(await stageAndInstall(t, "alpha", one, { generation: 3 })).toBe("stale-revision");
    // A live scoped writer: discarded, lease released.
    await t.run(ctx => ctx.db.patch(siteId, { publishRunId: "scoped:x", publishLockUntil: Date.now() + 60_000 }));
    expect(await stageAndInstall(t, "alpha", one, { generation: 4 })).toBe("active-writer");
    expect((await siteRow(t, siteId)).manifestRootBuildQueuedAt).toBeUndefined();
    await t.run(ctx => ctx.db.patch(siteId, { publishRunId: undefined, publishLockUntil: undefined }));
    // Stale revision: discarded and a fresh build queued.
    await t.run(ctx => ctx.db.patch(siteId, { manifestRevision: 5 }));
    expect(await stageAndInstall(t, "alpha", one, { revision: 4 })).toBe("stale-revision");
    expect((await siteRow(t, siteId)).manifestRootBuildGeneration).toBe(5);
    await drainScheduled(t);
    await t.run(ctx => ctx.db.patch(siteId, { manifestRootBuildQueuedAt: undefined }));
    expect(await stageAndInstall(t, "alpha", one)).toBe("installed");
    expect((await siteRow(t, siteId)).manifestRoot).toMatchObject({ revision: 5, rootHash: one.root.rootHash });
    // A delta whose base root is no longer installed.
    const two = rootFor("alpha", ["a", "b", "c"]);
    expect(await stageAndInstall(t, "alpha", two, { baseRootHash: "not-the-base" })).toBe("base-changed");
    expect(await stageAndInstall(t, "alpha", two, { baseRootHash: null })).toBe("base-changed");
    expect(await stageAndInstall(t, "alpha", two, { baseRootHash: one.root.rootHash })).toBe("installed");
    // Old roots: the newest three are kept.
    for (const slug of ["d", "e", "f"]) expect(await stageAndInstall(t, "alpha", rootFor("alpha", ["a", slug]))).toBe("installed");
    expect((await t.run(ctx => ctx.db.query("manifestRoots").withIndex("by_site_revision", q => q.eq("siteId", siteId)).collect())).length).toBe(3);
    // An expired lease is recovered; a failed build retries twice, then stops.
    await t.run(ctx => ctx.db.patch(siteId, { manifestRootBuildQueuedAt: Date.now() - 120_001 }));
    expect(await t.mutation(internal.manifestChunks.requestRootBuild, { siteSlug: "alpha" })).toBe("queued");
    await drainScheduled(t);
    const generation = (await siteRow(t, siteId)).manifestRootBuildGeneration!;
    await t.mutation(internal.manifestChunks.rootFailed, { siteSlug: "alpha", generation, attempt: 0 });
    expect((await siteRow(t, siteId)).manifestRootBuildGeneration).toBe(generation + 1);
    await drainScheduled(t);
    await t.mutation(internal.manifestChunks.rootFailed, { siteSlug: "alpha", generation: generation + 1, attempt: 2 });
    expect((await siteRow(t, siteId)).manifestRootBuildQueuedAt).toBeUndefined();
    expect((await siteRow(t, siteId)).manifestRootBuildGeneration).toBe(generation + 1);
    // Staging verifies hashes.
    await expect(t.mutation(internal.manifestChunks.stageChunks, { siteSlug: "alpha", chunks: [{ section: "pages", hash: "0".repeat(24), body: "[]", count: 0, bytes: 2 }] })).rejects.toThrow("hash mismatch");
    await drainScheduled(t);
  } finally { restore(); }
});

test("GC: marks settle after install, 24 h grace, re-reference clears, never the current root, per site", async () => {
  const { t, restore } = setup();
  try {
    const alpha = await insertSite(t, "alpha", 3);
    const beta = await insertSite(t, "beta", 3);
    const a = rootFor("alpha", ["x"], "one");
    const b = rootFor("alpha", ["x"], "two");
    expect(await stageAndInstall(t, "alpha", a)).toBe("installed");
    await settle(t);
    const [hashA] = a.chunks.map(chunk => chunk.hash);
    const [hashB] = b.chunks.map(chunk => chunk.hash);
    expect((await chunkRows(t, alpha)).find(row => row.hash === hashA)?.unreferencedAt).toBeUndefined();
    // Beta holds the very same chunk body (same hash), unreferenced and old.
    await t.mutation(internal.manifestChunks.stageChunks, { siteSlug: "beta", chunks: [{ section: "pages", hash: hashA!, body: a.chunks[0]!.body, count: 1, bytes: a.chunks[0]!.bytes }] });
    expect(await stageAndInstall(t, "alpha", b)).toBe("installed");
    await settle(t);
    let rows = await chunkRows(t, alpha);
    const marked = rows.find(row => row.hash === hashA)!;
    expect(marked.unreferencedAt).toBeNumber();
    expect(rows.find(row => row.hash === hashB)?.unreferencedAt).toBeUndefined();
    // Within grace: kept, and still served.
    expect((await t.mutation(internal.manifestChunks.sweepChunks, { siteId: alpha })).deleted).toBe(0);
    expect((await t.query(internal.manifestChunks.loadChunks, { siteSlug: "alpha", hashes: [hashA!] }))[0]?.hash).toBe(hashA);
    // Re-reference (a revert): the mark clears.
    expect(await stageAndInstall(t, "alpha", a)).toBe("installed");
    await settle(t);
    rows = await chunkRows(t, alpha);
    expect(rows.find(row => row.hash === hashA)?.unreferencedAt).toBeUndefined();
    expect(rows.find(row => row.hash === hashB)?.unreferencedAt).toBeNumber();
    // Past grace: the unreferenced chunk goes; a current-root chunk with a
    // stale mark is unmarked instead; beta's identical chunk is untouched.
    const old = Date.now() - CHUNK_GC_GRACE_MS - 1;
    await t.run(async ctx => {
      for (const row of await ctx.db.query("manifestChunks").collect()) await ctx.db.patch(row._id, { unreferencedAt: old });
    });
    expect(await t.mutation(internal.manifestChunks.sweepChunks, { siteId: alpha })).toEqual({ deleted: 1, cleared: 1 });
    rows = await chunkRows(t, alpha);
    expect(rows.map(row => [row.hash, row.unreferencedAt])).toEqual([[hashA, undefined]]);
    expect((await chunkRows(t, beta)).map(row => [row.hash, row.unreferencedAt])).toEqual([[hashA, old]]);
    // `chunks` never crosses sites: beta-only hashes are unknown to alpha.
    await t.mutation(internal.manifestChunks.stageChunks, { siteSlug: "beta", chunks: [{ section: "pages", hash: hashB!, body: b.chunks[0]!.body, count: 1, bytes: b.chunks[0]!.bytes }] });
    expect(await t.withIdentity(service).query(api.manifestChunks.chunks, { siteSlug: "alpha", hashes: [hashB!] })).toEqual([null]);
    expect((await t.withIdentity(service).query(api.manifestChunks.chunks, { siteSlug: "beta", hashes: [hashB!] }))[0]?.hash).toBe(hashB);
    await drainScheduled(t);
  } finally { restore(); }
});

test("queueing by format: 2 builds v2 only, shadow both, 3 v3 only; the operator trigger and flag setter queue what is missing", async () => {
  const { t, restore } = setup();
  try {
    const jobs = async () => (await t.run(async ctx => (await ctx.db.system.query("_scheduled_functions").collect()).filter(job => job.state.kind === "pending").map(job => job.name))).sort();
    const two = await insertSite(t, "two");
    const shadow = await insertSite(t, "shadow", "shadow");
    const three = await insertSite(t, "three", 3);
    for (const siteSlug of ["two", "shadow", "three"]) await t.withIdentity(service).mutation(api.documents.upsert, { siteSlug, slug: "p", title: "P", content: "x", contentHash: "h", tags: [] });
    const names = await jobs();
    expect(names.filter(name => name.startsWith("manifestBuilder")).length).toBe(2);
    expect(names.filter(name => name.startsWith("manifestRootFullBuilder")).length).toBe(2);
    await drainScheduled(t);
    for (const id of [two, shadow, three]) await t.run(ctx => ctx.db.patch(id, { manifestBuildQueuedAt: undefined, manifestRootBuildQueuedAt: undefined }));
    expect(await t.mutation(internal.manifestChunks.requestRootBuild, { siteSlug: "two" })).toBe("queued");
    expect(await t.mutation(internal.manifestChunks.requestRootBuild, { siteSlug: "two" })).toBe("busy");
    await drainScheduled(t);
    await t.run(ctx => ctx.db.patch(two, { manifestRootBuildQueuedAt: undefined }));
    expect(await t.mutation(internal.manifestChunks.setManifestFormat, { siteSlug: "two", format: 3 })).toEqual({ format: 3 });
    expect((await siteRow(t, two)).config.manifestFormat).toBe(3);
    expect(await jobs()).toEqual(["manifestRootFullBuilder:build"]);
    await drainScheduled(t);
    await t.mutation(internal.manifestChunks.setManifestFormat, { siteSlug: "two", format: 2 });
    expect((await siteRow(t, two)).config.manifestFormat).toBeUndefined();
    await drainScheduled(t);
    void shadow; void three;
  } finally { restore(); }
});

test("root status reports counts, never keys", async () => {
  const { t, restore } = setup();
  try {
    await insertSite(t, "alpha", 3);
    expect(await stageAndInstall(t, "alpha", rootFor("alpha", ["a", "b", "c"]))).toBe("installed");
    const status = await t.query(internal.manifestChunks.rootStatus, { siteSlug: "alpha" });
    expect(status).toMatchObject({ format: 3, revision: 0, current: true, roots: 1, root: { entries: { pages: 1, assets: 0, dirs: 0 }, rows: { pages: 3, assets: 0, dirs: 0 } } });
    expect(JSON.stringify(status)).not.toContain("\"a\"");
    await drainScheduled(t);
  } finally { restore(); }
});

export type { ChunkEntry };

test("the chunk stager keeps writes under its byte rate (deployment write limit)", async () => {
  const calls: Array<{ at: number; bytes: number }> = [];
  const ctx = { runMutation: async (_fn: unknown, args: { chunks: Array<{ body: string }> }) => {
    calls.push({ at: Date.now(), bytes: args.chunks.reduce((sum, chunk) => sum + chunk.body.length, 0) });
    return { inserted: args.chunks.length, existing: 0 };
  } };
  const bytesPerSecond = 20 * STAGE_BATCH_BYTES; // three 1-batch flushes => waits of ~50 ms and ~100 ms
  const stager = new ChunkStager(ctx as any, "s", bytesPerSecond);
  const body = "x".repeat(STAGE_BATCH_BYTES);
  for (let i = 0; i < 3; i++) await stager.add("pages", { hash: `h${i}`, body, count: 1, bytes: body.length });
  await stager.flush();
  expect(calls.length).toBe(3);
  const span = calls[2].at - calls[0].at;
  expect(span).toBeGreaterThanOrEqual(90);
  expect(stager.inserted).toBe(3);
});

test("Diana manifest metadata is redacted before hashing and legacy private chunks fail closed", async () => {
  const { t, service: svc, restore } = setup();
  try {
    const siteSlug = "diana", slug = "notes";
    const siteId = await insertSite(t, siteSlug, "shadow");
    await svc.mutation(api.documents.upsert, { siteSlug, slug, title: 'Note <redact label="L.">Laster</redact>',
      content: "body", contentHash: "h", tags: [] });
    await t.run(async ctx => {
      const doc = await ctx.db.query("documents").withIndex("by_site_slug", q => q.eq("siteId", siteId).eq("slug", slug)).unique();
      await patchDocument(ctx, doc!, { description: "Jason Laster, Diana Pechter" });
    });
    await settle(t);
    const { pages, sections } = await assembled(t, siteId);
    expect(pages[0][1]).toBe("Note L.");
    expect(pages[0][3]).toBe("the caregiver, the patient");
    expect((await v2Snapshot(t, siteId)).pages[0].title).toBe("Note L.");
    const [legacy] = chunkRun("pages", [[slug, "Pechter", [], null, "h", false, 4]]);
    await t.mutation(internal.manifestChunks.stageChunks, { siteSlug, chunks: [
      { section: "pages", hash: legacy.hash, body: legacy.body, count: legacy.count, bytes: legacy.bytes },
    ] });
    const [bad, good] = await svc.query(api.manifestChunks.chunks, { siteSlug, hashes: [legacy.hash, sections.pages.entries[0][1]] });
    expect(bad).toBeNull();
    expect(good?.body).toContain("Note L.");
  } finally { restore(); }
});
