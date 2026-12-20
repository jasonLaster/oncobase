// Format v3 (W1): content-addressed manifest chunks and roots. Runtime-neutral:
// shared by mutations, the default-runtime delta builder and the Node full
// builder, so it must not import Node built-ins.
import { v } from "convex/values";
import { isGlobalManifestAsset, isListedManifestAsset, type WikiManifest } from "@oncobase/wiki-content";
import {
  CHUNK_RULE, chunkAll, chunkRun, compareKeys, dirRowsFor, entryOf, isBoundary, MANIFEST_ROOT_VERSION, MANIFEST_SECTIONS, pageRowsFromManifest, rootOf, rowKey, sortRows, toAssetRow,
  type AssetRow, type ChunkEntry, type ManifestChunk, type ManifestRoot, type ManifestRootSection, type PageRow, type Section, type SectionRow,
} from "@oncobase/wiki-content/manifest-chunks";
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";
import type { ManifestDelta } from "./manifestRevision";

/** `sites.config.manifestFormat`: 2 (absent), "shadow" (build both, compare, serve v2) or 3. */
export type ManifestFormat = 2 | "shadow" | 3;
export function manifestFormat(site: Pick<Doc<"sites">, "config"> | null | undefined): ManifestFormat {
  return site?.config?.manifestFormat ?? 2;
}

/** Same lease length as the v2 build (`manifestRevision.ts`). */
export const ROOT_BUILD_LEASE_MS = 120_000;
/** A reader that fetched a root just before a publish can still fetch its chunks this long. */
export const CHUNK_GC_GRACE_MS = 24 * 3600_000;
/**
 * Convex limits a deployment to 4 MiB written per second, shared with every
 * publish. Chunk rows carry their body (mean ~40 KB, max 256 KB), and a patch
 * or delete rewrites the whole row, so manifest maintenance writes are kept
 * small and spaced: about 1 MiB per second at most (the first prod full build
 * staged 4 MiB batches back to back and its install hit the limit).
 */
export const CHUNK_WRITE_SPACING_MS = 1_000;
/** Chunk rows deleted (or re-marked) per sweeper transaction; chained CHUNK_WRITE_SPACING_MS apart. */
export const CHUNK_GC_BATCH = 16;
/** Chunk marks settled per transaction (each patch rewrites the row); batches are spaced CHUNK_WRITE_SPACING_MS apart. */
export const SETTLE_BATCH = 8;
/** Root rows kept per site, newest first. */
export const ROOTS_KEPT = 3;
/** The v3 delta has no 128-key limit; it is bounded by the scoped publish cap. */
export const MANIFEST_ROOT_DELTA_LIMIT = 1024;
/** Most chunk body bytes per `stageChunks` call. */
export const STAGE_BATCH_BYTES = 1024 * 1024;
/** Staging throughput cap (body bytes per second), well under the deployment's 4 MiB/s write limit. */
export const STAGE_BYTES_PER_SECOND = 1024 * 1024;
/** Most hashes per chunk read (`chunks`, `loadChunks`): 32 x 256 KB stays under the read limit. */
export const CHUNK_READ_LIMIT = 32;

// Same shape as `manifestDeltaValidator`; declared here so this module has no
// runtime import of manifestRevision.ts, which imports it.
const rootDeltaValidator = v.object({ baseRevision: v.number(), slugs: v.array(v.string()), assets: v.optional(v.array(v.string())) });
export const sectionValidator = v.union(v.literal("pages"), v.literal("assets"), v.literal("dirs"), v.literal("index"));
export const rootBuildArgs = { siteSlug: v.string(), queuedAt: v.optional(v.number()), generation: v.optional(v.number()), attempt: v.optional(v.number()),
  clientTraceId: v.optional(v.string()), delta: v.optional(rootDeltaValidator) };
export type RootBuildArgs = { siteSlug: string; queuedAt?: number; generation?: number; attempt?: number; clientTraceId?: string; delta?: ManifestDelta };
export type RootSections = Record<Section, ManifestRootSection>;

/** Generations survive lease release, so a delayed failure cannot erase a
 * successor. A build without a generation (operator, tests) may install
 * only while no queued job owns the lease. Mirrors `ownsBuild` (v2). */
export function ownsRootBuild(site: Pick<Doc<"sites">, "manifestRootBuildGeneration" | "manifestRootBuildQueuedAt">, generation?: number) {
  return generation === undefined
    ? site.manifestRootBuildGeneration === undefined || site.manifestRootBuildQueuedAt === undefined
    : generation === site.manifestRootBuildGeneration && site.manifestRootBuildQueuedAt !== undefined;
}

/** The installed root pointer when it describes the current revision in the current format. */
export function currentRootPointer(site: Doc<"sites">) {
  const pointer = site.manifestRoot;
  return pointer?.metadataRedacted && pointer.revision === (site.manifestRevision ?? 0) && pointer.rootVersion === MANIFEST_ROOT_VERSION ? pointer : null;
}

export function isCurrentRootRow(row: Doc<"manifestRoots"> | null): row is Doc<"manifestRoots"> {
  return Boolean(row && row.rootVersion === MANIFEST_ROOT_VERSION && row.ruleId === CHUNK_RULE.id);
}

export function parseRootSections(json: string): RootSections {
  return JSON.parse(json) as RootSections;
}

/** Every chunk hash a root references. */
export function rootHashes(sections: RootSections) {
  const hashes = new Set<string>();
  for (const section of Object.values(sections)) for (const entry of section.entries as ChunkEntry[]) hashes.add(entry[1]);
  return hashes;
}

/** Queue a v3 build. A delta runs in the default runtime and hands off to the
 * Node full builder when it cannot apply; no delta queues the full build.
 * Coalesces like the v2 queue: while a build holds the lease, a new request
 * is dropped, and that build's install sees the newer revision and re-queues. */
export async function queueManifestRootBuild(ctx: MutationCtx, siteId: Id<"sites">, delayMs = 1000, delta?: ManifestDelta, clientTraceId?: string, attempt = 0) {
  const site = await ctx.db.get(siteId);
  if (!site || site.status !== "active") return;
  if (site.manifestRootBuildQueuedAt && Date.now() - site.manifestRootBuildQueuedAt < ROOT_BUILD_LEASE_MS) return;
  const queuedAt = Date.now();
  const generation = (site.manifestRootBuildGeneration ?? 0) + 1;
  await ctx.db.patch(siteId, { manifestRootBuildQueuedAt: queuedAt, manifestRootBuildGeneration: generation });
  const args = { siteSlug: site.slug, queuedAt, generation, attempt, ...(clientTraceId ? { clientTraceId } : {}) };
  if (delta) await ctx.scheduler.runAfter(delayMs, internal.manifestRootBuilder.build, { ...args, delta });
  else await ctx.scheduler.runAfter(delayMs, internal.manifestRootFullBuilder.build, args);
}

/** Root row for a site's installed pointer (any revision), or null. */
export async function installedRoot(ctx: QueryCtx | MutationCtx, site: Doc<"sites">) {
  const pointer = site.manifestRoot;
  if (!pointer) return null;
  const row = await ctx.db.get(pointer.rootId);
  return row && row.siteId === site._id ? row : null;
}

// ---------------------------------------------------------------------------
// Builder helpers (both runtimes)

export type StagedChunk = { section: Section; hash: string; body: string; count: number; bytes: number };

/** Stages chunks in batches of at most STAGE_BATCH_BYTES of body. */
export class ChunkStager {
  private batch: StagedChunk[] = [];
  private bytes = 0;
  inserted = 0;
  existing = 0;
  ms = 0;
  private sent = 0;
  private startedAt = 0;
  constructor(private ctx: ActionCtx, private siteSlug: string, private bytesPerSecond = STAGE_BYTES_PER_SECOND) {}
  async add(section: Section, chunk: { hash: string; body: string; count: number; bytes: number }) {
    if (this.batch.length && this.bytes + chunk.body.length > STAGE_BATCH_BYTES) await this.flush();
    this.batch.push({ section, hash: chunk.hash, body: chunk.body, count: chunk.count, bytes: chunk.bytes });
    this.bytes += chunk.body.length;
  }
  async flush() {
    if (!this.batch.length) return;
    const started = performance.now();
    // Pace to bytesPerSecond: wait until the bytes already sent fit the budget.
    if (!this.startedAt) this.startedAt = Date.now();
    const due = this.startedAt + (this.sent / this.bytesPerSecond) * 1000 - Date.now();
    if (due > 0) await new Promise(resolve => setTimeout(resolve, due));
    const batch = this.batch;
    this.sent += this.bytes;
    this.batch = [];
    this.bytes = 0;
    const result = await this.ctx.runMutation(internal.manifestChunks.stageChunks, { siteSlug: this.siteSlug, chunks: batch });
    this.inserted += result.inserted;
    this.existing += result.existing;
    this.ms += performance.now() - started;
  }
}

export type ReceiptScope = { runId: string; documents: string[]; assets: string[] };
/** W4 receipt entries from v3 rows: the listed contentHash, "" when listed
 * without one, null when absent. Asset keys are `kind:path`; only PDFs are
 * listed, so other kinds are absent (as in the v2 receipt). */
export function rootReceipt(scope: ReceiptScope, page: (slug: string) => PageRow | undefined, asset: (path: string) => AssetRow | undefined) {
  return {
    runId: scope.runId,
    documents: scope.documents.map(slug => { const row = page(slug); return row ? row[4] ?? "" : null; }),
    assets: scope.assets.map(key => {
      if (!key.startsWith("pdf:")) return null;
      const row = asset(key.slice(4));
      return row ? row[2] ?? "" : null;
    }),
  };
}

export async function recordRootFailure(ctx: ActionCtx, { siteSlug, generation, attempt = 0, clientTraceId }: RootBuildArgs) {
  await ctx.runMutation(internal.manifestChunks.rootFailed, { siteSlug, generation, attempt, clientTraceId });
  console.warn("Manifest root build deferred");
}

export function sectionsJson(sections: Record<Section, ManifestRootSection>) {
  return JSON.stringify({ pages: sections.pages, assets: sections.assets, dirs: sections.dirs });
}

/** Rows arrived in an order other than `compareKeys`. */
export class KeyOrderError extends Error {
  constructor(section: Section) { super(`manifest-root: ${section} rows arrived out of key order`); }
}

/**
 * Chunk one section from a paged source. Streams when the source yields rows
 * in `compareKeys` order (Convex string indexes do: UTF-8 byte order); if it
 * ever does not (convex-test orders by UTF-16 code units), reads the source
 * again and sorts in memory. `onRow` sees each row once per attempt, after
 * `reset`.
 */
export async function chunkSection<S extends Section>(section: S, source: () => AsyncIterable<Array<SectionRow<S>>>,
  onChunk: (chunk: ManifestChunk<SectionRow<S>>) => Promise<void>, hooks: { reset: () => void; onRow: (row: SectionRow<S>) => void }) {
  hooks.reset();
  const streaming = new StreamingChunker(section, onChunk);
  try {
    for await (const rows of source()) {
      for (const row of rows) hooks.onRow(row);
      await streaming.push(rows);
    }
    return { entries: await streaming.finish(), sorted: false, maxChunkRows: streaming.maxChunkRows };
  } catch (error) {
    if (!(error instanceof KeyOrderError)) throw error;
  }
  hooks.reset();
  const all: Array<SectionRow<S>> = [];
  for await (const rows of source()) for (const row of rows) { hooks.onRow(row); all.push(row); }
  const sorted = new StreamingChunker(section, onChunk);
  await sorted.push(sortRows(section, all));
  return { entries: await sorted.finish(), sorted: true, maxChunkRows: sorted.maxChunkRows };
}

/**
 * Feeds rows that arrive in pages (ascending by `compareKeys`) to `chunkAll`
 * without holding the section: rows up to the last run start in the buffer
 * form complete runs and are chunked at once; the open run waits for more
 * rows. Chunk boundaries depend only on the keys, so the result equals one
 * `chunkAll` over every row.
 */
export class StreamingChunker<S extends Section> {
  private pending: Array<SectionRow<S>> = [];
  private previous: string | null = null;
  readonly entries: ChunkEntry[] = [];
  rows = 0;
  maxChunkRows = 0;
  constructor(private section: S, private onChunk: (chunk: ManifestChunk<SectionRow<S>>) => Promise<void>) {}
  async push(rows: Iterable<SectionRow<S>>) {
    for (const row of rows) {
      const key = rowKey(this.section, row);
      if (this.previous !== null && compareKeys(this.previous, key) >= 0) {
        throw compareKeys(this.previous, key) === 0 ? new Error(`manifest-root: duplicate ${this.section} key`) : new KeyOrderError(this.section);
      }
      this.previous = key;
      this.pending.push(row);
      this.rows++;
    }
    let cut = -1;
    for (let index = this.pending.length - 1; index > 0; index--) {
      if (isBoundary(this.section, rowKey(this.section, this.pending[index]!))) { cut = index; break; }
    }
    if (cut > 0) await this.emit(this.pending.splice(0, cut));
  }
  async finish() {
    await this.emit(this.pending.splice(0));
    return this.entries;
  }
  private async emit(rows: Array<SectionRow<S>>) {
    for (const chunk of chunkAll(this.section, rows)) {
      this.entries.push(entryOf(chunk));
      this.maxChunkRows = Math.max(this.maxChunkRows, chunk.count);
      await this.onChunk(chunk);
    }
  }
}

/** Section rows of a v2 public snapshot: what a v3 root of the same state holds. */
export function rowsFromV2(manifest: Pick<WikiManifest, "pages" | "assets" | "assetVersions">) {
  const pdfs = manifest.assets.filter(isGlobalManifestAsset);
  return {
    pages: pageRowsFromManifest(manifest),
    assets: sortRows("assets", pdfs.map(toAssetRow)),
    dirs: dirRowsFor(manifest.pages.map(page => page.slug), manifest.assets.filter(isListedManifestAsset).map(asset => asset.path)),
  };
}

/** `rootOf(chunkAll(v2 rows))`: the root a v3 build of the v2 snapshot's state must equal. */
export function rootFromV2(manifest: Pick<WikiManifest, "schemaVersion" | "siteSlug" | "pages" | "assets" | "assetVersions">) {
  const rows = rowsFromV2(manifest);
  return rootOf({
    schemaVersion: manifest.schemaVersion, siteSlug: manifest.siteSlug,
    sections: { pages: chunkRun("pages", rows.pages).map(entryOf), assets: chunkRun("assets", rows.assets).map(entryOf), dirs: chunkRun("dirs", rows.dirs).map(entryOf) },
  });
}

/** The first section whose entries differ ("meta" when only the root's own fields do), or null when equal. */
export function firstDifferentSection(a: ManifestRoot | { rootHash: string; sections: RootSections }, b: ManifestRoot) {
  if (a.rootHash === b.rootHash) return null;
  for (const section of MANIFEST_SECTIONS) {
    if (JSON.stringify(a.sections[section].entries) !== JSON.stringify(b.sections[section].entries)) return section;
  }
  return "meta" as const;
}
