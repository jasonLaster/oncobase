// v2 phases first; the rest are format v3 (W1 design §7.1).
export const MANIFEST_PHASES = ["revision", "deltaRead", "deltaFetch", "deltaBase", "deltaBaseText", "deltaPatch", "read", "filter", "tree", "hash", "serialize", "store", "install",
  "journal", "rows", "locate", "chunkRead", "patch", "dirs", "chunkWrite", "rootWrite", "gc", "verify"] as const;
/** Format v3 build counts. Numbers only: never keys, hashes or titles. */
export const MANIFEST_COUNTS = ["touchedChunks", "writtenChunks", "reusedChunks", "splits", "merges", "touchedBytes", "rootBytes",
  "pagesEntries", "assetsEntries", "dirsEntries", "maxChunkRows", "changedDirs", "sortedInMemory"] as const;
const OUTCOMES = ["installed", "missing-site", "active-writer", "stale-revision", "failed", "base-changed", "verified", "skipped"] as const;
const FAILURE_STAGES = ["none", "revision", "assemble", "store", "install", "verify"] as const;
const STRATEGY_REASONS = ["delta", "full-required", "base-unavailable", "unsupported-pages", "delta-failed", "operator", "shadow"] as const;
const STRATEGIES = ["inline", "delta", "full", "verify"] as const;
const SECTIONS = ["pages", "assets", "dirs", "meta"] as const;

export type ManifestTelemetry = {
  version: 1; startedAt: number; queuedAt?: number; revision: number; clientTraceId?: string;
  durationMs: number; incremental: boolean; attempt?: number; changedDocuments?: number; changedAssets?: number;
  strategyReason?: typeof STRATEGY_REASONS[number];
  outcome: typeof OUTCOMES[number];
  failureStage: typeof FAILURE_STAGES[number];
  phases: Partial<Record<typeof MANIFEST_PHASES[number], number>>;
  /** Absent on v2 events (= 2). */
  format?: 2 | 3;
  strategy?: typeof STRATEGIES[number];
  counts?: Partial<Record<typeof MANIFEST_COUNTS[number], number>>;
  /** Shadow mode: whether the v3 root equals the root of the v2 snapshot's rows. */
  shadowMatch?: boolean;
  /** The first section that differed ("meta" = only the root's own fields). */
  shadowSection?: typeof SECTIONS[number];
};

const includes = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === "string" && (list as readonly string[]).includes(value);
// The v3 delta carries up to a scoped publish's whole selection.
const MAX_CHANGED = 1024;

export function parseManifestTelemetry(input: unknown, now = Date.now()): ManifestTelemetry | null {
  if (!input || typeof input !== "object") return null;
  const b = input as ManifestTelemetry;
  if (b.version !== 1 || !Number.isFinite(b.startedAt) || Math.abs(b.startedAt - now) > 3600_000 || !Number.isFinite(b.durationMs) || b.durationMs < 0 || b.durationMs > 3600_000 || !Number.isInteger(b.revision) || b.revision < -1 || typeof b.incremental !== "boolean" || !includes(OUTCOMES, b.outcome) || !includes(FAILURE_STAGES, b.failureStage) || !b.phases || typeof b.phases !== "object") return null;
  const phases: ManifestTelemetry["phases"] = {};
  for (const key of MANIFEST_PHASES) {
    const value = b.phases[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 3600_000) phases[key] = value;
  }
  let counts: ManifestTelemetry["counts"];
  if (b.counts && typeof b.counts === "object") {
    counts = {};
    for (const key of MANIFEST_COUNTS) {
      const value = b.counts[key];
      if (Number.isInteger(value) && value! >= 0 && value! <= 1e9) counts[key] = value;
    }
  }
  return { version: 1, startedAt: b.startedAt, durationMs: b.durationMs, revision: b.revision, incremental: b.incremental, outcome: b.outcome, failureStage: b.failureStage, phases,
    ...(includes(STRATEGY_REASONS, b.strategyReason) ? { strategyReason: b.strategyReason } : {}),
    ...(Number.isInteger(b.changedDocuments) && b.changedDocuments! >= 0 && b.changedDocuments! <= MAX_CHANGED ? { changedDocuments: b.changedDocuments } : {}),
    ...(Number.isInteger(b.changedAssets) && b.changedAssets! >= 0 && b.changedAssets! <= MAX_CHANGED ? { changedAssets: b.changedAssets } : {}),
    ...(Number.isInteger(b.attempt) && b.attempt! >= 0 && b.attempt! <= 2 ? { attempt: b.attempt } : {}),
    ...(typeof b.queuedAt === "number" && Number.isFinite(b.queuedAt) && b.queuedAt <= b.startedAt && b.startedAt - b.queuedAt < 86400_000 ? { queuedAt: b.queuedAt } : {}),
    ...(typeof b.clientTraceId === "string" && /^[a-f0-9]{32}$/.test(b.clientTraceId) ? { clientTraceId: b.clientTraceId } : {}),
    ...(b.format === 2 || b.format === 3 ? { format: b.format } : {}),
    ...(includes(STRATEGIES, b.strategy) ? { strategy: b.strategy } : {}),
    ...(counts && Object.keys(counts).length ? { counts } : {}),
    ...(typeof b.shadowMatch === "boolean" ? { shadowMatch: b.shadowMatch } : {}),
    ...(includes(SECTIONS, b.shadowSection) ? { shadowSection: b.shadowSection } : {}),
  };
}
