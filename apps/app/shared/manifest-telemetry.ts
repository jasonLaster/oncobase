export const MANIFEST_PHASES = ["revision", "deltaRead", "deltaFetch", "deltaBase", "deltaBaseText", "deltaPatch", "read", "filter", "tree", "hash", "serialize", "store", "install"] as const;
export type ManifestTelemetry = {
  version: 1; startedAt: number; queuedAt?: number; revision: number; clientTraceId?: string;
  durationMs: number; incremental: boolean; attempt?: number; changedDocuments?: number; changedAssets?: number;
  strategyReason?: "delta" | "full-required" | "base-unavailable" | "unsupported-pages" | "delta-failed";
  outcome: "installed" | "missing-site" | "active-writer" | "stale-revision" | "failed";
  failureStage: "none" | "revision" | "assemble" | "store" | "install";
  phases: Partial<Record<typeof MANIFEST_PHASES[number], number>>;
};

export function parseManifestTelemetry(input: unknown, now = Date.now()): ManifestTelemetry | null {
  if (!input || typeof input !== "object") return null;
  const b = input as ManifestTelemetry;
  if (b.version !== 1 || !Number.isFinite(b.startedAt) || Math.abs(b.startedAt - now) > 3600_000 || !Number.isFinite(b.durationMs) || b.durationMs < 0 || b.durationMs > 3600_000 || !Number.isInteger(b.revision) || b.revision < -1 || typeof b.incremental !== "boolean" || !["installed", "missing-site", "active-writer", "stale-revision", "failed"].includes(b.outcome) || !["none", "revision", "assemble", "store", "install"].includes(b.failureStage) || !b.phases || typeof b.phases !== "object") return null;
  const phases: ManifestTelemetry["phases"] = {};
  for (const key of MANIFEST_PHASES) {
    const value = b.phases[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 3600_000) phases[key] = value;
  }
  return { version: 1, startedAt: b.startedAt, durationMs: b.durationMs, revision: b.revision, incremental: b.incremental, outcome: b.outcome, failureStage: b.failureStage, phases,
    ...(["delta", "full-required", "base-unavailable", "unsupported-pages", "delta-failed"].includes(b.strategyReason ?? "") ? { strategyReason: b.strategyReason } : {}),
    ...(Number.isInteger(b.changedDocuments) && b.changedDocuments! >= 0 && b.changedDocuments! <= 128 ? { changedDocuments: b.changedDocuments } : {}),
    ...(Number.isInteger(b.changedAssets) && b.changedAssets! >= 0 && b.changedAssets! <= 128 ? { changedAssets: b.changedAssets } : {}),
    ...(Number.isInteger(b.attempt) && b.attempt! >= 0 && b.attempt! <= 2 ? { attempt: b.attempt } : {}),
    ...(typeof b.queuedAt === "number" && Number.isFinite(b.queuedAt) && b.queuedAt <= b.startedAt && b.startedAt - b.queuedAt < 86400_000 ? { queuedAt: b.queuedAt } : {}),
    ...(typeof b.clientTraceId === "string" && /^[a-f0-9]{32}$/.test(b.clientTraceId) ? { clientTraceId: b.clientTraceId } : {}),
  };
}
