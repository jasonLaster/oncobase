import { describe, expect, test } from "bun:test";
import { createDicomViewerMetrics, percentile } from "./viewer-metrics.ts";

function clocked() {
  let time = 0;
  const metrics = createDicomViewerMetrics({
    strategy: "stack-8",
    modality: "CT",
    stackSize: 10,
    now: () => time,
    observeResources: false,
  });
  return { metrics, advance: (ms: number) => { time += ms; } };
}

describe("viewer metrics", () => {
  test("percentile uses nearest rank", () => {
    expect(percentile([], 0.5)).toBe(0);
    expect(percentile([5, 1, 3], 0.5)).toBe(3);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 100], 0.95)).toBe(100);
  });

  test("measures intent-to-render waits and stalls", () => {
    const { metrics, advance } = clocked();
    advance(300);
    metrics.firstImage();
    metrics.intent(1, true, "wheel");
    advance(5);
    metrics.shown(1);
    metrics.intent(2, false, "wheel");
    advance(250);
    metrics.shown(2);
    const summary = metrics.summary();
    expect(summary.firstImageMs).toBe(300);
    expect(summary).toMatchObject({ intents: 2, shown: 2, skipped: 0, instant: 1, stalls: 1, waitMaxMs: 250, totalWaitMs: 255 });
  });

  test("counts slices the user scrolled past before they rendered", () => {
    const { metrics, advance } = clocked();
    metrics.intent(1, false, "wheel");
    advance(10);
    metrics.intent(2, false, "wheel");
    advance(10);
    // A late render of an abandoned slice is not credited.
    metrics.shown(1);
    metrics.intent(3, false, "wheel");
    const summary = metrics.summary();
    expect(summary.intents).toBe(3);
    expect(summary.shown).toBe(0);
    // Two superseded plus the one still pending.
    expect(summary.skipped).toBe(3);
  });

  test("a repeated intent for the pending slice is one intent", () => {
    const { metrics } = clocked();
    metrics.intent(4, false, "key");
    metrics.intent(4, false, "key");
    expect(metrics.summary().intents).toBe(1);
  });
});
