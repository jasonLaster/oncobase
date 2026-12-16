/**
 * Server-side embedding queue (W3, plans/2026-12-16-publish-scale.md).
 *
 * A publish no longer waits on OpenAI: every document write whose stored
 * embedding is not for its current content enqueues an `embeddingJobs` row in
 * the same transaction, and `embeddingWorker:run` embeds afterwards.
 *
 * Why a queue table instead of an index on `documents`: a document row carries
 * the body, the raw body and a 1536-float vector, and Convex reads and writes
 * whole rows. Retry bookkeeping (attempts, next attempt, lease, last failure)
 * on `documents` would rewrite that row on every retry, and scanning a
 * "pending" index would read bodies just to count. A job row is ~200 bytes,
 * so depth, age and dead-letter counts are cheap, and only a successful
 * embedding touches the document.
 *
 * Invariants:
 * - At most one job per document (`by_document`); re-enqueueing for new content
 *   replaces the job's hash and resets its attempts.
 * - A worker writes a vector only if the job and the document still carry the
 *   hash it embedded; anything else is dropped as stale.
 * - Exactly one worker chain is scheduled at a time (`embeddingQueueState`);
 *   each run handles one bounded batch and schedules the next itself. A
 *   one-minute cron starts the chain when work is waiting (and restarts it if
 *   a run died), so search lags a publish by up to about a minute plus the
 *   embedding time.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";

/** Jobs per worker run, and OpenAI requests in flight within a run. */
export const EMBEDDING_BATCH_SIZE = 32;
export const EMBEDDING_CONCURRENCY = 8;
/** A claimed job returns to the queue if its worker has not settled it by then.
 * Node actions run at most 10 minutes. */
export const EMBEDDING_LEASE_MS = 8 * 60_000;
/** How often the cron looks for queued work (crons.ts). Document writes do
 * not schedule the worker themselves: that would make every upsert read and
 * write one shared row, and an old CLI's inline `upsertEmbedding` gets this
 * long to land before the worker looks. */
export const EMBEDDING_POLL_INTERVAL_MINUTES = 1;
export const EMBEDDING_MAX_ATTEMPTS = 6;
/** Back-off for queue-wide conditions that retrying sooner cannot fix. */
export const EMBEDDING_NO_KEY_RETRY_MS = 15 * 60_000;
export const EMBEDDING_AUTH_RETRY_MS = 15 * 60_000;
export const EMBEDDING_RATE_LIMIT_RETRY_MS = 20_000;
/** Counting more rows than this per stats read is not worth the reads. */
export const EMBEDDING_STATS_CAP = 5_000;
const RECLAIM_BATCH = 64;

type JobState = Doc<"embeddingJobs">["state"];

/** Exponential back-off with jitter for a document's own failures. */
export function embeddingRetryDelayMs(attempts: number, random = Math.random()) {
  const base = Math.min(30 * 60_000, 30_000 * 2 ** Math.max(0, attempts - 1));
  return base + Math.floor(random * base * 0.2);
}

export async function embeddingWorkerState(ctx: QueryCtx | MutationCtx) {
  // eslint-disable-next-line no-restricted-syntax -- One worker serves every site: the OpenAI key and its rate limit are deployment-wide.
  return ctx.db.query("embeddingQueueState").withIndex("by_key", q => q.eq("key", "worker")).first();
}

/** Schedule the worker unless a run is already scheduled or running. */
export async function wakeEmbeddingWorker(ctx: MutationCtx, delayMs = 0, force = false) {
  const now = Date.now();
  const state = await embeddingWorkerState(ctx);
  if (!force && state?.scheduledFor !== undefined && state.scheduledFor + EMBEDDING_LEASE_MS > now) return false;
  await scheduleEmbeddingWorker(ctx, state, now + delayMs);
  return true;
}

export async function scheduleEmbeddingWorker(ctx: MutationCtx, state: Doc<"embeddingQueueState"> | null, at: number | undefined) {
  const now = Date.now();
  if (at !== undefined) await ctx.scheduler.runAt(Math.max(now, at), internal.embeddingWorker.run, {});
  const scheduledFor = at === undefined ? undefined : Math.max(now, at);
  if (state) await ctx.db.patch(state._id, { scheduledFor });
  else await ctx.db.insert("embeddingQueueState", { key: "worker", scheduledFor });
}

async function jobForDocument(ctx: QueryCtx | MutationCtx, documentId: Id<"documents">) {
  // eslint-disable-next-line no-restricted-syntax -- Keyed by a document id the caller already resolved within its site.
  return ctx.db.query("embeddingJobs").withIndex("by_document", q => q.eq("documentId", documentId)).first();
}

/**
 * Call in the transaction that writes a document, with its state after the
 * write. Enqueues it when its stored embedding is not for its current content,
 * and drops a queued job that no longer applies. Idempotent.
 */
export async function enqueueEmbedding(
  ctx: MutationCtx,
  doc: { _id: Id<"documents">; siteId?: Id<"sites">; contentHash?: string; embeddingHash?: string; deletedAt?: number },
) {
  const existing = await jobForDocument(ctx, doc._id);
  if (!doc.siteId || !doc.contentHash || doc.deletedAt !== undefined || doc.embeddingHash === doc.contentHash) {
    if (existing) await ctx.db.delete(existing._id);
    return false;
  }
  // Already queued, running or dead-lettered for this exact content.
  if (existing?.contentHash === doc.contentHash) return false;
  const now = Date.now();
  const job = { documentId: doc._id, siteId: doc.siteId, contentHash: doc.contentHash, state: "pending" as JobState, attempts: 0, enqueuedAt: now, runAt: now };
  if (existing) await ctx.db.replace(existing._id, job);
  else await ctx.db.insert("embeddingJobs", job);
  return true;
}

/** A vector for `contentHash` was written outside the queue (an older CLI
 * embeds before upload): its job, if for the same content, is done. */
export async function clearEmbeddingJob(ctx: MutationCtx, documentId: Id<"documents">, contentHash: string | undefined) {
  const existing = await jobForDocument(ctx, documentId);
  if (existing && contentHash !== undefined && existing.contentHash === contentHash) await ctx.db.delete(existing._id);
}

/** Running jobs whose worker died go back to pending; the lost run counts as
 * a timed-out attempt. */
export async function reclaimExpiredEmbeddingJobs(ctx: MutationCtx, now = Date.now()) {
  // eslint-disable-next-line no-restricted-syntax -- Deployment-wide queue maintenance; lease expiry, not tenant, selects rows.
  const expired = await ctx.db.query("embeddingJobs").withIndex("by_state_runAt", q => q.eq("state", "running").lt("runAt", now)).take(RECLAIM_BATCH);
  let deadLettered = 0;
  for (const job of expired) {
    const attempts = job.attempts + 1;
    if (attempts >= EMBEDDING_MAX_ATTEMPTS) deadLettered++;
    await ctx.db.patch(job._id, attempts >= EMBEDDING_MAX_ATTEMPTS
      ? { state: "dead", attempts, lastError: "timeout", runAt: now }
      : { state: "pending", attempts, lastError: "timeout", runAt: now });
  }
  return { reclaimed: expired.length, deadLettered };
}

export type EmbeddingQueueStats = { pending: number; running: number; dead: number; capped: boolean; oldestPendingAgeMs: number };

/** Depth, age and dead-letter counts, optionally for one site. Counts stop at
 * EMBEDDING_STATS_CAP per state (`capped`). */
export async function embeddingQueueStats(ctx: QueryCtx | MutationCtx, siteId?: Id<"sites">, now = Date.now()): Promise<EmbeddingQueueStats> {
  const rows = async (state: JobState) => {
    // eslint-disable-next-line no-restricted-syntax -- Deployment-wide queue counts; filtered to one site below when asked.
    const all = await ctx.db.query("embeddingJobs").withIndex("by_state_enqueued", q => q.eq("state", state)).take(EMBEDDING_STATS_CAP);
    return { capped: all.length === EMBEDDING_STATS_CAP, rows: siteId ? all.filter(job => job.siteId === siteId) : all };
  };
  const [pending, running, dead] = await Promise.all([rows("pending"), rows("running"), rows("dead")]);
  // by_state_enqueued is ordered by age, so the first matching row is the oldest.
  const oldest = Math.min(pending.rows[0]?.enqueuedAt ?? now, running.rows[0]?.enqueuedAt ?? now);
  return {
    pending: pending.rows.length, running: running.rows.length, dead: dead.rows.length,
    capped: pending.capped || running.capped || dead.capped,
    oldestPendingAgeMs: Math.max(0, now - oldest),
  };
}
