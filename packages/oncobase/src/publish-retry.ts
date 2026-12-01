import { publishProfile } from "./publish-profile";
import { RetryCooldown } from "./rate-limit";

/** A publisher route answered with a non-2xx status. */
export class PublisherHttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "PublisherHttpError";
  }
}

/** Numeric so profiles stay content-free (see publish-profile.ts). */
export const PUBLISH_ERROR_KIND = { other: 0, tooManyWrites: 1, conflict: 2, timeout: 3, network: 4, overloaded: 5, rejected: 6 } as const;
export type PublishErrorKind = keyof typeof PUBLISH_ERROR_KIND;

// Requests the server refused on purpose: retrying cannot change the answer.
const PERMANENT = /Publish conflict|does not match|outside the run scope|required|Invalid|exceeds|too large|not found/i;

export function classifyPublishError(error: unknown): { kind: PublishErrorKind; transient: boolean } {
  const name = error instanceof Error ? error.name : "";
  const message = error instanceof Error ? error.message : String(error);
  if (name === "TimeoutError" || name === "AbortError") return { kind: "timeout", transient: true };
  if (error instanceof PublisherHttpError) {
    if (/TooManyWrites|Too many (?:writes|bytes written)/i.test(message)) return { kind: "tooManyWrites", transient: true };
    if (/OptimisticConcurrency|changed while this mutation was being run/i.test(message)) return { kind: "conflict", transient: true };
    if (error.status === 429 || error.status === 502 || error.status === 503 || error.status === 504) return { kind: "overloaded", transient: true };
    // The publish API reports every uncaught failure as a 500, including
    // Convex overload and write-limit errors whose text varies by version.
    if (error.status >= 500) return PERMANENT.test(message) ? { kind: "rejected", transient: false } : { kind: "other", transient: true };
    return { kind: "rejected", transient: false };
  }
  // fetch() network failures (reset, DNS, socket closed) surface as TypeError.
  if (name === "TypeError" || /ECONNRESET|ETIMEDOUT|EPIPE|socket|fetch failed/i.test(message)) return { kind: "network", transient: true };
  return { kind: "other", transient: false };
}

/**
 * Retry an idempotent publisher request on transient failures. Workers share
 * one cooldown, so an overloaded backend sees every worker back off at once
 * instead of 16 workers each hammering it. The document and asset upserts are
 * safe to repeat: an identical retry after a lost response is a no-op write.
 */
export async function retryTransientPublish<T>(
  fn: () => Promise<T>,
  { cooldown, maxAttempts = 5, baseDelayMs = 500, label, onRetry }: {
    cooldown: RetryCooldown; maxAttempts?: number; baseDelayMs?: number; label: string; onRetry?: (message: string) => void;
  },
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    // Only retries get a span: a first attempt usually finds no cooldown.
    if (attempt > 1) await publishProfile.span("retry.cooldown", () => { publishProfile.metric("attempt", attempt); return cooldown.wait(); });
    else await cooldown.wait();
    try {
      return await fn();
    } catch (error) {
      const { transient } = classifyPublishError(error);
      if (!transient || attempt >= maxAttempts) throw error;
      const waitMs = Math.min(15_000, baseDelayMs * 2 ** (attempt - 1)) + Math.floor(Math.random() * baseDelayMs);
      cooldown.delay(waitMs);
      const reason = error instanceof Error ? error.message.split("\n")[0]!.slice(0, 160) : String(error);
      onRetry?.(`  ${label}: ${reason}; retry ${attempt}/${maxAttempts - 1} in ${(waitMs / 1000).toFixed(1)}s`);
    }
  }
}

/**
 * Paces request bytes (a token bucket in virtual time). Convex caps a
 * deployment's write bandwidth (~4 MiB/s) and each document upsert writes
 * about 2-3x its request (redacted and raw content, the archived version,
 * the embedding). A burst lets ordinary publishes start without waiting;
 * bulk publishes settle at the steady rate instead of tripping TooManyWrites.
 */
export class BytePacer {
  private theoretical = 0;
  constructor(private readonly bytesPerSecond: number, private readonly burstBytes: number, private readonly now = Date.now) {}

  /** Reserve `bytes` and return how long the caller must wait first. */
  reserve(bytes: number): number {
    const now = this.now();
    const burstMs = (this.burstBytes * 1000) / this.bytesPerSecond;
    const at = Math.max(this.theoretical, now);
    this.theoretical = at + (Math.max(0, bytes) * 1000) / this.bytesPerSecond;
    return Math.max(0, at - burstMs - now);
  }
}
