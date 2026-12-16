import { timingSafeEqual } from "node:crypto";
import { parseEmbeddingTelemetry } from "../shared/embedding-telemetry";
import { boundedJson } from "./reader-telemetry";
import { recordRemoteSpan } from "./backend-tracing";

/** Relay for Convex embedding-queue batches (convex/embeddingWorker.ts), the
 * sibling of /api/telemetry/manifest with the same service secret. Counts only. */
export async function handleEmbeddingTelemetry(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (request.method !== "POST") return new Response(null, { status: 405, headers });
  const expected = process.env.WIKI_PREFETCH_SECRET;
  const supplied = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  if (!expected || expected.length < 32 || Buffer.byteLength(supplied) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return new Response(null, { status: 401, headers });
  try {
    const event = parseEmbeddingTelemetry(await boundedJson(request));
    if (!event) return new Response(null, { status: 400, headers });
    const attributes: Record<string, string | number | boolean> = {
      "telemetry.source": "convex", "embeddings.outcome": event.outcome, "embeddings.claimed": event.claimed, "embeddings.embedded": event.embedded,
      "embeddings.stale": event.stale, "embeddings.dead_lettered": event.deadLettered, "embeddings.tokens": event.tokens,
      "embeddings.queue_depth": event.queueDepth, "embeddings.oldest_pending_age_ms": event.oldestPendingAgeMs, "embeddings.dead_letter_depth": event.deadLetterDepth,
      ...(event.depthCapped ? { "embeddings.depth_capped": true } : {}),
      ...(event.nextRunInMs !== undefined ? { "embeddings.next_run_in_ms": event.nextRunInMs } : {}),
    };
    for (const [kind, count] of Object.entries(event.failures)) attributes[`embeddings.failures.${kind}`] = count;
    const failed = event.outcome === "failed" || event.outcome === "auth" || event.outcome === "no-key";
    recordRemoteSpan("embeddings.batch", event.startedAt, event.durationMs, attributes, failed);
    console.info("oncobase.embeddings", JSON.stringify(event));
    return new Response(null, { status: 204, headers });
  } catch { return new Response(null, { status: 400, headers }); }
}
