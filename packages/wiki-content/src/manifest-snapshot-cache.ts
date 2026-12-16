// Per-instance memo of work derived from content-addressed manifest snapshots.
// A snapshot hash names immutable bytes, so anything computed only from those
// bytes (the encoded public response, the validated public base used by session
// overlays) can be reused until the hash changes. Never store per-user data here.
//
// v3 (W1) adds two kinds: `chunk` (one verified, content-addressed manifest
// chunk, and its encoded route bodies) and `root` (a public base assembled
// from a root's chunks). Chunks are many and small, so they live in their own
// partition with their own caps: a 10k-page site has ~100 of them, and they
// must not evict the handful of large snapshot entries, nor be evicted by them.

export type ManifestSnapshotCacheKind = "response" | "base" | "derived" | "chunk" | "root";

export type ManifestSnapshotCacheOptions = {
  /** Most recent entries kept (every kind but `chunk`); older ones are evicted first. */
  maxEntries?: number;
  /** Approximate cap on retained bytes across those entries. */
  maxBytes?: number;
  /** Most recent `chunk` entries kept. */
  chunkMaxEntries?: number;
  /** Approximate cap on retained `chunk` bytes. */
  chunkMaxBytes?: number;
  /** Called once per lookup. Joining an in-flight load counts as a hit. */
  onLookup?: (hit: boolean, kind: ManifestSnapshotCacheKind) => void;
};

export type ManifestSnapshotCache = {
  /**
   * Returns the cached value for `key`, or runs `load` once and shares its
   * promise with concurrent callers. A rejected load is never retained.
   */
  get<T>(kind: ManifestSnapshotCacheKind, key: string, load: () => Promise<T>, sizeOf: (value: T) => number): Promise<T>;
  /** Whether `key` is held (settled or in flight), without counting a lookup or touching recency. */
  has(kind: ManifestSnapshotCacheKind, key: string): boolean;
  readonly size: number;
  clear(): void;
};

type Entry = { promise: Promise<unknown>; bytes: number };
type Partition = { entries: Map<string, Entry>; maxEntries: number; maxBytes: number };

export function createManifestSnapshotCache({
  maxEntries = 16,
  maxBytes = 32 * 1024 * 1024,
  chunkMaxEntries = 4096,
  chunkMaxBytes = 64 * 1024 * 1024,
  onLookup,
}: ManifestSnapshotCacheOptions = {}): ManifestSnapshotCache {
  const general: Partition = { entries: new Map(), maxEntries, maxBytes };
  const chunks: Partition = { entries: new Map(), maxEntries: chunkMaxEntries, maxBytes: chunkMaxBytes };
  const partitionOf = (kind: ManifestSnapshotCacheKind) => kind === "chunk" ? chunks : general;
  const lookup = (hit: boolean, kind: ManifestSnapshotCacheKind) => {
    try { onLookup?.(hit, kind); } catch { /* Telemetry cannot fail readers. */ }
  };
  const evict = ({ entries, maxEntries: limit, maxBytes: cap }: Partition) => {
    let total = 0;
    for (const entry of entries.values()) total += entry.bytes;
    for (const [key, entry] of entries) {
      if (entries.size <= limit && total <= cap) break;
      entries.delete(key);
      total -= entry.bytes;
    }
  };
  return {
    get<T>(kind: ManifestSnapshotCacheKind, key: string, load: () => Promise<T>, sizeOf: (value: T) => number) {
      const partition = partitionOf(kind);
      const { entries } = partition;
      const id = `${kind}:${key}`;
      const existing = entries.get(id);
      if (existing) {
        // Map order is insertion order; re-inserting marks it most recent.
        entries.delete(id);
        entries.set(id, existing);
        lookup(true, kind);
        return existing.promise as Promise<T>;
      }
      lookup(false, kind);
      const entry: Entry = { promise: Promise.resolve(), bytes: 0 };
      const promise = (async () => load())().then(
        (value) => {
          entry.bytes = sizeOf(value);
          evict(partition);
          return value;
        },
        (error: unknown) => {
          if (entries.get(id) === entry) entries.delete(id);
          throw error;
        },
      );
      entry.promise = promise;
      entries.set(id, entry);
      evict(partition);
      return promise;
    },
    has(kind: ManifestSnapshotCacheKind, key: string) {
      return partitionOf(kind).entries.has(`${kind}:${key}`);
    },
    get size() { return general.entries.size + chunks.entries.size; },
    clear() { general.entries.clear(); chunks.entries.clear(); },
  };
}
