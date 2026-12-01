import { describe, expect, test } from "bun:test";
import { BytePacer, classifyPublishError, PublisherHttpError, retryTransientPublish } from "./publish-retry";
import { RetryCooldown } from "./rate-limit";

const http = (status: number, message: string) => new PublisherHttpError(status, `${status} document: ${message}`);
const timeout = () => Object.assign(new Error("The operation timed out."), { name: "TimeoutError" });

describe("classifyPublishError", () => {
  test("retries Convex write pressure, overload, timeouts and network failures", () => {
    expect(classifyPublishError(http(500, "[CONVEX M(documents:upsert)] TooManyWrites: too many writes"))).toEqual({ kind: "tooManyWrites", transient: true });
    expect(classifyPublishError(http(500, "Documents read from or written to the \"documents\" table changed while this mutation was being run"))).toEqual({ kind: "conflict", transient: true });
    expect(classifyPublishError(http(503, "Service Unavailable"))).toEqual({ kind: "overloaded", transient: true });
    expect(classifyPublishError(http(500, "Server Error"))).toEqual({ kind: "other", transient: true });
    expect(classifyPublishError(timeout())).toEqual({ kind: "timeout", transient: true });
    expect(classifyPublishError(new TypeError("fetch failed"))).toEqual({ kind: "network", transient: true });
  });

  test("never retries a request the server refused on purpose", () => {
    expect(classifyPublishError(http(409, "Publish conflict: run lease expired")).transient).toBe(false);
    expect(classifyPublishError(http(500, "Publish conflict: run does not own the lock")).transient).toBe(false);
    expect(classifyPublishError(http(400, "Source content does not match hash/version")).transient).toBe(false);
    expect(classifyPublishError(new Error("Asset changed after planning")).transient).toBe(false);
  });
});

describe("retryTransientPublish", () => {
  test("retries a transient failure and returns the eventual result", async () => {
    let calls = 0;
    const messages: string[] = [];
    const result = await retryTransientPublish(async () => {
      if (++calls < 3) throw http(500, "TooManyWrites");
      return "ok";
    }, { cooldown: new RetryCooldown(), baseDelayMs: 1, label: "document upload", onRetry: m => messages.push(m) });
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toContain("retry 1/4");
  });

  test("throws a permanent failure at once", async () => {
    let calls = 0;
    const failure = http(409, "Publish conflict: run lease expired");
    await expect(retryTransientPublish(async () => { calls++; throw failure; }, { cooldown: new RetryCooldown(), baseDelayMs: 1, label: "x" })).rejects.toBe(failure);
    expect(calls).toBe(1);
  });

  test("gives up after maxAttempts", async () => {
    let calls = 0;
    await expect(retryTransientPublish(async () => { calls++; throw http(503, "busy"); }, { cooldown: new RetryCooldown(), baseDelayMs: 1, maxAttempts: 3, label: "x" })).rejects.toThrow("503");
    expect(calls).toBe(3);
  });

  test("one worker's failure makes the other workers wait too", async () => {
    const cooldown = new RetryCooldown();
    let failed = false;
    const started: number[] = [];
    const origin = Date.now();
    await Promise.all([
      retryTransientPublish(async () => { if (!failed) { failed = true; throw http(500, "TooManyWrites"); } }, { cooldown, baseDelayMs: 40, label: "a" }),
      (async () => {
        await new Promise(resolve => setTimeout(resolve, 5));
        await retryTransientPublish(async () => { started.push(Date.now() - origin); }, { cooldown, baseDelayMs: 40, label: "b" });
      })(),
    ]);
    expect(started[0]).toBeGreaterThanOrEqual(35);
  });
});

describe("BytePacer", () => {
  test("lets a burst through, then holds the steady rate", () => {
    let now = 0;
    const pacer = new BytePacer(1000, 2000, () => now);
    expect(pacer.reserve(1000)).toBe(0);
    expect(pacer.reserve(1000)).toBe(0);
    expect(pacer.reserve(1000)).toBe(0); // starts as the burst runs out
    expect(pacer.reserve(1000)).toBe(1000);
    now = 10_000; // idle time refills the burst
    expect(pacer.reserve(2000)).toBe(0);
  });
});
