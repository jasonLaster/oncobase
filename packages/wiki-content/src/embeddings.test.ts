import { expect, test } from "bun:test";
import { parseRateLimitDuration, readEmbeddingRateLimit, retryAfterMs } from "./embeddings";

test("OpenAI token rate-limit headers parse into numbers and durations", () => {
  expect(parseRateLimitDuration("6m0s")).toBe(360_000);
  expect(parseRateLimitDuration("1.5s")).toBe(1500);
  expect(parseRateLimitDuration("20ms")).toBe(20);
  expect(parseRateLimitDuration("2")).toBe(2000);
  expect(parseRateLimitDuration("soon")).toBeUndefined();
  const headers = new Headers({ "x-ratelimit-limit-tokens": "5000000", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "1m30s" });
  expect(readEmbeddingRateLimit(headers)).toEqual({ limit: 5_000_000, remaining: 0, resetMs: 90_000 });
  expect(readEmbeddingRateLimit(new Headers())).toEqual({});
  expect(retryAfterMs(new Headers({ "retry-after-ms": "250", "retry-after": "9" }))).toBe(250);
  expect(retryAfterMs(new Headers({ "retry-after": "9" }))).toBe(9000);
  expect(retryAfterMs(headers)).toBe(90_000);
});
