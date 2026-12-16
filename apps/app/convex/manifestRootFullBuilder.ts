"use node";
// Format v3 full build (W1 design §3.3). First build of a site, unjournaled
// invalidations, repair and backfill. Streams page rows in key order and
// chunks them as they arrive; memory holds one open run of page rows, the
// slug and PDF path lists (for the directory rows), and the root. No base
// snapshot is read. Convex string index order is UTF-8 byte order (= the
// chunk library's compareKeys), verified against the local backend; the
// chunker still checks the order and fails the build if it ever differs.
import { v } from "convex/values";
import { WIKI_MANIFEST_SCHEMA_VERSION } from "@oncobase/wiki-content";
import { CHUNK_RULE, chunkRun, dirRowsFor, entryOf, MANIFEST_ROOT_VERSION, MANIFEST_SECTIONS, rootOf, type AssetRow, type PageRow } from "@oncobase/wiki-content/manifest-chunks";
import type { ManifestTelemetry } from "../shared/manifest-telemetry";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { emitManifestTelemetry } from "./lib/manifestInstall";
import { chunkSection, ChunkStager, recordRootFailure, rootBuildArgs, rootReceipt, sectionsJson } from "./lib/manifestRoot";

const PAGE_BATCH = 500;
const ASSET_BATCH = 500;
const elapsed = (started: number) => Math.round(performance.now() - started);

export const build = internalAction({
  args: { ...rootBuildArgs, fallback: v.optional(v.object({
    reason: v.union(v.literal("full-required"), v.literal("base-unavailable"), v.literal("delta-failed")),
    deltaReadMs: v.optional(v.number()),
  })) },
  handler: async (ctx, { fallback, ...args }): Promise<null> => {
    const { siteSlug, delta, queuedAt, clientTraceId, generation, attempt = 0 } = args;
    const started = performance.now(), startedAt = Date.now();
    const phases: ManifestTelemetry["phases"] = fallback?.deltaReadMs !== undefined ? { deltaRead: fallback.deltaReadMs } : {};
    const counts: NonNullable<ManifestTelemetry["counts"]> = {};
    const event: ManifestTelemetry = { version: 1, format: 3, strategy: "full", startedAt, queuedAt, attempt, clientTraceId, revision: -1, durationMs: 0, incremental: false,
      strategyReason: fallback?.reason ?? (delta ? "full-required" : "operator"), ...(delta ? { changedDocuments: delta.slugs.length, changedAssets: delta.assets?.length ?? 0 } : {}),
      outcome: "failed", failureStage: "revision", phases, counts };
    try {
      const state = await ctx.runQuery(internal.manifestChunks.buildState, { siteSlug });
      phases.revision = elapsed(started);
      if (!state) { event.outcome = "missing-site"; event.failureStage = "none"; return null; }
      event.revision = state.revision;
      event.failureStage = "assemble";
      // The run whose receipt this revision answers; its rows are kept as they stream by.
      const scope = await ctx.runQuery(internal.manifestCache.receiptScope, { siteSlug, revision: state.revision }).catch(() => null);
      const wantedPages = new Set(scope?.documents ?? []);
      const wantedPdfs = new Set((scope?.assets ?? []).filter(key => key.startsWith("pdf:")).map(key => key.slice(4)));
      const foundPages = new Map<string, PageRow>(), foundPdfs = new Map<string, AssetRow>();

      const stager = new ChunkStager(ctx, siteSlug);
      let slugs: string[] = [], pdfPaths: string[] = [];
      const rowsStarted = performance.now();
      async function* pageRows() {
        for (let cursor: string | null = null; ;) {
          const result: { rows: PageRow[]; isDone: boolean; continueCursor: string | null } =
            await ctx.runQuery(internal.manifestChunks.fullBuildPages, { siteSlug, cursor, numItems: PAGE_BATCH });
          yield result.rows;
          if (result.isDone) return;
          if (!result.continueCursor || result.continueCursor === cursor) throw new Error("Invalid page cursor");
          cursor = result.continueCursor;
        }
      }
      async function* assetRows() {
        for (let cursor: string | null = null; ;) {
          const result: { page: Array<{ path: string; sensitive: boolean; contentHash: string | null }>; isDone: boolean; continueCursor: string | null } =
            await ctx.runQuery(internal.documents.internal_listPdfAssetVisibilityPage, { siteSlug, cursor, numItems: ASSET_BATCH });
          // Public scope: the query already skips restricted and incomplete rows.
          yield result.page.filter(asset => !asset.sensitive).map((asset): AssetRow => ["pdf", asset.path, asset.contentHash ?? null, null]);
          if (result.isDone) return;
          if (!result.continueCursor || result.continueCursor === cursor) throw new Error("Invalid asset cursor");
          cursor = result.continueCursor;
        }
      }
      const pages = await chunkSection("pages", pageRows, chunk => stager.add("pages", chunk), {
        reset: () => { slugs = []; foundPages.clear(); },
        onRow: row => { slugs.push(row[0]); if (wantedPages.has(row[0])) foundPages.set(row[0], row); },
      });
      const assets = await chunkSection("assets", assetRows, chunk => stager.add("assets", chunk), {
        reset: () => { pdfPaths = []; foundPdfs.clear(); },
        onRow: row => { pdfPaths.push(row[1]); if (wantedPdfs.has(row[1])) foundPdfs.set(row[1], row); },
      });
      const pageEntries = pages.entries, assetEntries = assets.entries;
      if (pages.sorted || assets.sorted) counts.sortedInMemory = 1;
      phases.rows = elapsed(rowsStarted);

      const dirsStarted = performance.now();
      const dirChunks = chunkRun("dirs", dirRowsFor(slugs, pdfPaths));
      for (const chunk of dirChunks) await stager.add("dirs", chunk);
      phases.dirs = elapsed(dirsStarted);
      event.failureStage = "store";
      await stager.flush();
      phases.chunkWrite = Math.round(stager.ms);

      const root = rootOf({ schemaVersion: WIKI_MANIFEST_SCHEMA_VERSION, siteSlug, sections: { pages: pageEntries, assets: assetEntries, dirs: dirChunks.map(entryOf) } });
      const json = sectionsJson(root.sections);
      const all = MANIFEST_SECTIONS.flatMap(section => root.sections[section].entries);
      Object.assign(counts, {
        writtenChunks: stager.inserted, reusedChunks: stager.existing, rootBytes: json.length,
        pagesEntries: root.sections.pages.entries.length, assetsEntries: root.sections.assets.entries.length, dirsEntries: root.sections.dirs.entries.length,
        maxChunkRows: all.reduce((max, entry) => Math.max(max, entry[2]), 0),
      } satisfies typeof counts);
      const receipt = scope ? rootReceipt(scope, slug => foundPages.get(slug), path => foundPdfs.get(path)) : undefined;
      event.failureStage = "install";
      const installStarted = performance.now();
      event.outcome = await ctx.runMutation(internal.manifestChunks.installRoot, {
        siteSlug, revision: state.revision, generation,
        rootHash: root.rootHash, rootVersion: MANIFEST_ROOT_VERSION, ruleId: CHUNK_RULE.id, schemaVersion: root.schemaVersion, sections: json, generatedAt: Date.now(),
        ...(receipt ? { receipt } : {}),
      });
      phases.rootWrite = elapsed(installStarted);
      event.failureStage = "none";
    } catch {
      event.outcome = "failed";
      await recordRootFailure(ctx, args);
    } finally {
      event.durationMs = elapsed(started);
      await emitManifestTelemetry(ctx, siteSlug, event);
    }
    return null;
  },
});
