"use node";
import { internalAction, type ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  countEmbeddingTokens,
  EMBEDDING_MODEL,
  embedWithChunking,
  readEmbeddingRateLimit,
  retryAfterMs,
} from "@oncobase/wiki-content/embeddings";
import {
  EMBEDDING_AUTH_RETRY_MS,
  EMBEDDING_BATCH_SIZE,
  EMBEDDING_CONCURRENCY,
  EMBEDDING_NO_KEY_RETRY_MS,
  EMBEDDING_RATE_LIMIT_RETRY_MS,
} from "./lib/embeddingQueue";
import type { EmbeddingFailureKind, EmbeddingQueueTelemetry } from "../shared/embedding-telemetry";

// Node runtime: the tokenizer's rank table and up to EMBEDDING_CONCURRENCY
// page bodies at once fit comfortably in 512 MB, not in the 64 MB default.

const OPENAI_EMBEDDINGS_URL = "https://api.openai.com/v1/embeddings";
const REQUEST_TIMEOUT_MS = 45_000;
/** Start no request whose tokens exceed what OpenAI last said remains. */
const RATE_LIMIT_FLOOR_TOKENS = 1;

class EmbeddingRequestError extends Error {
  constructor(readonly kind: EmbeddingFailureKind, readonly retryAfterMs?: number) {
    super(`embedding request failed: ${kind}`);
  }
}

type RateLimitMemory = { remaining?: number; resetAt?: number };

async function requestEmbeddings(apiKey: string, input: string | string[], rate: RateLimitMemory): Promise<number[][]> {
  let response: Response;
  try {
    response = await fetch(OPENAI_EMBEDDINGS_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: EMBEDDING_MODEL, input }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const name = (error as { name?: string } | null)?.name;
    throw new EmbeddingRequestError(name === "TimeoutError" || name === "AbortError" ? "timeout" : "other");
  }
  const limits = readEmbeddingRateLimit(response.headers);
  if (limits.remaining !== undefined) rate.remaining = limits.remaining;
  if (limits.resetMs !== undefined) rate.resetAt = Date.now() + limits.resetMs;
  if (!response.ok) {
    let code: unknown;
    try { code = ((await response.json()) as { error?: { code?: unknown } })?.error?.code; } catch { /* body is optional */ }
    // A 429 for an exhausted quota is an account problem, like a bad key.
    if (response.status === 401 || response.status === 403 || code === "insufficient_quota") throw new EmbeddingRequestError("auth", EMBEDDING_AUTH_RETRY_MS);
    if (response.status === 429) {
      const wait = retryAfterMs(response.headers) ?? EMBEDDING_RATE_LIMIT_RETRY_MS;
      rate.remaining = 0;
      rate.resetAt = Math.max(rate.resetAt ?? 0, Date.now() + wait);
      throw new EmbeddingRequestError("rateLimit", wait);
    }
    if (response.status === 408 || response.status === 504 || response.status === 524) throw new EmbeddingRequestError("timeout");
    throw new EmbeddingRequestError("other");
  }
  const body = (await response.json()) as { data?: Array<{ index: number; embedding: number[] }> };
  if (!Array.isArray(body.data)) throw new EmbeddingRequestError("other");
  return [...body.data].sort((a, b) => a.index - b.index).map(entry => entry.embedding);
}

async function emitEmbeddingTelemetry(event: EmbeddingQueueTelemetry) {
  console.info("publish.embeddings", JSON.stringify(event));
  const origin = process.env.WIKI_TELEMETRY_ORIGIN;
  const secret = process.env.WIKI_PREFETCH_SECRET;
  if (!origin || !secret) return;
  try {
    const response = await fetch(new URL("/api/telemetry/embeddings", origin), { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` }, body: JSON.stringify(event), signal: AbortSignal.timeout(2000), redirect: "error" });
    if (!response.ok) console.warn("embeddings.telemetry.rejected", response.status);
  } catch { console.warn("embeddings.telemetry.unavailable"); }
}

type Settlement = { jobId: Id<"embeddingJobs">; contentHash: string; kind?: EmbeddingFailureKind; countAttempt: boolean; retryAfterMs?: number };

/** One bounded batch of the embedding queue. Scheduled by enqueues, by itself
 * (finishRun) and by the cron; never loops past one batch. */
export const run = internalAction({
  args: {},
  handler: async (ctx: ActionCtx) => {
    const startedAt = Date.now();
    const failures: Record<EmbeddingFailureKind, number> = { rateLimit: 0, auth: 0, timeout: 0, other: 0 };
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      const event = await ctx.runMutation(internal.embeddingQueue.finishRun, {
        startedAt, noKey: true, claimed: 0, embedded: 0, stale: 0, failures, deadLettered: 0, tokens: 0, holdUntil: startedAt + EMBEDDING_NO_KEY_RETRY_MS,
      });
      if (event) {
        console.warn(`embedding queue: OPENAI_API_KEY is not set in this Convex deployment; ${event.queueDepth} documents are waiting for search embeddings. Set it (npx convex env set OPENAI_API_KEY ...) and run embeddingQueue:kick.`);
        await emitEmbeddingTelemetry(event);
      }
      return null;
    }

    const claimed = await ctx.runMutation(internal.embeddingQueue.claim, { limit: EMBEDDING_BATCH_SIZE });
    const rate: RateLimitMemory = { ...claimed.rateLimit };
    const settlements: Settlement[] = [];
    let embedded = 0, stale = 0, tokens = 0, next = 0;
    let holdUntil: number | undefined, holdKind: EmbeddingFailureKind | undefined;

    const worker = async () => {
      while (next < claimed.jobs.length) {
        const job = claimed.jobs[next++];
        // A queue-wide hold (rate limit, auth) returns unstarted jobs untouched.
        if (holdUntil !== undefined) {
          settlements.push({ jobId: job.jobId, contentHash: job.contentHash, countAttempt: false, retryAfterMs: holdUntil - Date.now() });
          continue;
        }
        try {
          const loaded = await ctx.runQuery(internal.embeddingQueue.load, { jobId: job.jobId, contentHash: job.contentHash });
          if (loaded.status !== "ready") {
            // Deleted, changed or already embedded: nothing to send.
            await ctx.runMutation(internal.embeddingQueue.complete, { jobId: job.jobId, contentHash: job.contentHash });
            stale++;
            continue;
          }
          const jobTokens = countEmbeddingTokens(loaded.text);
          const now = Date.now();
          if (rate.resetAt !== undefined && rate.resetAt > now && rate.remaining !== undefined && rate.remaining < Math.max(jobTokens, RATE_LIMIT_FLOOR_TOKENS)) {
            holdUntil ??= rate.resetAt;
            holdKind ??= "rateLimit";
            settlements.push({ jobId: job.jobId, contentHash: job.contentHash, countAttempt: false, retryAfterMs: holdUntil - now });
            continue;
          }
          if (rate.remaining !== undefined) rate.remaining -= jobTokens;
          tokens += jobTokens;
          const embedding = await embedWithChunking(loaded.text, input => requestEmbeddings(apiKey, input, rate));
          const result = await ctx.runMutation(internal.embeddingQueue.complete, { jobId: job.jobId, contentHash: job.contentHash, embedding });
          // A result for content that changed meanwhile is dropped.
          if (result === "embedded") embedded++;
          else stale++;
        } catch (error) {
          const kind: EmbeddingFailureKind = error instanceof EmbeddingRequestError ? error.kind : "other";
          failures[kind]++;
          const queueWide = kind === "rateLimit" || kind === "auth";
          if (queueWide) {
            const wait = error instanceof EmbeddingRequestError && error.retryAfterMs !== undefined ? error.retryAfterMs : EMBEDDING_RATE_LIMIT_RETRY_MS;
            holdUntil = Math.max(holdUntil ?? 0, Date.now() + wait);
            holdKind = kind;
          }
          settlements.push({ jobId: job.jobId, contentHash: job.contentHash, kind, countAttempt: !queueWide, retryAfterMs: queueWide ? holdUntil! - Date.now() : undefined });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(EMBEDDING_CONCURRENCY, claimed.jobs.length) }, worker));

    let deadLettered = claimed.deadLettered;
    if (settlements.length) deadLettered += (await ctx.runMutation(internal.embeddingQueue.settle, { jobs: settlements.map(s => ({ ...s, retryAfterMs: s.retryAfterMs === undefined ? undefined : Math.max(0, s.retryAfterMs) })) })).deadLettered;
    if (holdKind === "auth") console.warn("embedding queue: OpenAI rejected the API key or the account has no quota; retrying in 15 minutes.");
    const event = await ctx.runMutation(internal.embeddingQueue.finishRun, {
      startedAt, claimed: claimed.jobs.length, embedded, stale, failures, deadLettered, tokens, holdUntil,
      rateLimit: rate.resetAt !== undefined ? { remaining: rate.remaining === undefined ? undefined : Math.max(0, rate.remaining), resetAt: rate.resetAt } : undefined,
    });
    if (event) await emitEmbeddingTelemetry(event);
    return null;
  },
});
