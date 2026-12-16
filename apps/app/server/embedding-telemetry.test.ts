import { expect, test } from "bun:test";
import { parseEmbeddingTelemetry } from "../shared/embedding-telemetry";
import { handleEmbeddingTelemetry } from "./embedding-telemetry";
import { matchRawApiRoute } from "./api-routes";

const event = () => ({ version: 1, startedAt: Date.now() - 500, durationMs: 400, outcome: "partial", claimed: 4, embedded: 2, stale: 1, deadLettered: 0, tokens: 9000,
  failures: { rateLimit: 0, auth: 0, timeout: 1, other: 0 }, queueDepth: 3, oldestPendingAgeMs: 12_000, deadLetterDepth: 1, nextRunInMs: 30_000 });

test("embedding relay keeps counts only and rejects unknown outcomes and bad counts", () => {
  const parsed = parseEmbeddingTelemetry({ ...event(), slug: "PRIVATE", error: "PRIVATE", failures: { ...event().failures, PRIVATE: 1 } });
  expect(JSON.stringify(parsed)).not.toContain("PRIVATE");
  expect(parsed).toMatchObject({ outcome: "partial", embedded: 2, failures: { timeout: 1 }, nextRunInMs: 30_000 });
  expect(parseEmbeddingTelemetry({ ...event(), outcome: "PRIVATE error" })).toBeNull();
  expect(parseEmbeddingTelemetry({ ...event(), embedded: -1 })).toBeNull();
  expect(parseEmbeddingTelemetry({ ...event(), failures: { rateLimit: 0 } })).toBeNull();
  expect(parseEmbeddingTelemetry({ ...event(), startedAt: 0 })).toBeNull();
});

test("embedding relay is a raw route that requires the service secret", async () => {
  expect(matchRawApiRoute("/api/telemetry/embeddings")?.path).toBe("/api/telemetry/embeddings");
  const saved = process.env.WIKI_PREFETCH_SECRET;
  process.env.WIKI_PREFETCH_SECRET = "synthetic-telemetry-secret-0000000000000";
  const post = (authorization: string, body: unknown) => handleEmbeddingTelemetry(new Request("https://wiki.example/api/telemetry/embeddings", {
    method: "POST", headers: { authorization, "Content-Type": "application/json" }, body: JSON.stringify(body) }));
  const logs: string[] = [];
  const info = console.info;
  console.info = (...args: unknown[]) => { logs.push(args.join(" ")); };
  try {
    expect((await post("Bearer wrong", event())).status).toBe(401);
    expect((await post(`Bearer ${process.env.WIKI_PREFETCH_SECRET}`, { ...event(), outcome: "nope" })).status).toBe(400);
    expect((await post(`Bearer ${process.env.WIKI_PREFETCH_SECRET}`, event())).status).toBe(204);
    expect(logs.find(line => line.startsWith("oncobase.embeddings"))).toContain('"embedded":2');
  } finally {
    console.info = info;
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET; else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});
