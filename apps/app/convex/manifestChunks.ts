// Format v3 (W1 design §2): storage, reads, installation and GC of the
// content-addressed manifest. The builders live in manifestRootBuilder.ts
// (default runtime, deltas) and manifestRootFullBuilder.ts (Node, full builds).
import { redactMetadata, sitePiiPatterns } from "@oncobase/wiki-content/pii";
import { v } from "convex/values";
import { CHUNK_RULE, locate, MANIFEST_ROOT_VERSION, parseChunkBody, sha256Hex24Sync, toPageRow, type AssetRow, type ChunkEntry, type PageRow } from "@oncobase/wiki-content/manifest-chunks";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { documentMetaReady, paginateDocumentMetadata } from "./lib/documentMeta";
import { manifestFence } from "./lib/accessRevision";
import {
  CHUNK_GC_BATCH, CHUNK_GC_GRACE_MS, CHUNK_WRITE_SPACING_MS, CHUNK_READ_LIMIT, currentRootPointer, installedRoot, isCurrentRootRow, manifestFormat, ownsRootBuild,
  parseRootSections, queueManifestRootBuild, rootHashes, ROOTS_KEPT, sectionValidator, SETTLE_BATCH,
} from "./lib/manifestRoot";
import { hasActiveScopedWriter, MANIFEST_SNAPSHOT_VERSION, queueSnapshotBuild } from "./lib/manifestRevision";
import { pageAssetVersion } from "./lib/pageAssetVersions";
import { query } from "./lib/serviceFunctions";
import { requireSite, rowBelongsToSite } from "./lib/site";

type Ctx = QueryCtx | MutationCtx;

async function chunkByHash(ctx: Ctx, siteId: Id<"sites">, hash: string) {
  // eslint-disable-next-line no-restricted-syntax -- requireSite resolved the tenant; the chunk index starts with its id.
  return ctx.db.query("manifestChunks").withIndex("by_site_hash", q => q.eq("siteId", siteId).eq("hash", hash)).first();
}

async function readChunks(ctx: Ctx, siteId: Id<"sites"> | null, hashes: string[]) {
  if (hashes.length > CHUNK_READ_LIMIT) throw new Error("Manifest chunk batch exceeds limit");
  return Promise.all(hashes.map(async hash => {
    const row = siteId ? await chunkByHash(ctx, siteId, hash) : null;
    return row ? { hash: row.hash, section: row.section, body: row.body } : null;
  }));
}

/**
 * The current v3 root for readers (contract for slice B). Non-null only when
 * the site serves format 3, a root is installed for the current revision, and
 * no publisher holds the lease (decision D7: same as `manifestCache.current`).
 */
export const currentRoot = query({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }) => {
    const { site } = await requireSite(ctx, siteSlug);
    const format = manifestFormat(site);
    if (!site || format !== 3) return { format, root: null };
    if (site.publishRunId && (site.publishLockUntil ?? 0) > Date.now()) return { format, root: null };
    const pointer = currentRootPointer(site);
    const row = pointer ? await ctx.db.get(pointer.rootId) : null;
    if (!pointer || !isCurrentRootRow(row) || row.siteId !== site._id || row.rootHash !== pointer.rootHash) return { format, root: null };
    return { format, root: { revision: row.revision, rootHash: row.rootHash, rootVersion: row.rootVersion, ruleId: row.ruleId, schemaVersion: row.schemaVersion, sections: row.sections, generatedAt: row.generatedAt } };
  },
});

/** Chunk bodies by hash, in input order; null for a hash this site does not
 * hold. Lookups are keyed by (site, hash), so no other site's chunk is ever
 * returned. Marked (recently replaced) chunks are still served during GC grace. */
export const chunks = query({
  args: { siteSlug: v.string(), hashes: v.array(v.string()) },
  handler: async (ctx, { siteSlug, hashes }) => {
    const { siteId, site } = await requireSite(ctx, siteSlug);
    const records = await readChunks(ctx, siteId, hashes);
    // Old hashes remain addressable during GC grace. Never serve a raw
    // page chunk, or rewrite its bytes under the old content hash.
    const patterns = sitePiiPatterns(siteSlug, site?.config.piiPatterns);
    return records.map(record => {
      if (record?.section !== "pages") return record;
      for (const [, title, , description] of parseChunkBody("pages", record.body)) {
        const safe = redactMetadata({ title, description }, patterns);
        if (safe.title !== title || safe.description !== description) return null;
      }
      return record;
    });
  },
});

/** Most keys one `publisherRootEntries` call answers (the scoped publish caps). */
const PUBLISHER_ROOT_KEYS = 2048;

/**
 * Publisher readiness without a receipt (retirements, a revision past the
 * receipt): the hashes the installed root lists for these page slugs and
 * `kind:path` asset keys. "" = listed without a hash, null = not listed (only
 * PDFs are ever listed). Reads only the chunks that cover the keys. Null when
 * `rootHash` is no longer the installed root, so the caller polls again.
 */
export const publisherRootEntries = query({
  args: { siteSlug: v.string(), rootHash: v.string(), slugs: v.array(v.string()), assetKeys: v.array(v.string()) },
  handler: async (ctx, { siteSlug, rootHash, slugs, assetKeys }) => {
    if (slugs.length + assetKeys.length > PUBLISHER_ROOT_KEYS) throw new Error("Too many readiness keys");
    const { site, siteId } = await requireSite(ctx, siteSlug);
    if (!site || !siteId) return null;
    const pointer = currentRootPointer(site);
    if (!pointer || pointer.rootHash !== rootHash) return null;
    const row = await ctx.db.get(pointer.rootId);
    if (!row || row.siteId !== siteId || row.rootHash !== rootHash) return null;
    const sections = parseRootSections(row.sections);
    const pdfPaths = assetKeys.map(key => key.startsWith("pdf:") ? key.slice(4) : null);
    const covering = (entries: ChunkEntry[], keys: Array<string | null>) => keys.map(key => key === null || !entries.length ? null : entries[locate(entries, key)]![1]);
    const pageHashes = covering(sections.pages.entries as ChunkEntry[], slugs);
    const assetHashes = covering(sections.assets.entries as ChunkEntry[], pdfPaths);
    const wanted = [...new Set([...pageHashes, ...assetHashes].filter((hash): hash is string => hash !== null))];
    const bodies = new Map<string, string>();
    await Promise.all(wanted.map(async hash => { const chunk = await chunkByHash(ctx, siteId, hash); if (chunk) bodies.set(hash, chunk.body); }));
    if (bodies.size !== wanted.length) return null;
    const pages = new Map<string, string>(), pdfs = new Map<string, string>();
    for (const hash of new Set(pageHashes)) if (hash) for (const r of parseChunkBody("pages", bodies.get(hash)!) as PageRow[]) pages.set(r[0], r[4] ?? "");
    for (const hash of new Set(assetHashes)) if (hash) for (const r of parseChunkBody("assets", bodies.get(hash)!) as AssetRow[]) pdfs.set(r[1], r[2] ?? "");
    return {
      documents: slugs.map(slug => pages.get(slug) ?? null),
      assets: pdfPaths.map(path => path === null ? null : pdfs.get(path) ?? null),
    };
  },
});

/** Builder reads (no service identity in scheduled actions). */
export const loadChunks = internalQuery({
  args: { siteSlug: v.string(), hashes: v.array(v.string()) },
  handler: async (ctx, { siteSlug, hashes }) => {
    const { siteId } = await requireSite(ctx, siteSlug);
    return readChunks(ctx, siteId, hashes);
  },
});

/** Operator and shadow-verifier view: counts and timestamps only. */
export const rootStatus = internalQuery({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }) => {
    const { site, siteId } = await requireSite(ctx, siteSlug);
    if (!site || !siteId) return null;
    const row = await installedRoot(ctx, site);
    const sections = row ? parseRootSections(row.sections) : null;
    const count = (section: "pages" | "assets" | "dirs") => sections?.[section].entries.reduce((total, entry) => total + entry[2], 0) ?? 0;
    // Bounded: a marked row is read whole (its body included).
    // eslint-disable-next-line no-restricted-syntax -- requireSite resolved the tenant; the chunk index starts with its id.
    const marked = await ctx.db.query("manifestChunks").withIndex("by_site_unreferenced", q => q.eq("siteId", siteId).gt("unreferencedAt", 0)).take(17);
    // eslint-disable-next-line no-restricted-syntax -- requireSite resolved the tenant; the root index starts with its id.
    const roots = await ctx.db.query("manifestRoots").withIndex("by_site_revision", q => q.eq("siteId", siteId)).collect();
    return {
      format: manifestFormat(site),
      revision: site.manifestRevision ?? 0,
      current: Boolean(currentRootPointer(site) && isCurrentRootRow(row)),
      root: row ? {
        revision: row.revision, generatedAt: row.generatedAt, rootVersion: row.rootVersion, ruleId: row.ruleId, rootBytes: row.sections.length,
        entries: { pages: sections!.pages.entries.length, assets: sections!.assets.entries.length, dirs: sections!.dirs.entries.length },
        rows: { pages: count("pages"), assets: count("assets"), dirs: count("dirs") },
      } : null,
      roots: roots.length,
      buildQueuedAt: site.manifestRootBuildQueuedAt ?? null,
      buildGeneration: site.manifestRootBuildGeneration ?? null,
      // Capped at 16: an operator only needs to see that GC is keeping up.
      markedChunks: Math.min(marked.length, 16),
      oldestMarkAt: marked.reduce<number | null>((oldest, chunk) => oldest === null || chunk.unreferencedAt! < oldest ? chunk.unreferencedAt! : oldest, null),
    };
  },
});

/** What a builder starts from: the revision and the installed root (any revision). */
export const buildState = internalQuery({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }) => {
    const { site } = await requireSite(ctx, siteSlug);
    if (!site) return null;
    const row = await installedRoot(ctx, site);
    return {
      revision: site.manifestRevision ?? 0,
      format: manifestFormat(site),
      root: site.manifestRoot?.metadataRedacted && isCurrentRootRow(row) ? { revision: row.revision, rootHash: row.rootHash, sections: row.sections } : null,
    };
  },
});

/**
 * One page of public page rows in key order, for the full builder: live,
 * non-sensitive documents with their asset version, exactly the rows
 * `pageRowsFromManifest` makes of the v2 public snapshot. Reads the
 * `by_site_slug` index, whose string order is UTF-8 byte order (verified
 * against the local backend), so the builder can chunk as it streams.
 */
export const fullBuildPages = internalQuery({
  args: { siteSlug: v.string(), cursor: v.union(v.string(), v.null()), numItems: v.number() },
  handler: async (ctx, { siteSlug, cursor, numItems }) => {
    const site = await requireSite(ctx, siteSlug);
    if (!site.siteId) return { rows: [] as PageRow[], isDone: true, continueCursor: null };
    const siteId = site.siteId;
    // The legacy source reads whole documents (bodies, embeddings): cap bytes, not rows.
    const result = await paginateDocumentMetadata(ctx, { ...site, siteId }, "by_site_slug", q => q.eq("siteId", siteId),
      { cursor, numItems: Math.min(Math.max(1, numItems), 1000), ...(documentMetaReady(site) ? {} : { maximumBytesRead: 8 * 1024 * 1024 }) });
    // One indexed asset-version read per page, issued together: read one at a
    // time they made prod's 10k-page full build spend ~34 s in this query.
    const docs = result.page.filter(doc => rowBelongsToSite(doc, site) && !doc.deletedAt && doc.sensitive !== true);
    const versions = await Promise.all(docs.map(doc => pageAssetVersion(ctx, siteId, doc.slug)));
    const patterns = sitePiiPatterns(siteSlug, site.site?.config.piiPatterns);
    const rows: PageRow[] = docs.map((doc, i) => toPageRow(redactMetadata({ slug: doc.slug, title: doc.title, tags: doc.tags, description: doc.description ?? null, contentHash: doc.contentHash ?? null, sensitive: false, size: doc.size }, patterns), versions[i]?.version));
    return { rows, isDone: result.isDone, continueCursor: result.isDone ? null : result.continueCursor };
  },
});

const stagedChunk = v.object({ section: sectionValidator, hash: v.string(), body: v.string(), count: v.number(), bytes: v.number() });

/**
 * Insert chunks a build produced, deduplicated by (site, hash). A new row is
 * born marked: until a root that holds it is installed, it is an orphan the
 * sweeper may collect. An existing marked row has its mark refreshed, so the
 * 24-hour grace covers the time until this build installs. The installer's
 * settle step clears the marks of the chunks the installed root holds.
 */
export const stageChunks = internalMutation({
  args: { siteSlug: v.string(), chunks: v.array(stagedChunk) },
  handler: async (ctx, { siteSlug, chunks: staged }) => {
    const { siteId } = await requireSite(ctx, siteSlug);
    if (!siteId) throw new Error("Unknown site");
    const now = Date.now();
    let inserted = 0, existing = 0;
    for (const chunk of staged) {
      if (sha256Hex24Sync(chunk.body) !== chunk.hash) throw new Error("Manifest chunk hash mismatch");
      const row = await chunkByHash(ctx, siteId, chunk.hash);
      if (row) {
        existing++;
        if (row.unreferencedAt !== undefined) await ctx.db.patch(row._id, { unreferencedAt: now });
        continue;
      }
      await ctx.db.insert("manifestChunks", { siteId, ...chunk, unreferencedAt: now });
      inserted++;
    }
    return { inserted, existing };
  },
});

const receiptEntries = v.array(v.union(v.string(), v.null()));
export type InstallRootOutcome = "installed" | "missing-site" | "active-writer" | "stale-revision" | "base-changed";

/**
 * Install a built root. Keeps the v2 install fences (build generation, active
 * scoped writer, revision match) and adds one: a delta's base root must still
 * be the installed one. Writes the W4 readiness receipt (hash = root hash) on
 * format-3 sites; in shadow mode the v2 install owns the receipt.
 */
export const installRoot = internalMutation({
  args: {
    siteSlug: v.string(), revision: v.number(), generation: v.optional(v.number()),
    /** The root a delta patched; absent for full builds (they depend on no base). */
    baseRootHash: v.optional(v.union(v.string(), v.null())),
    rootHash: v.string(), rootVersion: v.number(), ruleId: v.number(), schemaVersion: v.number(), sections: v.string(), generatedAt: v.number(),
    receipt: v.optional(v.object({ runId: v.string(), documents: receiptEntries, assets: receiptEntries })),
  },
  handler: async (ctx, args): Promise<InstallRootOutcome> => {
    const { site, siteId } = await requireSite(ctx, args.siteSlug);
    if (!site || !siteId) return "missing-site";
    if (!ownsRootBuild(site, args.generation)) return "stale-revision";
    if (hasActiveScopedWriter(site)) {
      await ctx.db.patch(siteId, { manifestRootBuildQueuedAt: undefined });
      return "active-writer";
    }
    if ((site.manifestRevision ?? 0) !== args.revision || args.rootVersion !== MANIFEST_ROOT_VERSION || args.ruleId !== CHUNK_RULE.id) {
      await ctx.db.patch(siteId, { manifestRootBuildQueuedAt: undefined });
      await queueManifestRootBuild(ctx, siteId);
      return "stale-revision";
    }
    const previous = await installedRoot(ctx, site);
    if (args.baseRootHash !== undefined && (previous?.rootHash ?? null) !== args.baseRootHash) {
      await ctx.db.patch(siteId, { manifestRootBuildQueuedAt: undefined });
      if (!currentRootPointer(site)) await queueManifestRootBuild(ctx, siteId);
      return "base-changed";
    }
    const rootId = await ctx.db.insert("manifestRoots", {
      siteId, revision: args.revision, rootVersion: args.rootVersion, ruleId: args.ruleId, schemaVersion: args.schemaVersion,
      rootHash: args.rootHash, sections: args.sections, generatedAt: args.generatedAt,
    });
    await ctx.db.patch(siteId, {
      manifestRoot: { metadataRedacted: true, revision: args.revision, rootVersion: args.rootVersion, rootHash: args.rootHash, rootId },
      manifestRootBuildQueuedAt: undefined,
    });
    // Keep the newest ROOTS_KEPT root rows.
    // eslint-disable-next-line no-restricted-syntax -- requireSite resolved the tenant; the root index starts with its id.
    const roots = await ctx.db.query("manifestRoots").withIndex("by_site_revision", q => q.eq("siteId", siteId)).order("desc").take(ROOTS_KEPT + 8);
    for (const old of roots.slice(ROOTS_KEPT)) if (old._id !== rootId) await ctx.db.delete(old._id);
    // Settle GC marks after the transaction: chunks that left the root get
    // marked, chunks that (re)entered it get cleared. Batches bound how many
    // chunk rows (bodies included) one settle transaction reads.
    const next = rootHashes(parseRootSections(args.sections));
    const before = previous ? rootHashes(parseRootSections(previous.sections)) : new Set<string>();
    const changed = [...[...before].filter(hash => !next.has(hash)), ...[...next].filter(hash => !before.has(hash))];
    for (let at = 0, n = 0; at < changed.length; at += SETTLE_BATCH, n++) {
      await ctx.scheduler.runAfter(n * CHUNK_WRITE_SPACING_MS, internal.manifestChunks.settleMarks, { siteId, hashes: changed.slice(at, at + SETTLE_BATCH) });
    }
    await ctx.scheduler.runAfter(CHUNK_GC_GRACE_MS + 60_000, internal.manifestChunks.sweepChunks, { siteId });
    const format = manifestFormat(site);
    if (args.receipt && format === 3) {
      // Same transaction as the root, as in v2: a reader of an installed
      // revision sees its receipt or knows none is coming.
      // eslint-disable-next-line no-restricted-syntax -- requireSite resolved the tenant; the receipt index is keyed by its id.
      const row = await ctx.db.query("manifestReceipts").withIndex("by_site", q => q.eq("siteId", siteId)).first();
      if (row && !row.receipt && row.runId === args.receipt.runId && row.minimumRevision <= args.revision &&
          row.documents.length === args.receipt.documents.length && row.assets.length === args.receipt.assets.length) {
        await ctx.db.patch(row._id, { receipt: { revision: args.revision, hash: args.rootHash, documents: args.receipt.documents, assets: args.receipt.assets } });
      }
    }
    if (format === "shadow") await ctx.scheduler.runAfter(2_000, internal.manifestRootBuilder.verifyShadow, { siteSlug: args.siteSlug, revision: args.revision, attempt: 0 });
    return "installed";
  },
});

/** A failed v3 build: release the lease and retry twice with backoff, as v2 does. */
export const rootFailed = internalMutation({
  args: { siteSlug: v.string(), generation: v.optional(v.number()), attempt: v.optional(v.number()), clientTraceId: v.optional(v.string()) },
  handler: async (ctx, { siteSlug, generation, attempt = 0, clientTraceId }): Promise<null> => {
    const { site, siteId } = await requireSite(ctx, siteSlug);
    if (!site || !siteId || !ownsRootBuild(site, generation)) return null;
    await ctx.db.patch(siteId, { manifestRootBuildQueuedAt: undefined });
    // A retry is always a full build: it does not depend on a base root.
    if (attempt < 2 && !hasActiveScopedWriter(site)) await queueManifestRootBuild(ctx, siteId, attempt === 0 ? 250 : 1000, undefined, clientTraceId, attempt + 1);
    return null;
  },
});

async function currentHashes(ctx: Ctx, siteId: Id<"sites">) {
  const site = await ctx.db.get(siteId);
  const row = site ? await installedRoot(ctx, site) : null;
  return row ? rootHashes(parseRootSections(row.sections)) : new Set<string>();
}

/** Reconcile marks with the installed root, whatever order installs ran in:
 * a hash the root holds is unmarked; any other is marked (kept if already). */
export const settleMarks = internalMutation({
  args: { siteId: v.id("sites"), hashes: v.array(v.string()) },
  handler: async (ctx, { siteId, hashes }) => {
    const held = await currentHashes(ctx, siteId);
    const now = Date.now();
    for (const hash of hashes) {
      const row = await chunkByHash(ctx, siteId, hash);
      if (!row) continue;
      if (held.has(hash)) { if (row.unreferencedAt !== undefined) await ctx.db.patch(row._id, { unreferencedAt: undefined }); }
      else if (row.unreferencedAt === undefined) await ctx.db.patch(row._id, { unreferencedAt: now });
    }
    return null;
  },
});

/** Delete chunks marked more than 24 hours ago, re-checking each against the
 * installed root first (one held again is unmarked instead). Chains while a
 * full batch was found. Never touches another site's rows. */
export const sweepChunks = internalMutation({
  args: { siteId: v.id("sites") },
  handler: async (ctx, { siteId }): Promise<{ deleted: number; cleared: number }> => {
    const held = await currentHashes(ctx, siteId);
    const cutoff = Date.now() - CHUNK_GC_GRACE_MS;
    // eslint-disable-next-line no-restricted-syntax -- Scheduled per site by installRoot; the index starts with that site's id.
    const due = await ctx.db.query("manifestChunks").withIndex("by_site_unreferenced", q => q.eq("siteId", siteId).gt("unreferencedAt", 0).lt("unreferencedAt", cutoff)).take(CHUNK_GC_BATCH);
    let deleted = 0, cleared = 0;
    for (const row of due) {
      if (held.has(row.hash)) { await ctx.db.patch(row._id, { unreferencedAt: undefined }); cleared++; }
      else { await ctx.db.delete(row._id); deleted++; }
    }
    if (due.length === CHUNK_GC_BATCH) await ctx.scheduler.runAfter(CHUNK_WRITE_SPACING_MS, internal.manifestChunks.sweepChunks, { siteId });
    return { deleted, cleared };
  },
});

/** What the shadow verifier compares: the v2 snapshot and the v3 root of one revision. */
export const shadowState = internalQuery({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }) => {
    const { site } = await requireSite(ctx, siteSlug);
    if (!site) return null;
    const row = await installedRoot(ctx, site);
    const fence = manifestFence(site);
    return {
      revision: site.manifestRevision ?? 0,
      publishing: fence.publishing,
      snapshot: site.manifestSnapshot ? { revision: site.manifestSnapshot.revision, formatVersion: site.manifestSnapshot.formatVersion, storageId: site.manifestSnapshot.storageId, hash: site.manifestSnapshot.hash } : null,
      // The installed root whatever the format (shadow sites included), in
      // `currentRoot`'s shape; compare `revision` with the site's to know if it is current.
      root: isCurrentRootRow(row) ? { revision: row.revision, rootHash: row.rootHash, rootVersion: row.rootVersion, ruleId: row.ruleId, schemaVersion: row.schemaVersion, sections: row.sections, generatedAt: row.generatedAt } : null,
    };
  },
});

/**
 * Operator: queue a full v3 build for one site, whatever its format (the
 * backfill before shadow or a flip). `npx convex run manifestChunks:requestRootBuild '{"siteSlug":"…"}'`
 */
export const requestRootBuild = internalMutation({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }): Promise<"queued" | "busy" | "missing-site"> => {
    const { site, siteId } = await requireSite(ctx, siteSlug);
    if (!site || !siteId || site.status !== "active") return "missing-site";
    if (hasActiveScopedWriter(site)) return "busy";
    const generation = site.manifestRootBuildGeneration;
    await queueManifestRootBuild(ctx, siteId, 0);
    return (await ctx.db.get(siteId))?.manifestRootBuildGeneration !== generation ? "queued" : "busy";
  },
});

/**
 * Operator: set a site's manifest format, then queue whatever build the new
 * format needs and does not have for the current revision. Rollback to 2
 * queues one v2 full build; v3 rows are left for the sweeper.
 */
export const setManifestFormat = internalMutation({
  args: { siteSlug: v.string(), format: v.union(v.literal(2), v.literal("shadow"), v.literal(3)) },
  handler: async (ctx, { siteSlug, format }) => {
    const { site, siteId } = await requireSite(ctx, siteSlug);
    if (!site || !siteId) throw new Error("Unknown site");
    const { manifestFormat: _previous, ...config } = site.config;
    await ctx.db.patch(siteId, { config: format === 2 ? config : { ...config, manifestFormat: format } });
    const next = await ctx.db.get(siteId);
    if (next && !hasActiveScopedWriter(next)) {
      const snapshot = next.manifestSnapshot;
      const snapshotCurrent = snapshot && snapshot.revision === (next.manifestRevision ?? 0) && snapshot.formatVersion === MANIFEST_SNAPSHOT_VERSION;
      if (format !== 3 && !snapshotCurrent) await queueSnapshotBuild(ctx, siteId, 0);
      if (format !== 2 && !currentRootPointer(next)) await queueManifestRootBuild(ctx, siteId, 0);
    }
    return { format };
  },
});

export type ManifestRootRow = Doc<"manifestRoots">;
