/**
 * Content-addressed chunked manifest (W1, format v3).
 *
 * The manifest becomes a small root plus immutable chunks. A chunk holds a
 * contiguous key range of one section's rows. Chunk boundaries are a pure
 * function of the key set (a key starts a chunk when its hash hits a
 * modulus), so one insert or delete rewrites one run of chunks, and the full
 * builder and the delta builder always produce byte-identical chunks.
 *
 * Pure library: no Node built-ins, no Convex imports. It runs in the Convex V8
 * runtime, the Node builder, the Vercel server, the browser and tests.
 *
 * Hashing: chunk and root hashes are `sha256(utf8(text))` as hex, first 24
 * characters (the same truncation as the v2 manifest hash). Builders use the
 * synchronous `@noble/hashes` digest (`sha256Hex24Sync`), so `chunkRun`, `chunkAll`
 * and `rootOf` stay synchronous and can run inside a Convex mutation. Readers
 * verify fetched chunks with `verifyChunkBody`, which prefers WebCrypto and
 * falls back to the same portable digest where `crypto.subtle` is missing
 * (insecure browser contexts).
 */
import { sha256 } from "@noble/hashes/sha2.js";
import type { CompactFileNode, WikiManifest, WikiManifestAsset, WikiManifestPage } from "./index.ts";
import { isGlobalManifestAsset } from "./index.ts";
import { buildCompactTreeFromManifest } from "./manifest-tree.ts";

/** Root + chunk wire and storage format. */
export const MANIFEST_ROOT_VERSION = 1 as const;

/**
 * The chunking rule. `pages`/`assets`/`dirs` are the boundary moduli `M`; a
 * chunk is force-split inside a run at `maxRowsFactor * M` rows or when the
 * next row would take its body past `maxBytes` (UTF-8). Changing any value is
 * a new rule id: every chunk hash changes.
 */
export const CHUNK_RULE = {
  id: 1,
  pages: 128,
  assets: 256,
  dirs: 64,
  maxRowsFactor: 4,
  maxBytes: 256 * 1024,
} as const;

/**
 * Depth 1 only (decision D1). Depth 2 (the root lists index chunks of
 * `ChunkEntry` rows) is reserved in the format; until it is implemented a
 * section with more entries than this fails loudly.
 */
export const MAX_ROOT_ENTRIES_PER_SECTION = 2048;

export type Section = "pages" | "assets" | "dirs";
export const MANIFEST_SECTIONS: readonly Section[] = ["pages", "assets", "dirs"];

/**
 * The compact-v1 page row (`compactWikiManifest`), plus an optional trailing
 * `assetsVersion`: the value v2 carries in `WikiManifest.assetVersions` for
 * this slug. It is omitted (length 7) when the page has none, so rows of
 * image-free pages stay byte-identical to compact-v1, and an image change
 * rewrites exactly that page's chunk.
 */
export type PageRow =
  | [slug: string, title: string, tags: string[], description: string | null, contentHash: string | null, sensitive: boolean, size: number]
  | [slug: string, title: string, tags: string[], description: string | null, contentHash: string | null, sensitive: boolean, size: number, assetsVersion: string];
/** = compact-v1 asset row. The assets section lists global manifest assets only (PDFs). */
export type AssetRow = [kind: "pdf", path: string, contentHash: string | null, size: number | null];
/** One directory (root = `""`): names of its sub-directories, page files and PDF files (with extension), each sorted by `compareKeys`. */
export type DirRow = [dir: string, subdirs: string[], files: string[], pdfs: string[]];

export type SectionRow<S extends Section> = S extends "pages" ? PageRow : S extends "assets" ? AssetRow : DirRow;
export type AnyRow = PageRow | AssetRow | DirRow;

/** `[start key, chunk hash, row count, body bytes (UTF-8)]`. */
export type ChunkEntry = [start: string, hash: string, count: number, bytes: number];

export type ManifestChunk<R> = {
  start: string;
  rows: R[];
  /** `JSON.stringify(rows)`; `hash = sha256Hex24(body)`. */
  body: string;
  hash: string;
  count: number;
  bytes: number;
};

/** `depth: 2` is reserved (index chunks); only depth 1 is built today. */
export type ManifestRootSection = { depth: 1 | 2; entries: ChunkEntry[] };

export type ManifestRoot = {
  rootVersion: typeof MANIFEST_ROOT_VERSION;
  ruleId: typeof CHUNK_RULE.id;
  schemaVersion: number;
  siteSlug: string;
  scope: "public";
  sections: Record<Section, ManifestRootSection>;
  /** sha256 over the canonical form of every field above, 24 hex. */
  rootHash: string;
};

// ---------------------------------------------------------------------------
// Hashing

function toHex(bytes: Uint8Array, length = bytes.length) {
  let hex = "";
  for (let i = 0; i < length; i++) hex += bytes[i]!.toString(16).padStart(2, "0");
  return hex;
}

const encoder = new TextEncoder();

/** `sha256(utf8(text))`, hex, first 24 characters. Synchronous, portable. */
export function sha256Hex24Sync(text: string) {
  return toHex(sha256(encoder.encode(text)), 12);
}

/** Same value as `sha256Hex24Sync`, using WebCrypto when available. */
export async function sha256Hex24(text: string) {
  const bytes = encoder.encode(text);
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      return toHex(new Uint8Array(await subtle.digest("SHA-256", bytes)), 12);
    }
  } catch { /* fall back to the portable digest */ }
  return toHex(sha256(bytes), 12);
}

/** Decision D9: a reader checks every fetched chunk body against its hash. */
export async function verifyChunkBody(hash: string, body: string) {
  return (await sha256Hex24(body)) === hash;
}

// ---------------------------------------------------------------------------
// Keys and the boundary rule

/** UTF-8 byte order (= code point order, = SQLite BINARY on the client). */
export function compareKeys(a: string, b: string): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x === y) continue;
    // UTF-16 puts surrogates (astral code points) below U+E000..U+FFFF;
    // code point order puts them above. Only that pair needs correcting.
    if (x >= 0xd800 && y >= 0xd800) {
      x = x >= 0xe000 ? x - 0x800 : x + 0x2000;
      y = y >= 0xe000 ? y - 0x800 : y + 0x2000;
    }
    return x - y;
  }
  return a.length - b.length;
}

/** FNV-1a 32 over the UTF-8 bytes of `key`, without allocating. */
function fnv1a32Utf8(key: string) {
  let hash = 0x811c9dc5;
  const step = (byte: number) => { hash = Math.imul(hash ^ byte, 0x01000193); };
  for (let i = 0; i < key.length; i++) {
    let code = key.charCodeAt(i);
    if (code >= 0xd800 && code < 0xdc00 && i + 1 < key.length) {
      const low = key.charCodeAt(i + 1);
      if (low >= 0xdc00 && low < 0xe000) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (code >= 0xd800 && code < 0xe000) code = 0xfffd; // lone surrogate, as TextEncoder
    if (code < 0x80) step(code);
    else if (code < 0x800) { step(0xc0 | (code >> 6)); step(0x80 | (code & 63)); }
    else if (code < 0x10000) { step(0xe0 | (code >> 12)); step(0x80 | ((code >> 6) & 63)); step(0x80 | (code & 63)); }
    else { step(0xf0 | (code >> 18)); step(0x80 | ((code >> 12) & 63)); step(0x80 | ((code >> 6) & 63)); step(0x80 | (code & 63)); }
  }
  return hash >>> 0;
}

/** MurmurHash3 32-bit finalizer. */
function fmix32(value: number) {
  let h = value;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Whether `key` starts a run in `section`. The first key of a section always starts one too. */
export function isBoundary(section: Section, key: string): boolean {
  return fmix32(fnv1a32Utf8(key)) % CHUNK_RULE[section] === 0;
}

/** The key of a row: slug for pages, path for assets, directory for dirs. */
export function rowKey(section: Section, row: AnyRow): string {
  return (section === "assets" ? row[1] : row[0]) as string;
}

/** Rows sorted by key in `compareKeys` order (a copy). */
export function sortRows<R extends AnyRow>(section: Section, rows: Iterable<R>): R[] {
  return [...rows].sort((a, b) => compareKeys(rowKey(section, a), rowKey(section, b)));
}

function utf8Length(text: string) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xdc00 && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

// ---------------------------------------------------------------------------
// Chunking

function finishChunk<R>(start: string, rows: R[], jsons: string[], bytes: number): ManifestChunk<R> {
  const body = `[${jsons.join(",")}]`;
  return { start, rows, body, hash: sha256Hex24Sync(body), count: rows.length, bytes };
}

/**
 * Streaming chunker: yields each chunk as soon as it is complete, buffering
 * one. `sortedRows` must be strictly ascending by `compareKeys` (throws
 * otherwise), and must begin at a section start or a run start: the first row
 * always starts a chunk.
 */
export function* chunkAll<S extends Section>(section: S, sortedRows: Iterable<SectionRow<S>>): Generator<ManifestChunk<SectionRow<S>>> {
  const maxRows = CHUNK_RULE[section] * CHUNK_RULE.maxRowsFactor;
  const { maxBytes } = CHUNK_RULE;
  let start: string | null = null;
  let rows: Array<SectionRow<S>> = [];
  let jsons: string[] = [];
  let bytes = 0;
  let previous: string | null = null;
  for (const row of sortedRows) {
    const key = rowKey(section, row);
    if (typeof key !== "string") throw new Error(`manifest-chunks: ${section} row without a string key`);
    if (previous !== null && compareKeys(previous, key) >= 0) {
      throw new Error(`manifest-chunks: ${section} rows are not strictly ascending by key`);
    }
    previous = key;
    const json = JSON.stringify(row);
    const size = utf8Length(json);
    if (size + 2 > maxBytes) throw new Error(`manifest-chunks: one ${section} row is ${size} bytes, over the ${maxBytes}-byte chunk cap`);
    if (start !== null && (isBoundary(section, key) || rows.length >= maxRows || bytes + 1 + size > maxBytes)) {
      yield finishChunk(start, rows, jsons, bytes);
      start = null;
    }
    if (start === null) {
      start = key;
      rows = [];
      jsons = [];
      bytes = 2 + size;
    } else {
      bytes += 1 + size;
    }
    rows.push(row);
    jsons.push(json);
  }
  if (start !== null) yield finishChunk(start, rows, jsons, bytes);
}

/** `chunkAll` collected: re-split one or more whole runs (or a whole section). */
export function chunkRun<S extends Section>(section: S, rows: Array<SectionRow<S>>): Array<ManifestChunk<SectionRow<S>>> {
  return [...chunkAll(section, rows)];
}

export function entryOf(chunk: ManifestChunk<unknown>): ChunkEntry {
  return [chunk.start, chunk.hash, chunk.count, chunk.bytes];
}

/** Parse a stored or fetched chunk body. Does not verify the hash (see `verifyChunkBody`). */
export function parseChunkBody<S extends Section>(section: S, body: string): Array<SectionRow<S>> {
  const rows: unknown = JSON.parse(body);
  if (!Array.isArray(rows)) throw new Error(`manifest-chunks: ${section} chunk body is not an array`);
  for (const row of rows) {
    const widthOk = Array.isArray(row) && (section === "pages"
      ? row.length === 7 || (row.length === 8 && typeof row[7] === "string" && row[7] !== "")
      : row.length === 4);
    if (!widthOk || typeof rowKey(section, row as AnyRow) !== "string") {
      throw new Error(`manifest-chunks: invalid ${section} row`);
    }
  }
  return rows as Array<SectionRow<S>>;
}

// ---------------------------------------------------------------------------
// Entries: locate, touched runs, diff, delta apply

/** Index of the chunk whose range holds `key` (0 for a key before the first start); -1 when empty. */
export function locate(entries: readonly ChunkEntry[], key: string): number {
  if (entries.length === 0) return -1;
  let low = 0;
  let high = entries.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (compareKeys(entries[mid]![0], key) <= 0) low = mid;
    else high = mid - 1;
  }
  return low;
}

function isRunStart(section: Section, entries: readonly ChunkEntry[], index: number) {
  return index === 0 || isBoundary(section, entries[index]![0]);
}

/**
 * Inclusive entry index ranges that a change to `keys` can rewrite: the whole
 * run holding each key, plus the previous run when a key is a run's start key
 * (deleting it merges the run into the previous one). Overlapping and
 * adjacent ranges are merged, ascending.
 *
 * Takes `section` (absent from the design's §1.1 sketch) because whether a
 * chunk starts a run depends on the section's modulus.
 */
export function touchedRuns(section: Section, entries: readonly ChunkEntry[], keys: Iterable<string>): Array<{ from: number; to: number }> {
  if (entries.length === 0) return [];
  const runOf = (index: number) => {
    let from = index;
    while (!isRunStart(section, entries, from)) from--;
    let to = index;
    while (to + 1 < entries.length && !isRunStart(section, entries, to + 1)) to++;
    return { from, to };
  };
  const ranges: Array<{ from: number; to: number }> = [];
  for (const key of keys) {
    const index = locate(entries, key);
    const run = runOf(index);
    if (run.from > 0 && entries[run.from]![0] === key) run.from = runOf(run.from - 1).from;
    ranges.push(run);
  }
  ranges.sort((a, b) => a.from - b.from);
  const merged: Array<{ from: number; to: number }> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range.from <= last.to + 1) last.to = Math.max(last.to, range.to);
    else merged.push({ ...range });
  }
  return merged;
}

/**
 * What a reader holding `held` must change to hold `next`. Unchanged chunks
 * (same hash) keep their rows; each maximal stretch of differing entries is
 * one key range: delete rows with `from <= key < to` (`from: null` = from the
 * start, `to: null` = to the end) and insert the rows of `fetch`. A stretch
 * with an empty `fetch` is a pure deletion.
 */
export function diffEntries(held: readonly ChunkEntry[], next: readonly ChunkEntry[]): Array<{ from: string | null; to: string | null; fetch: ChunkEntry[] }> {
  type Gap = { from: string | null; to: string | null; fetch: ChunkEntry[] };
  const result: Gap[] = [];
  const state: { gap: Gap | null; sawCommon: boolean } = { gap: null, sawCommon: false };
  // Entries are ascending by start on both sides, so a merge walk lines up
  // shared chunks; the first start seen in a gap is its smallest key.
  const open = (start: string) => (state.gap ??= { from: state.sawCommon ? start : null, to: null, fetch: [] });
  let i = 0;
  let j = 0;
  while (i < held.length || j < next.length) {
    const h = held[i];
    const n = next[j];
    if (h && n && h[1] === n[1]) {
      if (state.gap) { state.gap.to = n[0]; result.push(state.gap); state.gap = null; }
      state.sawCommon = true;
      i++;
      j++;
      continue;
    }
    const order = !h ? 1 : !n ? -1 : compareKeys(h[0], n[0]);
    if (order <= 0) { open(h![0]); i++; }
    if (order >= 0) { open(n![0]).fetch.push(n!); j++; }
  }
  if (state.gap) result.push(state.gap);
  return result;
}

export type SectionDeltaResult<R> = {
  entries: ChunkEntry[];
  /** Chunks of the rewritten ranges whose hash the old entries did not hold. */
  added: Array<ManifestChunk<R>>;
  /** Hashes the old entries held and the new ones do not. */
  removed: string[];
  /** The touched entry ranges of the old entries (what the caller loaded). */
  ranges: Array<{ from: number; to: number }>;
};

/**
 * Apply upserts and removals to one section. `load` returns the rows of an
 * old chunk (from `touchedRuns`), already parsed and verified. The result
 * equals `chunkAll` of the new state, entry for entry. A key in both
 * `upserts` and `removals` is an error.
 */
export function applySectionDelta<S extends Section>(
  section: S,
  entries: readonly ChunkEntry[],
  load: (entry: ChunkEntry) => Array<SectionRow<S>>,
  upserts: Iterable<SectionRow<S>>,
  removals: Iterable<string>,
): SectionDeltaResult<SectionRow<S>> {
  const upsertByKey = new Map<string, SectionRow<S>>();
  for (const row of upserts) upsertByKey.set(rowKey(section, row), row);
  const removed = new Set(removals);
  for (const key of removed) if (upsertByKey.has(key)) throw new Error(`manifest-chunks: ${section} key is both upserted and removed`);
  const keys = [...upsertByKey.keys(), ...removed];
  if (entries.length === 0) {
    const chunks = chunkRun(section, sortRows(section, upsertByKey.values()));
    return { entries: chunks.map(entryOf), added: chunks, removed: [], ranges: [] };
  }
  const ranges = touchedRuns(section, entries, keys);
  const pending = new Map<number, string[]>();
  for (const key of keys) {
    const index = locate(entries, key);
    const rangeIndex = ranges.findIndex(range => range.from <= index && index <= range.to);
    pending.set(rangeIndex, [...(pending.get(rangeIndex) ?? []), key]);
  }
  const nextEntries: ChunkEntry[] = [];
  const added: Array<ManifestChunk<SectionRow<S>>> = [];
  const oldHashes = new Set(entries.map(entry => entry[1]));
  let cursor = 0;
  ranges.forEach((range, rangeIndex) => {
    nextEntries.push(...entries.slice(cursor, range.from));
    const rows = new Map<string, SectionRow<S>>();
    for (let index = range.from; index <= range.to; index++) {
      for (const row of load(entries[index]!)) rows.set(rowKey(section, row), row);
    }
    for (const key of pending.get(rangeIndex) ?? []) {
      const row = upsertByKey.get(key);
      if (row) rows.set(key, row);
      else rows.delete(key);
    }
    for (const chunk of chunkRun(section, sortRows(section, rows.values()))) {
      nextEntries.push(entryOf(chunk));
      if (!oldHashes.has(chunk.hash)) added.push(chunk);
    }
    cursor = range.to + 1;
  });
  nextEntries.push(...entries.slice(cursor));
  const nextHashes = new Set(nextEntries.map(entry => entry[1]));
  return { entries: nextEntries, added, removed: [...oldHashes].filter(hash => !nextHashes.has(hash)), ranges };
}

// ---------------------------------------------------------------------------
// Rows from manifest entries

/** The compact-v1 page row of `compactWikiManifest`, with `assetsVersion` appended when there is one. */
export function toPageRow(page: WikiManifestPage, assetsVersion?: string | null): PageRow {
  const row: PageRow = [page.slug, page.title, page.tags, page.description, page.contentHash, page.sensitive, page.size];
  return assetsVersion ? [...row, assetsVersion] : row;
}

/** The page entry and its asset version (null when the row has none). */
export function pageFromRow(row: PageRow): { page: WikiManifestPage; assetsVersion: string | null } {
  const [slug, title, tags, description, contentHash, sensitive, size] = row;
  return { page: { slug, title, tags, description, contentHash, sensitive, size }, assetsVersion: row[7] ?? null };
}

/** v3 page rows from a v2 manifest: each page with its `assetVersions` entry folded in, in `compareKeys` order. */
export function pageRowsFromManifest(manifest: Pick<WikiManifest, "pages" | "assetVersions">): PageRow[] {
  const versions = new Map(manifest.assetVersions ?? []);
  return sortRows("pages", manifest.pages.map(page => toPageRow(page, versions.get(page.slug))));
}

/** The v2 `assetVersions` list (sorted by slug in JS order, absent when empty) from v3 page rows. */
export function assetVersionsFromPageRows(rows: Iterable<PageRow>): Array<[string, string]> | undefined {
  const versions: Array<[string, string]> = [];
  for (const row of rows) if (row[7]) versions.push([row[0], row[7]]);
  versions.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return versions.length ? versions : undefined;
}

/** Exactly the compact-v1 asset row. Only global manifest assets (PDFs) belong in the assets section. */
export function toAssetRow(asset: WikiManifestAsset): AssetRow {
  if (!isGlobalManifestAsset(asset)) throw new Error("manifest-chunks: the assets section lists PDFs only");
  return ["pdf", asset.path, asset.contentHash, asset.size];
}

export function assetFromRow(row: AssetRow): WikiManifestAsset {
  const [kind, path, contentHash, size] = row;
  return { kind, path, contentHash, size };
}

// ---------------------------------------------------------------------------
// Directory rows

function splitPath(path: string) {
  const segments = path.split("/").filter(Boolean);
  if (segments.length === 0) return null;
  return { dir: segments.slice(0, -1).join("/"), name: segments[segments.length - 1]! };
}

function parentOf(dir: string) {
  const at = dir.lastIndexOf("/");
  return at < 0 ? { parent: "", name: dir } : { parent: dir.slice(0, at), name: dir.slice(at + 1) };
}

type DirSets = { subdirs: Set<string>; files: Set<string>; pdfs: Set<string> };

const sortedNames = (names: Set<string>) => [...names].sort(compareKeys);
const toDirRow = (dir: string, sets: DirSets): DirRow => [dir, sortedNames(sets.subdirs), sortedNames(sets.files), sortedNames(sets.pdfs)];
const isEmptyDir = (sets: DirSets) => sets.subdirs.size === 0 && sets.files.size === 0 && sets.pdfs.size === 0;

/**
 * One row per directory that has at least one child, root `""` included,
 * sorted by `compareKeys`. Rows keep raw membership: hidden paths, display
 * order and name collisions are resolved by `compactTreeFromDirs`. Paths are
 * split like the tree builder does (empty segments dropped), so `a//b` and
 * `a/b` are the same entry.
 */
export function dirRowsFor(pageSlugs: Iterable<string>, pdfPaths: Iterable<string>): DirRow[] {
  const dirs = new Map<string, DirSets>();
  const ensure = (dir: string): DirSets => {
    let sets = dirs.get(dir);
    if (!sets) {
      sets = { subdirs: new Set(), files: new Set(), pdfs: new Set() };
      dirs.set(dir, sets);
      if (dir !== "") {
        const { parent, name } = parentOf(dir);
        ensure(parent).subdirs.add(name);
      }
    }
    return sets;
  };
  for (const slug of pageSlugs) {
    const at = splitPath(slug);
    if (at) ensure(at.dir).files.add(at.name);
  }
  for (const path of pdfPaths) {
    const at = splitPath(path);
    if (at) ensure(at.dir).pdfs.add(at.name);
  }
  return [...dirs].map(([dir, sets]) => toDirRow(dir, sets)).sort((a, b) => compareKeys(a[0], b[0]));
}

export type DirDelta = {
  addPages?: Iterable<string>;
  removePages?: Iterable<string>;
  addPdfs?: Iterable<string>;
  removePdfs?: Iterable<string>;
};

/**
 * Patch directory rows for membership changes. `get` returns the current row
 * of a directory (or undefined). Removals apply before additions. Returns
 * only rows that changed: a row, or `null` to delete it. Adding a page that
 * already exists (a content-only publish) changes nothing.
 */
export function patchDirRows(get: (dir: string) => DirRow | undefined, delta: DirDelta): Map<string, DirRow | null> {
  const work = new Map<string, DirSets | null>();
  const original = new Map<string, DirRow | undefined>();
  const load = (dir: string) => {
    if (!work.has(dir)) {
      const row = get(dir);
      original.set(dir, row);
      work.set(dir, row ? { subdirs: new Set(row[1]), files: new Set(row[2]), pdfs: new Set(row[3]) } : null);
    }
    return work.get(dir)!;
  };
  const ensure = (dir: string): DirSets => {
    let sets = load(dir);
    if (!sets) {
      sets = { subdirs: new Set(), files: new Set(), pdfs: new Set() };
      work.set(dir, sets);
      if (dir !== "") {
        const { parent, name } = parentOf(dir);
        ensure(parent).subdirs.add(name);
      }
    }
    return sets;
  };
  const prune = (dir: string) => {
    const sets = load(dir);
    if (!sets || !isEmptyDir(sets)) return;
    work.set(dir, null);
    if (dir === "") return;
    const { parent, name } = parentOf(dir);
    const parentSets = load(parent);
    if (!parentSets) return;
    parentSets.subdirs.delete(name);
    prune(parent);
  };
  const remove = (paths: Iterable<string> | undefined, list: "files" | "pdfs") => {
    for (const path of paths ?? []) {
      const at = splitPath(path);
      if (!at) continue;
      const sets = load(at.dir);
      if (!sets) continue;
      sets[list].delete(at.name);
      prune(at.dir);
    }
  };
  const add = (paths: Iterable<string> | undefined, list: "files" | "pdfs") => {
    for (const path of paths ?? []) {
      const at = splitPath(path);
      if (at) ensure(at.dir)[list].add(at.name);
    }
  };
  remove(delta.removePages, "files");
  remove(delta.removePdfs, "pdfs");
  add(delta.addPages, "files");
  add(delta.addPdfs, "pdfs");
  const changes = new Map<string, DirRow | null>();
  for (const [dir, sets] of work) {
    const before = original.get(dir);
    const after = sets ? toDirRow(dir, sets) : null;
    if (!before && !after) continue;
    if (before && after && JSON.stringify(before) === JSON.stringify(after)) continue;
    changes.set(dir, after);
  }
  return changes;
}

/** The page slugs and PDF paths that directory rows describe. */
export function pathsFromDirs(rows: Iterable<DirRow>) {
  const pages: string[] = [];
  const pdfs: string[] = [];
  for (const [dir, , files, pdfNames] of rows) {
    const prefix = dir === "" ? "" : `${dir}/`;
    for (const name of files) pages.push(prefix + name);
    for (const name of pdfNames) pdfs.push(prefix + name);
  }
  return { pages, pdfs };
}

const jsOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The compact tree the v2 builders emit, from directory rows:
 * `buildCompactTreeFromManifest` over the reconstructed slugs and PDF paths,
 * each sorted by JS string order as the builders pass them.
 */
export function compactTreeFromDirs(rows: Iterable<DirRow>): CompactFileNode[] {
  const { pages, pdfs } = pathsFromDirs(rows);
  return buildCompactTreeFromManifest(
    pages.sort(jsOrder).map(slug => ({ slug })),
    pdfs.sort(jsOrder).map(path => ({ kind: "pdf" as const, path })),
  );
}

// ---------------------------------------------------------------------------
// Root

export type ManifestRootParts = {
  schemaVersion: number;
  siteSlug: string;
  sections: Record<Section, readonly ChunkEntry[]>;
};

function rootHashInput(root: Omit<ManifestRoot, "rootHash">) {
  // Explicit key order: the hash must not depend on how the caller built the object.
  return JSON.stringify({
    rootVersion: root.rootVersion,
    ruleId: root.ruleId,
    schemaVersion: root.schemaVersion,
    siteSlug: root.siteSlug,
    scope: root.scope,
    sections: MANIFEST_SECTIONS.map(section => [section, root.sections[section].depth, root.sections[section].entries.map(([start, hash, count, bytes]) => [start, hash, count, bytes])]),
  });
}

/** Build a depth-1 public root. Throws above `MAX_ROOT_ENTRIES_PER_SECTION` entries in a section (D1). */
export function rootOf(parts: ManifestRootParts): ManifestRoot {
  const sections = {} as Record<Section, ManifestRootSection>;
  for (const section of MANIFEST_SECTIONS) {
    const entries = parts.sections[section];
    if (entries.length > MAX_ROOT_ENTRIES_PER_SECTION) {
      throw new Error(`manifest-chunks: ${section} has ${entries.length} chunk entries, over the depth-1 limit of ${MAX_ROOT_ENTRIES_PER_SECTION}; a two-level root is required`);
    }
    sections[section] = { depth: 1, entries: entries.map(entry => [...entry] as ChunkEntry) };
  }
  const root = { rootVersion: MANIFEST_ROOT_VERSION, ruleId: CHUNK_RULE.id, schemaVersion: parts.schemaVersion, siteSlug: parts.siteSlug, scope: "public" as const, sections };
  return { ...root, rootHash: sha256Hex24Sync(rootHashInput(root)) };
}

/** Whether `root.rootHash` matches its fields. */
export function verifyManifestRoot(root: ManifestRoot): boolean {
  return sha256Hex24Sync(rootHashInput(root)) === root.rootHash;
}
