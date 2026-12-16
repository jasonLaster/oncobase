// Format v3 delta builder and shadow verifier (W1 design §3.1, §6.1 step 3).
// Default (V8) runtime, like manifestDeltaBuilder: a publish's delta reads
// the changed rows and only the chunks of the runs they touch. Anything it
// cannot apply hands off to the Node full builder under the same ownership.
import { v } from "convex/values";
import { isGlobalManifestAsset, WIKI_MANIFEST_SCHEMA_VERSION, type WikiManifest } from "@oncobase/wiki-content";
import {
  applySectionDelta, CHUNK_RULE, locate, MANIFEST_ROOT_VERSION, MANIFEST_SECTIONS, parseChunkBody, patchDirRows, rootOf, rowKey, sha256Hex24Sync, toPageRow, touchedRuns,
  type AssetRow, type ChunkEntry, type DirRow, type PageRow, type Section, type SectionDeltaResult, type SectionRow,
} from "@oncobase/wiki-content/manifest-chunks";
import type { ManifestTelemetry } from "../shared/manifest-telemetry";
import { internal } from "./_generated/api";
import { internalAction, type ActionCtx } from "./_generated/server";
import { emitManifestTelemetry } from "./lib/manifestInstall";
import { MANIFEST_SNAPSHOT_VERSION, type ManifestDelta } from "./lib/manifestRevision";
import {
  ChunkStager, CHUNK_READ_LIMIT, firstDifferentSection, MANIFEST_ROOT_DELTA_LIMIT, parseRootSections, recordRootFailure, rootBuildArgs, rootFromV2, rootReceipt,
  sectionsJson, type RootSections,
} from "./lib/manifestRoot";

type FallbackReason = "full-required" | "base-unavailable" | "delta-failed";
type Phases = ManifestTelemetry["phases"];
type Counts = NonNullable<ManifestTelemetry["counts"]>;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; results[index] = await fn(items[index]!); }
  }));
  return results;
}

function batches<T>(items: T[], size: number) {
  const out: T[][] = [];
  for (let at = 0; at < items.length; at += size) out.push(items.slice(at, at + size));
  return out;
}

const elapsed = (started: number) => Math.round(performance.now() - started);

/** Parsed chunk rows by hash, loaded on demand and verified against their hash. */
class ChunkCache {
  private rows = new Map<string, unknown[]>();
  loadedBytes = 0;
  loaded = 0;
  constructor(private ctx: ActionCtx, private siteSlug: string) {}
  set<S extends Section>(hash: string, rows: Array<SectionRow<S>>) { this.rows.set(hash, rows); }
  get<S extends Section>(_section: S, hash: string): Array<SectionRow<S>> {
    const rows = this.rows.get(hash);
    if (!rows) throw new Error("manifest-root: chunk not loaded");
    return rows as Array<SectionRow<S>>;
  }
  async ensure(section: Section, hashes: Iterable<string>) {
    const missing = [...new Set(hashes)].filter(hash => !this.rows.has(hash));
    await mapLimit(batches(missing, CHUNK_READ_LIMIT), 4, async batch => {
      const found = await this.ctx.runQuery(internal.manifestChunks.loadChunks, { siteSlug: this.siteSlug, hashes: batch });
      found.forEach((chunk, index) => {
        const hash = batch[index]!;
        if (!chunk || chunk.section !== section || sha256Hex24Sync(chunk.body) !== hash) throw new Error("manifest-root: base chunk missing or corrupt");
        this.rows.set(hash, parseChunkBody(section, chunk.body));
        this.loadedBytes += chunk.body.length;
        this.loaded++;
      });
    });
  }
  /** The row for `key` in the section described by `entries`, if present. */
  find<S extends Section>(section: S, entries: readonly ChunkEntry[], key: string): SectionRow<S> | undefined {
    const index = locate(entries, key);
    if (index < 0) return undefined;
    return this.get(section, entries[index]![1]).find(row => rowKey(section, row) === key);
  }
}

const hashesOf = (entries: readonly ChunkEntry[], ranges: Array<{ from: number; to: number }>) =>
  ranges.flatMap(range => entries.slice(range.from, range.to + 1).map(entry => entry[1]));

/** All directories a path change can touch: every ancestor, root `""` included. */
function ancestorDirs(path: string) {
  const segments = path.split("/").filter(Boolean);
  const dirs = [""];
  for (let length = 1; length < segments.length; length++) dirs.push(segments.slice(0, length).join("/"));
  return dirs;
}

export type DeltaResult = { sections: RootSections; touched: number; touchedBytes: number; splits: number; merges: number; changedDirs: number; cache: ChunkCache;
  added: Array<{ section: Section; chunk: { hash: string; body: string; count: number; bytes: number } }> };

/**
 * Apply a publish's changed keys to a base root. Reads the changed page and
 * PDF rows (the same queries as the v2 delta), the chunks of the runs they
 * touch, and the directory chunks of their ancestors.
 */
async function applyRootDelta(ctx: ActionCtx, siteSlug: string, base: RootSections, delta: ManifestDelta, phases: Phases): Promise<DeltaResult> {
  const rowsStarted = performance.now();
  const pdfKeys = (delta.assets ?? []).filter(key => key.startsWith("pdf:"));
  const [pageBatches, assetBatches] = await Promise.all([
    mapLimit(batches(delta.slugs, 16), 8, slugs => ctx.runQuery(internal.documents.internal_publisherManifestPages, { siteSlug, slugs })),
    mapLimit(batches(pdfKeys, 128), 4, keys => ctx.runQuery(internal.documents.internal_publisherManifestAssets, { siteSlug, keys })),
  ]);
  phases.rows = elapsed(rowsStarted);
  const upsertPages: PageRow[] = [], removePages: string[] = [];
  pageBatches.flat().forEach((page, index) => {
    if (page) { const { assetsVersion, ...entry } = page; upsertPages.push(toPageRow(entry, assetsVersion)); }
    else removePages.push(delta.slugs[index]!);
  });
  const upsertAssets: AssetRow[] = [], removeAssets: string[] = [];
  for (const asset of assetBatches.flat()) {
    if (!isGlobalManifestAsset(asset)) continue;
    if (asset.listed) upsertAssets.push(["pdf", asset.path, asset.contentHash, null]);
    else removeAssets.push(asset.path);
  }

  const cache = new ChunkCache(ctx, siteSlug);
  const locateStarted = performance.now();
  const pageRuns = touchedRuns("pages", base.pages.entries, [...upsertPages.map(row => row[0]), ...removePages]);
  const assetRuns = touchedRuns("assets", base.assets.entries, [...upsertAssets.map(row => row[1]), ...removeAssets]);
  phases.locate = elapsed(locateStarted);
  const readStarted = performance.now();
  await Promise.all([cache.ensure("pages", hashesOf(base.pages.entries, pageRuns)), cache.ensure("assets", hashesOf(base.assets.entries, assetRuns))]);
  phases.chunkRead = elapsed(readStarted);

  // Membership changes, against the base rows (the touched runs hold every changed key).
  const existed = <S extends Section>(section: S, entries: readonly ChunkEntry[], key: string) => cache.find(section, entries, key) !== undefined;
  const dirDelta = {
    addPages: upsertPages.map(row => row[0]).filter(slug => !existed("pages", base.pages.entries, slug)),
    removePages: removePages.filter(slug => existed("pages", base.pages.entries, slug)),
    addPdfs: upsertAssets.map(row => row[1]).filter(path => !existed("assets", base.assets.entries, path)),
    removePdfs: removeAssets.filter(path => existed("assets", base.assets.entries, path)),
  };

  const patchStarted = performance.now();
  const load = <S extends Section>(section: S) => (entry: ChunkEntry) => cache.get(section, entry[1]);
  const pages = applySectionDelta("pages", base.pages.entries, load("pages"), upsertPages, removePages);
  const assets = applySectionDelta("assets", base.assets.entries, load("assets"), upsertAssets, removeAssets);
  phases.patch = elapsed(patchStarted);

  const dirsStarted = performance.now();
  let dirs: SectionDeltaResult<DirRow> = { entries: base.dirs.entries, added: [], removed: [], ranges: [] };
  let changedDirs = 0;
  const membership = [...dirDelta.addPages, ...dirDelta.removePages, ...dirDelta.addPdfs, ...dirDelta.removePdfs];
  if (membership.length) {
    const dirKeys = [...new Set(membership.flatMap(ancestorDirs))];
    await cache.ensure("dirs", hashesOf(base.dirs.entries, touchedRuns("dirs", base.dirs.entries, dirKeys)));
    const changes = patchDirRows(dir => cache.find("dirs", base.dirs.entries, dir), dirDelta);
    changedDirs = changes.size;
    const upserts: DirRow[] = [], removals: string[] = [];
    for (const [dir, row] of changes) { if (row) upserts.push(row); else removals.push(dir); }
    // patchDirRows only touches the ancestors loaded above, so their runs are loaded.
    await cache.ensure("dirs", hashesOf(base.dirs.entries, touchedRuns("dirs", base.dirs.entries, [...changes.keys()])));
    dirs = applySectionDelta("dirs", base.dirs.entries, load("dirs"), upserts, removals);
  }
  phases.dirs = elapsed(dirsStarted);

  const results = { pages, assets, dirs } as Record<Section, SectionDeltaResult<SectionRow<Section>>>;
  let touched = 0, touchedBytes = 0, splits = 0, merges = 0;
  const added: DeltaResult["added"] = [];
  for (const section of MANIFEST_SECTIONS) {
    const result = results[section];
    const before = base[section].entries;
    for (const range of result.ranges) {
      touched += range.to - range.from + 1;
      for (let index = range.from; index <= range.to; index++) touchedBytes += before[index]![3];
    }
    for (const chunk of result.added) { added.push({ section, chunk }); cache.set(chunk.hash, chunk.rows); }
    const oldCount = result.ranges.reduce((total, range) => total + range.to - range.from + 1, 0);
    const newCount = result.entries.length - (before.length - oldCount);
    splits += Math.max(0, newCount - oldCount);
    merges += Math.max(0, oldCount - newCount);
  }
  return {
    sections: { pages: { depth: 1, entries: pages.entries }, assets: { depth: 1, entries: assets.entries }, dirs: { depth: 1, entries: dirs.entries } },
    touched, touchedBytes, splits, merges, changedDirs, cache, added,
  };
}

/** The W4 receipt for the run whose scope this revision answers, read from the new root. */
async function receiptFor(ctx: ActionCtx, siteSlug: string, revision: number, sections: RootSections, cache: ChunkCache) {
  const scope = await ctx.runQuery(internal.manifestCache.receiptScope, { siteSlug, revision }).catch(() => null);
  if (!scope) return undefined;
  const pdfPaths = scope.assets.filter(key => key.startsWith("pdf:")).map(key => key.slice(4));
  const needed = (entries: ChunkEntry[], keys: string[]) => keys.map(key => locate(entries, key)).filter(index => index >= 0).map(index => entries[index]![1]);
  await cache.ensure("pages", needed(sections.pages.entries, scope.documents));
  await cache.ensure("assets", needed(sections.assets.entries, pdfPaths));
  return rootReceipt(scope, slug => cache.find("pages", sections.pages.entries, slug), path => cache.find("assets", sections.assets.entries, path));
}

export const build = internalAction({
  args: rootBuildArgs,
  handler: async (ctx, args): Promise<null> => {
    const { siteSlug, delta, queuedAt, clientTraceId, generation, attempt = 0 } = args;
    const started = performance.now(), startedAt = Date.now();
    const phases: Phases = {}, counts: Counts = {};
    const event: ManifestTelemetry = { version: 1, format: 3, strategy: "delta", startedAt, queuedAt, attempt, clientTraceId, revision: -1, durationMs: 0, incremental: true, strategyReason: "delta",
      ...(delta ? { changedDocuments: delta.slugs.length, changedAssets: delta.assets?.length ?? 0 } : {}), outcome: "failed", failureStage: "revision", phases, counts };
    let handedOff = false;
    try {
      const state = await ctx.runQuery(internal.manifestChunks.buildState, { siteSlug });
      phases.revision = elapsed(started);
      if (!state) { event.outcome = "missing-site"; event.failureStage = "none"; return null; }
      event.revision = state.revision;
      event.failureStage = "assemble";
      let fallback: FallbackReason | undefined;
      let result: DeltaResult | undefined;
      const deltaStarted = performance.now();
      if (!delta || state.revision !== delta.baseRevision + 1 || delta.slugs.length > MANIFEST_ROOT_DELTA_LIMIT || (delta.assets?.length ?? 0) > MANIFEST_ROOT_DELTA_LIMIT) fallback = "full-required";
      else if (!state.root || state.root.revision !== delta.baseRevision) fallback = "base-unavailable";
      else {
        try { result = await applyRootDelta(ctx, siteSlug, parseRootSections(state.root.sections), delta, phases); } catch { fallback = "delta-failed"; }
      }
      if (!result || !state.root) {
        event.incremental = false;
        event.strategyReason = fallback ?? "delta-failed";
        await ctx.scheduler.runAfter(0, internal.manifestRootFullBuilder.build, { siteSlug, queuedAt, generation, attempt, clientTraceId,
          fallback: { reason: fallback ?? "delta-failed", deltaReadMs: elapsed(deltaStarted) } });
        handedOff = true;
        return null;
      }
      event.failureStage = "store";
      const stager = new ChunkStager(ctx, siteSlug);
      for (const { section, chunk } of result.added) await stager.add(section, chunk);
      await stager.flush();
      phases.chunkWrite = Math.round(stager.ms);
      const root = rootOf({ schemaVersion: WIKI_MANIFEST_SCHEMA_VERSION, siteSlug,
        sections: { pages: result.sections.pages.entries, assets: result.sections.assets.entries, dirs: result.sections.dirs.entries } });
      const json = sectionsJson(root.sections);
      const receipt = await receiptFor(ctx, siteSlug, state.revision, root.sections, result.cache).catch(() => undefined);
      const all = MANIFEST_SECTIONS.flatMap(section => root.sections[section].entries);
      Object.assign(counts, {
        touchedChunks: result.touched, touchedBytes: result.touchedBytes, writtenChunks: stager.inserted, reusedChunks: all.length - stager.inserted,
        splits: result.splits, merges: result.merges, rootBytes: json.length, changedDirs: result.changedDirs,
        pagesEntries: root.sections.pages.entries.length, assetsEntries: root.sections.assets.entries.length, dirsEntries: root.sections.dirs.entries.length,
        maxChunkRows: all.reduce((max, entry) => Math.max(max, entry[2]), 0),
      } satisfies Counts);
      event.failureStage = "install";
      const installStarted = performance.now();
      event.outcome = await ctx.runMutation(internal.manifestChunks.installRoot, {
        siteSlug, revision: state.revision, generation, baseRootHash: state.root.rootHash,
        rootHash: root.rootHash, rootVersion: MANIFEST_ROOT_VERSION, ruleId: CHUNK_RULE.id, schemaVersion: root.schemaVersion, sections: json, generatedAt: Date.now(),
        ...(receipt ? { receipt } : {}),
      });
      phases.rootWrite = elapsed(installStarted);
      event.failureStage = "none";
    } catch {
      event.outcome = "failed";
      await recordRootFailure(ctx, args);
    } finally {
      if (!handedOff) {
        event.durationMs = elapsed(started);
        await emitManifestTelemetry(ctx, siteSlug, event);
      }
    }
    return null;
  },
});

/**
 * Shadow mode (W1 §6.1 step 3): compare the installed v3 root with
 * `rootOf(chunkAll(v2 rows))` of the v2 snapshot of the same revision and
 * record match or mismatch (and the first differing section) as a build
 * event. Waits a little for the v2 build of that revision; a newer revision
 * makes the comparison moot ("skipped"). Callable by an operator.
 */
export const verifyShadow = internalAction({
  args: { siteSlug: v.string(), revision: v.optional(v.number()), attempt: v.optional(v.number()) },
  handler: async (ctx, { siteSlug, revision: wanted, attempt = 0 }): Promise<{ match: boolean | null; section: string | null }> => {
    const started = performance.now(), startedAt = Date.now();
    const phases: Phases = {};
    const event: ManifestTelemetry = { version: 1, format: 3, strategy: "verify", strategyReason: "shadow", startedAt, attempt: Math.min(attempt, 2), revision: wanted ?? -1, durationMs: 0, incremental: false,
      outcome: "skipped", failureStage: "none", phases };
    let waiting = false;
    try {
      const state = await ctx.runQuery(internal.manifestChunks.shadowState, { siteSlug });
      if (!state) { event.outcome = "missing-site"; return { match: null, section: null }; }
      const revision = wanted ?? state.revision;
      event.revision = revision;
      if (state.revision !== revision) return { match: null, section: null };
      const ready = state.snapshot && state.snapshot.revision === revision && state.snapshot.formatVersion === MANIFEST_SNAPSHOT_VERSION && state.root && state.root.revision === revision;
      if (!ready) {
        if (attempt < 5) {
          await ctx.scheduler.runAfter(2_000 * (attempt + 1), internal.manifestRootBuilder.verifyShadow, { siteSlug, revision, attempt: attempt + 1 });
          waiting = true;
        }
        return { match: null, section: null };
      }
      event.failureStage = "verify";
      const blob = await ctx.storage.get(state.snapshot!.storageId);
      if (!blob) return { match: null, section: null };
      const v2 = JSON.parse(await blob.text()) as WikiManifest;
      const expected = rootFromV2(v2);
      const installed = { rootHash: state.root!.rootHash, sections: parseRootSections(state.root!.sections) };
      const section = firstDifferentSection(installed, expected);
      phases.verify = elapsed(started);
      event.outcome = "verified";
      event.failureStage = "none";
      event.shadowMatch = section === null;
      if (section) event.shadowSection = section;
      event.counts = { pagesEntries: expected.sections.pages.entries.length, assetsEntries: expected.sections.assets.entries.length, dirsEntries: expected.sections.dirs.entries.length };
      return { match: section === null, section };
    } catch {
      event.outcome = "failed";
      return { match: null, section: null };
    } finally {
      event.durationMs = elapsed(started);
      // A wait for the v2 build is not an event; a verdict, a skip or a failure is.
      if (!waiting) await emitManifestTelemetry(ctx, siteSlug, event);
    }
  },
});
