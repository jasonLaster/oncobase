import { describe, expect, test } from "bun:test";
import {
  chooseDicomPrefetchPlan,
  createDicomStackPrefetcher,
  DEFAULT_DICOM_PREFETCH_PRESET,
  DICOM_PREFETCH_PRESETS,
  prefetchOrder,
} from "./stack-prefetch.ts";

describe("prefetchOrder", () => {
  test("starts at the focus and alternates outward", () => {
    expect(prefetchOrder(7, 3, 1, { radius: Infinity, ahead: 1 })).toEqual([3, 4, 2, 5, 1, 6, 0]);
  });

  test("biases toward the scroll direction", () => {
    expect(prefetchOrder(10, 4, 1, { radius: Infinity, ahead: 3 })).toEqual([4, 5, 6, 7, 3, 8, 9, 2, 1, 0]);
    expect(prefetchOrder(10, 4, -1, { radius: Infinity, ahead: 3 })).toEqual([4, 3, 2, 1, 5, 0, 6, 7, 8, 9]);
  });

  test("respects the radius and stack edges", () => {
    expect(prefetchOrder(100, 0, 1, { radius: 2, ahead: 1 })).toEqual([0, 1, 2]);
    expect(prefetchOrder(5, 9, 1, { radius: 1, ahead: 1 })).toEqual([4, 3]);
    expect(prefetchOrder(0, 0, 1, { radius: 1, ahead: 1 })).toEqual([]);
  });

  test("covers every slice exactly once for a whole-stack plan", () => {
    const order = prefetchOrder(568, 284, -1, { radius: Infinity, ahead: 3 });
    expect(order.length).toBe(568);
    expect(new Set(order).size).toBe(568);
  });
});

describe("chooseDicomPrefetchPlan", () => {
  test("defaults to the measured winner", () => {
    expect(chooseDicomPrefetchPlan().name).toBe(DEFAULT_DICOM_PREFETCH_PRESET);
  });

  test("an explicit override wins, an unknown one is ignored", () => {
    expect(chooseDicomPrefetchPlan({ override: "off", saveData: true }).name).toBe("off");
    expect(chooseDicomPrefetchPlan({ override: "bogus" }).name).toBe(DEFAULT_DICOM_PREFETCH_PRESET);
  });

  test("keeps a small window on metered, slow or low-memory devices", () => {
    expect(chooseDicomPrefetchPlan({ saveData: true }).name).toBe("neighbors-2");
    expect(chooseDicomPrefetchPlan({ effectiveType: "2g" }).name).toBe("neighbors-2");
    expect(chooseDicomPrefetchPlan({ effectiveType: "3g" }).name).toBe("window-16");
    // 568 CT slices decode to ~300 MB: too much for a 2 GB phone, fine for 8 GB.
    const stackBytes = 568 * 512 * 512 * 2;
    expect(chooseDicomPrefetchPlan({ deviceMemory: 2, stackBytes }).name).toBe("window-16");
    expect(chooseDicomPrefetchPlan({ deviceMemory: 8, stackBytes }).name).toBe(DEFAULT_DICOM_PREFETCH_PRESET);
  });

  test("caps whole-stack prefetch for very large stacks, lower on touch devices", () => {
    const lung = 568 * 512 * 512 * 2;
    const breastMri = 1778 * 512 * 512 * 2;
    expect(chooseDicomPrefetchPlan({ stackBytes: lung }).name).toBe(DEFAULT_DICOM_PREFETCH_PRESET);
    expect(chooseDicomPrefetchPlan({ stackBytes: lung, coarsePointer: true }).name).toBe(DEFAULT_DICOM_PREFETCH_PRESET);
    expect(chooseDicomPrefetchPlan({ stackBytes: breastMri }).name).toBe("window-16");
    expect(chooseDicomPrefetchPlan({ stackBytes: 500 * 2 ** 20, coarsePointer: true }).name).toBe("window-16");
  });
});

function harness(count: number, plan = DICOM_PREFETCH_PRESETS["stack-4"]) {
  const imageIds = Array.from({ length: count }, (_, index) => `id-${index}`);
  const cached = new Set<string>();
  const pending = new Map<string, () => void>();
  const started: number[] = [];
  let completed = 0;
  const prefetcher = createDicomStackPrefetcher({
    imageIds,
    plan,
    isCached: (imageId) => cached.has(imageId) || pending.has(imageId),
    load: (imageId) => {
      started.push(imageIds.indexOf(imageId));
      return new Promise<void>((resolve) => {
        pending.set(imageId, () => {
          pending.delete(imageId);
          cached.add(imageId);
          resolve();
        });
      });
    },
    onComplete: () => { completed++; },
  });
  const finish = async (index: number) => {
    pending.get(imageIds[index]!)?.();
    // Let the finally() handler pump the queue.
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { prefetcher, started, pending, cached, imageIds, finish, completed: () => completed };
}

describe("createDicomStackPrefetcher", () => {
  test("loads the focus alone first, then fills the concurrency budget", async () => {
    const { prefetcher, started, finish } = harness(20);
    prefetcher.setFocus(10);
    expect(started).toEqual([10]);
    await finish(10);
    expect(started).toEqual([10, 11, 9, 12, 8]);
  });

  test("a new uncached focus jumps the queue and pauses new prefetches", async () => {
    const { prefetcher, started, finish } = harness(40);
    prefetcher.setFocus(10);
    await finish(10);
    // Four prefetches in flight; the user jumps far away.
    prefetcher.setFocus(30);
    expect(started.at(-1)).toBe(30);
    const before = started.length;
    await finish(11);
    // The focus is still loading, so the freed slot stays idle.
    expect(started.length).toBe(before);
    await finish(30);
    // Direction is now forward from 30.
    expect(started.slice(before)).toContain(31);
  });

  test("never requests a slice twice and reports completion once", async () => {
    const { prefetcher, started, finish, completed, pending } = harness(12);
    prefetcher.setFocus(0);
    for (let guard = 0; guard < 100 && (pending.size || completed() === 0); guard++) {
      const next = [...pending.keys()][0];
      if (!next) break;
      await finish(Number(next.slice(3)));
    }
    expect(new Set(started).size).toBe(started.length);
    expect(started.length).toBe(12);
    expect(completed()).toBe(1);
    expect(prefetcher.progress()).toEqual({ cached: 12, total: 12 });
  });

  test("the off plan loads only the focus", async () => {
    const { prefetcher, started, finish } = harness(10, DICOM_PREFETCH_PRESETS.off);
    prefetcher.setFocus(5);
    await finish(5);
    expect(started).toEqual([5]);
  });

  test("stop halts further loads", async () => {
    const { prefetcher, started, finish } = harness(10);
    prefetcher.setFocus(0);
    prefetcher.stop();
    await finish(0);
    expect(started).toEqual([0]);
  });
});
