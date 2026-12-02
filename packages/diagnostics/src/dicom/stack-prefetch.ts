import { safeLocalStorage } from "@oncobase/safe-storage";

/**
 * Slice prefetch for the DICOM stack viewer.
 *
 * Radiologists scroll a CT stack at 15-40 slices a second; production serves
 * each slice through an authenticated proxy at ~160 ms (p50) before transfer.
 * Loading only the requested slice therefore stalls on every step. The
 * scheduler keeps a bounded number of slice downloads in flight, ordered
 * outward from the slice being viewed and biased toward the scroll direction,
 * and re-orders (without cancelling in-flight work) every time the focus
 * moves. A slice the user asks for that is not cached jumps the queue, and no
 * new prefetch starts until it arrives, so interactive loads never compete with
 * speculative ones for bandwidth they did not already have.
 *
 * `apps/app/scripts/dicom-scroll-eval.ts` measures the presets below against a
 * production-shaped network model; see `apps/app/specs/dicom-viewer.md`.
 */

export const DICOM_PREFETCH_PRESET_NAMES = [
  "off",
  "neighbors-2",
  "window-16",
  "stack-4",
  "stack-8",
  "stack-16",
  "stack-8-ahead",
] as const;
export type DicomPrefetchPresetName = (typeof DICOM_PREFETCH_PRESET_NAMES)[number];

export interface DicomPrefetchPlan {
  name: DicomPrefetchPresetName;
  /** Concurrent prefetch downloads. The focused slice is always allowed one more. */
  concurrency: number;
  /** Slices on each side of the focus to keep warm; Infinity means the whole stack. */
  radius: number;
  /** Slices fetched in the scroll direction for each one fetched behind it. */
  ahead: number;
}

export const DICOM_PREFETCH_PRESETS: Record<DicomPrefetchPresetName, DicomPrefetchPlan> = {
  // Load only what is shown (the behaviour before prefetch existed).
  off: { name: "off", concurrency: 0, radius: 0, ahead: 1 },
  // The originally specified ±2 neighbours.
  "neighbors-2": { name: "neighbors-2", concurrency: 4, radius: 2, ahead: 1 },
  "window-16": { name: "window-16", concurrency: 6, radius: 16, ahead: 1 },
  "stack-4": { name: "stack-4", concurrency: 4, radius: Infinity, ahead: 1 },
  "stack-8": { name: "stack-8", concurrency: 8, radius: Infinity, ahead: 1 },
  "stack-16": { name: "stack-16", concurrency: 16, radius: Infinity, ahead: 1 },
  "stack-8-ahead": { name: "stack-8-ahead", concurrency: 8, radius: Infinity, ahead: 3 },
};

/**
 * Chosen from the scroll eval (see the spec): eight parallel requests keep up
 * with a 20 slice/s read on a 100 Mbps link; four fall behind; sixteen cache
 * the stack sooner but scroll no better, at twice the proxy load. A scroll
 * direction bias made no measurable difference.
 */
export const DEFAULT_DICOM_PREFETCH_PRESET: DicomPrefetchPresetName = "stack-8";

/** Whole-stack prefetch is skipped above these decoded sizes (a window is used instead). */
// Cornerstone also keeps each file's raw bytes beside its decoded pixels (~1.5x in all).
export const DICOM_WHOLE_STACK_MAX_BYTES = 768 * 2 ** 20;
export const DICOM_WHOLE_STACK_MAX_BYTES_TOUCH = 384 * 2 ** 20;

export const DICOM_PREFETCH_PARAM = "dicomPrefetch";
export const DICOM_PREFETCH_STORAGE_KEY = "oncobase:dicom-prefetch";

export function isDicomPrefetchPresetName(value: unknown): value is DicomPrefetchPresetName {
  return DICOM_PREFETCH_PRESET_NAMES.includes(value as DicomPrefetchPresetName);
}

export interface DicomPrefetchEnvironment {
  /** An explicit preset (URL parameter or saved override) wins over everything. */
  override?: string | null;
  saveData?: boolean;
  effectiveType?: string | null;
  /** navigator.deviceMemory, in GiB. */
  deviceMemory?: number | null;
  /** Estimated decoded bytes for the whole stack. */
  stackBytes?: number;
  /** Phones and tablets, which get a smaller memory allowance. */
  coarsePointer?: boolean;
}

/**
 * Pick a plan for this device and network. Whole-stack prefetch is the
 * default; Save-Data and slow cellular links keep a small window so a phone
 * on a metered plan never downloads hundreds of megabytes it may not view,
 * and low-memory devices keep a window so decoded slices cannot exhaust RAM.
 */
export function chooseDicomPrefetchPlan(environment: DicomPrefetchEnvironment = {}): DicomPrefetchPlan {
  if (isDicomPrefetchPresetName(environment.override)) {
    return DICOM_PREFETCH_PRESETS[environment.override];
  }
  if (environment.saveData || environment.effectiveType === "slow-2g" || environment.effectiveType === "2g") {
    return DICOM_PREFETCH_PRESETS["neighbors-2"];
  }
  if (environment.effectiveType === "3g") return DICOM_PREFETCH_PRESETS["window-16"];
  const memory = environment.deviceMemory ?? null;
  const stackBytes = environment.stackBytes;
  if (stackBytes !== undefined) {
    // Keep decoded pixels under roughly an eighth of reported device memory,
    // and under a fixed ceiling: a 1,778-slice MRI decodes to ~900 MB.
    const ceiling = environment.coarsePointer ? DICOM_WHOLE_STACK_MAX_BYTES_TOUCH : DICOM_WHOLE_STACK_MAX_BYTES;
    if (stackBytes > ceiling || (memory !== null && stackBytes > (memory * 2 ** 30) / 8)) {
      return DICOM_PREFETCH_PRESETS["window-16"];
    }
  }
  return DICOM_PREFETCH_PRESETS[DEFAULT_DICOM_PREFETCH_PRESET];
}

/** Read the device and network hints the browser exposes; all are optional. */
export function browserDicomPrefetchEnvironment(stackBytes?: number): DicomPrefetchEnvironment {
  if (typeof window === "undefined") return { stackBytes };
  const override = new URL(window.location.href).searchParams.get(DICOM_PREFETCH_PARAM)
    ?? safeLocalStorage.getItem(DICOM_PREFETCH_STORAGE_KEY);
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
    deviceMemory?: number;
  };
  return {
    override,
    saveData: nav.connection?.saveData === true,
    effectiveType: nav.connection?.effectiveType ?? null,
    deviceMemory: typeof nav.deviceMemory === "number" ? nav.deviceMemory : null,
    stackBytes,
    coarsePointer: window.matchMedia?.("(pointer: coarse)").matches ?? false,
  };
}

/**
 * Indices to fetch, nearest first, excluding nothing (callers skip cached
 * ones). The focus comes first. Within the radius, `ahead` slices in the scroll
 * direction alternate with one behind; once one side runs out the other
 * continues alone.
 */
export function prefetchOrder(
  count: number,
  focus: number,
  direction: 1 | -1,
  plan: Pick<DicomPrefetchPlan, "radius" | "ahead">,
): number[] {
  if (count <= 0) return [];
  const center = Math.max(0, Math.min(count - 1, focus));
  const order = [center];
  const ahead = Math.max(1, Math.floor(plan.ahead));
  const limit = Math.min(plan.radius, count);
  let forward = 1;
  let backward = 1;
  const inForward = () => forward <= limit && center + direction * forward >= 0 && center + direction * forward < count;
  const inBackward = () => backward <= limit && center - direction * backward >= 0 && center - direction * backward < count;
  while (inForward() || inBackward()) {
    for (let step = 0; step < ahead && inForward(); step++) {
      order.push(center + direction * forward);
      forward++;
    }
    if (inBackward()) {
      order.push(center - direction * backward);
      backward++;
    }
  }
  return order;
}

export interface DicomStackPrefetcherOptions {
  imageIds: readonly string[];
  plan: DicomPrefetchPlan;
  /** Load, decode and cache one image (Cornerstone `loadAndCacheImage`). */
  load: (imageId: string) => Promise<unknown>;
  /** True when the image is decoded in the cache, or already loading there. */
  isCached: (imageId: string) => boolean;
  /** Every in-range slice is cached. Called once per prefetcher. */
  onComplete?: () => void;
}

export interface DicomStackPrefetcher {
  /** The viewer moved to (or was asked for) `index`. */
  setFocus: (index: number) => void;
  stop: () => void;
  /** In-range slices that are cached, and the in-range total. */
  progress: () => { cached: number; total: number };
}

export function createDicomStackPrefetcher(options: DicomStackPrefetcherOptions): DicomStackPrefetcher {
  const { imageIds, plan, load, isCached, onComplete } = options;
  const count = imageIds.length;
  const inFlight = new Set<number>();
  const failed = new Set<number>();
  let focus = -1;
  let direction: 1 | -1 = 1;
  let order: number[] = [];
  let focusPending = false;
  let stopped = false;
  let completed = false;

  const cached = (index: number) => isCached(imageIds[index]!);
  const inRange = (index: number) => focus >= 0 && Math.abs(index - focus) <= plan.radius;

  function launch(index: number, isFocus: boolean) {
    inFlight.add(index);
    if (isFocus) focusPending = true;
    load(imageIds[index]!).then(
      () => undefined,
      () => { failed.add(index); },
    ).finally(() => {
      inFlight.delete(index);
      if (isFocus) focusPending = false;
      pump();
    });
  }

  function pump() {
    if (stopped) return;
    // The focused slice goes first and may exceed the concurrency cap: it is
    // what the user is waiting for.
    const target = order[0];
    if (target !== undefined && !inFlight.has(target) && !failed.has(target) && !cached(target)) {
      launch(target, true);
    }
    if (focusPending || plan.concurrency <= 0) return;
    for (const index of order) {
      if (inFlight.size >= plan.concurrency) return;
      if (inFlight.has(index) || failed.has(index) || cached(index)) continue;
      launch(index, false);
    }
    if (!completed && inFlight.size === 0 && order.length > 0 && order.every((index) => failed.has(index) || cached(index))) {
      // Complete only once every slice in the stack is reachable; a window plan
      // re-arms as the focus moves.
      if (plan.radius >= count) {
        completed = true;
        onComplete?.();
      }
    }
  }

  return {
    setFocus(index) {
      if (stopped || count === 0) return;
      const next = Math.max(0, Math.min(count - 1, index));
      if (focus >= 0 && next !== focus) direction = next > focus ? 1 : -1;
      if (next === focus && order.length) return;
      focus = next;
      order = prefetchOrder(count, focus, direction, plan);
      pump();
    },
    stop() {
      stopped = true;
      order = [];
    },
    progress() {
      let total = 0;
      let done = 0;
      for (let index = 0; index < count; index++) {
        if (!inRange(index)) continue;
        total++;
        if (cached(index)) done++;
      }
      return { cached: done, total };
    },
  };
}
