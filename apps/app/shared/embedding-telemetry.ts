/**
 * One batch of the Convex embedding queue (convex/embeddingWorker.ts). Counts,
 * durations and outcomes only: never slugs, titles, content or URLs. Logged in
 * Convex as `publish.embeddings`, kept 7 days in `embeddingQueueEvents`, and
 * relayed to the app (`/api/telemetry/embeddings`) as `oncobase.embeddings`.
 */
export const EMBEDDING_FAILURE_KINDS = ["rateLimit", "auth", "timeout", "other"] as const;
export type EmbeddingFailureKind = typeof EMBEDDING_FAILURE_KINDS[number];
export const EMBEDDING_BATCH_OUTCOMES = ["ok", "partial", "failed", "rate-limited", "auth", "no-key", "idle"] as const;
export type EmbeddingBatchOutcome = typeof EMBEDDING_BATCH_OUTCOMES[number];

export type EmbeddingQueueTelemetry = {
  version: 1;
  startedAt: number;
  durationMs: number;
  outcome: EmbeddingBatchOutcome;
  /** Jobs this batch took from the queue. */
  claimed: number;
  /** Vectors written for the content they were computed from. */
  embedded: number;
  /** Results dropped: the document changed, was deleted, or was already embedded. */
  stale: number;
  failures: Record<EmbeddingFailureKind, number>;
  /** Jobs moved to the dead-letter state by this batch. */
  deadLettered: number;
  /** Prepared-input tokens sent to OpenAI. */
  tokens: number;
  /** Pending + running jobs after the batch (capped, see `depthCapped`). */
  queueDepth: number;
  depthCapped?: boolean;
  /** Age of the oldest waiting job after the batch; 0 when the queue is empty. */
  oldestPendingAgeMs: number;
  deadLetterDepth: number;
  /** When the worker runs next, relative to the end of the batch. */
  nextRunInMs?: number;
};

const MAX_COUNT = 1_000_000;
const count = (value: unknown) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_COUNT;
const duration = (value: unknown, max: number) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;

export function parseEmbeddingTelemetry(input: unknown, now = Date.now()): EmbeddingQueueTelemetry | null {
  if (!input || typeof input !== "object") return null;
  const b = input as EmbeddingQueueTelemetry;
  if (b.version !== 1 || !Number.isFinite(b.startedAt) || Math.abs(b.startedAt - now) > 3600_000 || !duration(b.durationMs, 3600_000) ||
      !EMBEDDING_BATCH_OUTCOMES.includes(b.outcome) || !b.failures || typeof b.failures !== "object" ||
      ![b.claimed, b.embedded, b.stale, b.deadLettered, b.tokens, b.queueDepth, b.deadLetterDepth].every(count) ||
      !EMBEDDING_FAILURE_KINDS.every(kind => count(b.failures[kind])) || !duration(b.oldestPendingAgeMs, 365 * 86400_000)) return null;
  return {
    version: 1, startedAt: b.startedAt, durationMs: b.durationMs, outcome: b.outcome,
    claimed: b.claimed, embedded: b.embedded, stale: b.stale, deadLettered: b.deadLettered, tokens: b.tokens,
    failures: { rateLimit: b.failures.rateLimit, auth: b.failures.auth, timeout: b.failures.timeout, other: b.failures.other },
    queueDepth: b.queueDepth, oldestPendingAgeMs: b.oldestPendingAgeMs, deadLetterDepth: b.deadLetterDepth,
    ...(b.depthCapped === true ? { depthCapped: true } : {}),
    ...(duration(b.nextRunInMs, 86400_000) ? { nextRunInMs: b.nextRunInMs } : {}),
  };
}
