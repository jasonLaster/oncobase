import {
  compareKeys,
  diffEntries,
  locate,
  MANIFEST_SECTIONS,
  parseChunkBody,
  rowKey,
  type ChunkEntry,
  type Section,
} from "@oncobase/wiki-content/manifest-chunks";
import {
  MANIFEST_CHUNK_BATCH,
  type FetchManifestChunksResult,
  type WikiManifestRoot,
  type WikiManifestRootValidation,
  type WikiManifestValidation,
  type WikiScope,
} from "@oncobase/wiki-content";
import { events } from "../livestore/schema";
import { manifestChunks$, overlayKeys$, siteState$ } from "../livestore/queries";
import type { SiteStateRow } from "../types";

/**
 * W1 reader sync from a manifest root (design §4.2–4.3). Loaded only when a
 * server answers `root-v1`, so the chunk library never joins the reader's
 * first-paint graph.
 *
 * The store holds, per section, the chunk entries its base rows came from
 * (`manifestChunk`). A sync diffs them against the root's entries; each
 * differing stretch is a key range whose base rows are replaced by the rows
 * of the root's chunks for that range. Overlay rows (the session overlay) are
 * never touched by a base range, so they survive base replacement.
 *
 * Invariant: for every held entry with a real hash, the store's base rows in
 * `[start, next held start)` are exactly that chunk's rows. A range a sync
 * left part-applied (an earlier batch of a cold start) is held under the
 * poisoned hash "", which matches nothing, so the next sync rewrites it.
 */

export const POISONED_HASH = "";

export type Entries = Record<Section, ChunkEntry[]>;

/** One key range to replace: `[lo, hi)` (null = open) with `entry`'s rows, or a pure deletion when `entry` is null. */
export type ChunkPiece = { section: Section; lo: string | null; hi: string | null; entry: ChunkEntry | null };

type Gap = { section: Section; from: string | null; to: string | null; pieces: ChunkPiece[] };

export type ChunkPlan = {
  /** No held entries: every section is replaced from its start (a cold start). */
  cold: boolean;
  held: Entries;
  next: Entries;
  gaps: Gap[];
};

const emptyEntries = (): Entries => ({ pages: [], assets: [], dirs: [] });

const inRange = (key: string, lo: string | null, hi: string | null) =>
  (lo === null || compareKeys(key, lo) >= 0) && (hi === null || compareKeys(key, hi) < 0);

function assertAscending(section: Section, entries: readonly ChunkEntry[]) {
  for (let i = 1; i < entries.length; i++) {
    if (compareKeys(entries[i - 1]![0], entries[i]![0]) >= 0) throw new Error(`manifest root: ${section} entries are not ascending`);
  }
}

/**
 * What to fetch and replace to go from `held` to `next`. `poisonKeys` marks
 * the held chunks that hold those keys as unknown, so they are fetched again
 * (a key leaving the session overlay may have hidden a base row).
 */
export function planChunkSync(held: Entries, next: Entries, poisonKeys: Partial<Record<Section, string[]>> = {}): ChunkPlan {
  const cold = MANIFEST_SECTIONS.every(section => held[section].length === 0);
  const poisoned = emptyEntries();
  const gaps: Gap[] = [];
  for (const section of MANIFEST_SECTIONS) {
    assertAscending(section, next[section]);
    const entries = held[section].map(entry => [...entry] as ChunkEntry);
    for (const key of poisonKeys[section] ?? []) {
      const index = locate(entries, key);
      if (index >= 0) entries[index]![1] = POISONED_HASH;
    }
    poisoned[section] = entries;
    // Cold: replace the whole section, even with nothing, so rows a legacy
    // manifest left behind (it holds no entries) never survive.
    const diff = cold ? [{ from: null, to: null, fetch: next[section] }] : diffEntries(entries, next[section]);
    for (const { from, to, fetch } of diff) {
      const pieces: ChunkPiece[] = fetch.length === 0
        ? [{ section, lo: from, hi: to, entry: null }]
        : fetch.map((entry, i) => ({ section, entry, lo: i === 0 ? from : entry[0], hi: i === fetch.length - 1 ? to : fetch[i + 1]![0] }));
      gaps.push({ section, from, to, pieces });
    }
  }
  return { cold, held: poisoned, next, gaps };
}

function ancestorsOf(slug: string) {
  const segments = slug.split("/").filter(Boolean);
  return ["", ...segments.slice(0, -1).map((_, i) => segments.slice(0, i + 1).join("/"))];
}

/**
 * Fetch order (§4.3): the directory chunks (the root's and the current page's
 * ancestors' first), the page chunk holding the current slug, deletions, then
 * the rest in key order. Then cut into batches of at most `batchSize` fetched
 * chunks; deletions cost nothing to fetch and ride along.
 */
export function batchPieces(plan: ChunkPlan, currentSlug: string, batchSize = MANIFEST_CHUNK_BATCH): ChunkPiece[][] {
  const pieces = plan.gaps.flatMap(gap => gap.pieces);
  const ancestors = ancestorsOf(currentSlug);
  const rank = (piece: ChunkPiece) => {
    if (piece.section === "dirs") return ancestors.some(dir => inRange(dir, piece.lo, piece.hi)) ? 0 : 1;
    if (piece.section === "pages" && piece.entry && inRange(currentSlug, piece.lo, piece.hi)) return 2;
    if (!piece.entry) return 3;
    return piece.section === "pages" ? 4 : 5;
  };
  // Array.prototype.sort is stable: key order within a rank is kept.
  const ordered = pieces.map((piece, index) => ({ piece, index, rank: rank(piece) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(item => item.piece);
  const batches: ChunkPiece[][] = [];
  let current: ChunkPiece[] = [];
  let fetched = 0;
  for (const piece of ordered) {
    if (piece.entry && fetched === batchSize) {
      batches.push(current);
      current = [];
      fetched = 0;
    }
    current.push(piece);
    if (piece.entry) fetched++;
  }
  if (current.length || batches.length === 0) batches.push(current);
  return batches;
}

/** The entries the store holds once `applied` pieces (of this plan) are in. */
export function heldAfter(plan: ChunkPlan, applied: ReadonlySet<ChunkPiece>): Entries {
  const result = emptyEntries();
  for (const section of MANIFEST_SECTIONS) {
    const gaps = plan.gaps.filter(gap => gap.section === section);
    const inGap = (start: string) => gaps.some(gap => inRange(start, gap.from, gap.to));
    const kept: ChunkEntry[] = plan.cold ? [] : plan.held[section].filter(entry => !inGap(entry[0]));
    for (const gap of gaps) {
      const done = gap.pieces.filter(piece => applied.has(piece));
      if (done.length === 0) {
        // Cold: whatever rows the section has (a legacy manifest's) are not
        // this root's, so the whole section stays to be rewritten.
        if (plan.cold) kept.push(["", POISONED_HASH, 0, 0]);
        else kept.push(...plan.held[section].filter(entry => inRange(entry[0], gap.from, gap.to)));
        continue;
      }
      for (const piece of gap.pieces) {
        if (applied.has(piece)) {
          if (piece.entry) kept.push(piece.entry);
        } else {
          // Its old rows are still there, but no longer one held chunk's.
          kept.push([piece.lo ?? "", POISONED_HASH, 0, 0]);
        }
      }
    }
    result[section] = kept.sort((a, b) => compareKeys(a[0], b[0]));
  }
  return result;
}

export function entriesJson(entries: Entries) {
  return JSON.stringify(MANIFEST_SECTIONS.flatMap(section => entries[section].map(([start, hash, count, bytes]) => [section, start, hash, count, bytes])));
}

/** The store's held entries (`manifestChunk`), by section. */
export function readHeldEntries(store: { query: (query: never) => unknown }): Entries {
  const rows = store.query(manifestChunks$ as never) as ReadonlyArray<{ section: Section; start: string; hash: string; count: number; bytes: number }>;
  const entries = emptyEntries();
  for (const row of rows) entries[row.section].push([row.start, row.hash, row.count, row.bytes]);
  return entries;
}

export type RootSyncStats = {
  cold: boolean;
  batches: number;
  /** Chunks fetched (verified), chunk requests, chunk bytes. */
  chunks: number;
  requests: number;
  chunkBytes: number;
  /** Time in store commits. */
  applyMs: number;
};

export type RootSyncResult =
  | { status: "applied"; stats: RootSyncStats }
  | { status: "cancelled"; stats: RootSyncStats }
  | { status: "failed"; reason: "missing" | "mismatch"; stats: RootSyncStats };

export type RootSyncOptions = {
  store: { query: (query: never) => unknown; commit: (...events: never[]) => void };
  root: WikiManifestRoot;
  scope: WikiScope;
  currentSlug: string;
  fetchChunks: (hashes: string[]) => Promise<FetchManifestChunksResult>;
  receivedAt: () => number;
  elapsed: () => number;
  /** Resolves false when the sync must stop before its next commit (superseded, or the document is leaving). */
  mayCommit: () => Promise<boolean>;
  /** Called after each committed batch: `final` once the store names the manifest. */
  onBatch?: (batch: { final: boolean; index: number }) => void;
  /** Chunks per committed batch (tests use small ones). */
  batchSize?: number;
};

/** Validate fetched rows against the entry they were fetched for. Throws on a malformed chunk. */
function checkedRows(section: Section, entry: ChunkEntry, body: string) {
  const rows = parseChunkBody(section, body);
  if (rows.length !== entry[2] || rows.length === 0 || rowKey(section, rows[0]!) !== entry[0]) throw new Error("manifest chunk does not match its entry");
}

/**
 * Apply `root` to the store: fetch the chunks it lacks, verify them, commit
 * one `v2.ManifestChunksApplied` per batch. A missing or mismatched chunk
 * stops the sync (what was committed stays consistent and provisional);
 * the caller restarts from the root once, then falls back to the legacy
 * manifest.
 */
export async function syncManifestRoot(options: RootSyncOptions): Promise<RootSyncResult> {
  const { store, root, scope, currentSlug, fetchChunks, receivedAt, elapsed, mayCommit, onBatch, batchSize = MANIFEST_CHUNK_BATCH } = options;
  const state = store.query(siteState$ as never) as SiteStateRow & { overlayHash?: string } | null;
  const held = readHeldEntries(store);
  const next: Entries = { pages: root.sections.pages.entries, assets: root.sections.assets.entries, dirs: root.sections.dirs.entries };

  // A key that leaves the overlay may have hidden a base row (overlay rows
  // win a key collision): fetch the base chunk that holds it again.
  const overlay = root.overlay;
  const poisonKeys: Partial<Record<Section, string[]>> = {};
  let overlayRows: { pagesJson: string; assetsJson: string } | null = null;
  if (overlay && !overlay.unchanged) {
    overlayRows = { pagesJson: JSON.stringify(overlay.pages), assetsJson: JSON.stringify(overlay.assets) };
  } else if (!overlay && state?.overlayHash) {
    overlayRows = { pagesJson: "[]", assetsJson: "[]" };
  }
  if (overlayRows) {
    const nextKeys = new Set([...(overlay && !overlay.unchanged ? overlay.pages.map(row => `pages\u0000${row[0]}`) : []),
      ...(overlay && !overlay.unchanged ? overlay.assets.map(row => `assets\u0000${row[1]}`) : [])]);
    for (const { section, key } of store.query(overlayKeys$ as never) as ReadonlyArray<{ section: "pages" | "assets"; key: string }>) {
      if (!nextKeys.has(`${section}\u0000${key}`)) (poisonKeys[section] ??= []).push(key);
    }
  }
  const overlayHash = overlay?.hash ?? "";

  const plan = planChunkSync(held, next, poisonKeys);
  const batches = batchPieces(plan, currentSlug, batchSize);
  const manifestSize = MANIFEST_SECTIONS.reduce((sum, section) => sum + next[section].reduce((total, entry) => total + entry[3], 0), 0)
    + (overlayRows ? overlayRows.pagesJson.length + overlayRows.assetsJson.length : 0);
  const stats: RootSyncStats = { cold: plan.cold, batches: 0, chunks: 0, requests: 0, chunkBytes: 0, applyMs: 0 };
  const applied = new Set<ChunkPiece>();

  for (const [index, batch] of batches.entries()) {
    const wanted = batch.flatMap(piece => piece.entry ? [piece.entry[1]] : []);
    const bodies = new Map<string, string>();
    if (wanted.length) {
      const fetched = await fetchChunks(wanted);
      stats.requests += fetched.requests;
      stats.chunkBytes += fetched.bytes;
      for (const chunk of fetched.chunks) {
        if (chunk.status !== "ok") return { status: "failed", reason: chunk.status, stats };
        bodies.set(chunk.hash, chunk.body);
      }
      stats.chunks += fetched.chunks.length;
    }
    const ranges = [];
    for (const piece of batch) {
      const body = piece.entry ? bodies.get(piece.entry[1]) : "[]";
      if (body === undefined) return { status: "failed", reason: "missing", stats };
      if (piece.entry) {
        try { checkedRows(piece.section, piece.entry, body); } catch { return { status: "failed", reason: "mismatch", stats }; }
      }
      ranges.push({ section: piece.section, from: piece.lo, to: piece.hi, rowsJson: body });
    }
    if (!await mayCommit()) return { status: "cancelled", stats };
    for (const piece of batch) applied.add(piece);
    const final = index === batches.length - 1;
    const start = elapsed();
    store.commit(events.manifestChunksApplied({
      siteSlug: root.siteSlug,
      scope,
      manifestHash: final ? root.manifestHash : "",
      generatedAt: root.generatedAt,
      receivedAt: receivedAt(),
      manifestSize,
      overlayHash,
      entriesJson: entriesJson(final ? next : heldAfter(plan, applied)),
      ranges,
      // The overlay lands with the first batch; later ones leave it be.
      overlay: index === 0 ? overlayRows : null,
    }) as never);
    stats.applyMs += elapsed() - start;
    stats.batches++;
    onBatch?.({ final, index });
  }
  return { status: "applied", stats };
}

/** Client sync telemetry (§7.2): counts, bytes and durations only. */
export type RootSyncReport = {
  cold: boolean; rootBytes: number; chunks: number; requests: number; chunkBytes: number; applyMs: number; batches: number;
  durationMs: number; failures: number; fallback: "missing" | "mismatch" | null;
};

export type RootApplyOutcome =
  | { outcome: "applied"; root: WikiManifestRoot }
  | { outcome: "cancelled" }
  | { outcome: "unchanged" }
  /** The server answered the restart with a legacy manifest (a rollback, or a publish holds the lease). */
  | { outcome: "legacy"; validation: WikiManifestValidation }
  /** Failed twice: the caller switches to the legacy manifest until reload. */
  | { outcome: "fallback" };

/**
 * Apply a root, restarting from a fresh root once when a chunk is missing or
 * mismatched (a publish may have moved it). A second failure, or a root this
 * client cannot apply, is `fallback`. Network and auth errors throw to the
 * caller, which keeps the held manifest and retries later.
 */
export async function applyRootWithRestart(options: Omit<RootSyncOptions, "root"> & {
  first: WikiManifestRoot;
  firstBytes: number;
  cold: boolean;
  cancelled: () => boolean;
  signal: AbortSignal;
  /** A fresh `root=1` check against what the store now holds. */
  revalidate: () => Promise<WikiManifestRootValidation>;
  report: (report: RootSyncReport) => void;
}): Promise<RootApplyOutcome> {
  const { first, firstBytes, cold, cancelled, signal, revalidate, report, elapsed, ...sync } = options;
  const started = elapsed();
  const totals = { rootBytes: firstBytes, chunks: 0, requests: 0, chunkBytes: 0, applyMs: 0, batches: 0 };
  const finish = (failures: number, fallback: "missing" | "mismatch" | null) =>
    report({ cold, ...totals, durationMs: elapsed() - started, failures, fallback });
  let root = first;
  let failures = 0;
  let reason: "missing" | "mismatch" = "mismatch";
  while (failures < 2) {
    let result: RootSyncResult;
    try {
      result = await syncManifestRoot({ ...sync, elapsed, root });
    } catch (error) {
      if (signal.aborted || cancelled()) return { outcome: "cancelled" };
      // Entries out of order: restarting would get the same root.
      if (!(error instanceof Error && error.message.startsWith("manifest root"))) throw error;
      failures = 2;
      break;
    }
    for (const key of ["chunks", "requests", "chunkBytes", "applyMs", "batches"] as const) totals[key] += result.stats[key];
    if (result.status === "cancelled") return { outcome: "cancelled" };
    if (result.status === "applied") {
      finish(failures, null);
      return { outcome: "applied", root };
    }
    failures++;
    reason = result.reason;
    if (failures >= 2) break;
    const restart = await revalidate();
    if (cancelled()) return { outcome: "cancelled" };
    if (restart.status === "unchanged") return { outcome: "unchanged" };
    if (restart.status === "modified") return { outcome: "legacy", validation: restart };
    root = restart.root;
    totals.rootBytes += restart.bytes;
  }
  finish(failures, reason);
  return { outcome: "fallback" };
}
