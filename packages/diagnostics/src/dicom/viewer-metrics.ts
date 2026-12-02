/**
 * What scrolling a DICOM stack felt like, measured the same way in the scroll
 * eval (`apps/app/scripts/dicom-scroll-eval.ts`) and in production telemetry.
 *
 * An *intent* is a slice the user asked for (wheel tick, arrow key, slider,
 * cine playback). It is *shown* when the viewport renders that slice, and
 * *skipped* when the user moved on before it ever rendered: fast wheel
 * scrolling over uncached slices skips them, so the reader never sees those
 * slices at all. The wait for a shown intent is intent-to-render time.
 * Requests and bytes come from Resource Timing for `/api/dicom/file`, so a
 * response served from the browser's HTTP cache counts as a cache hit.
 *
 * Nothing here identifies a patient, study or slice: only counts and times.
 */

export const DICOM_STALL_MS = 100;
const MAX_SAMPLES = 4_000;

export interface DicomViewerPerformanceSummary {
  /** Prefetch preset in use. */
  strategy: string;
  /** Coarse imaging class, such as CT or MR. */
  modality: string | null;
  stackSize: number;
  /** Stack selected to first slice rendered. */
  firstImageMs: number | null;
  intents: number;
  shown: number;
  skipped: number;
  /** Intents whose slice was already decoded when asked for. */
  instant: number;
  /** Shown intents that waited longer than DICOM_STALL_MS. */
  stalls: number;
  waitP50Ms: number;
  waitP95Ms: number;
  waitMaxMs: number;
  totalWaitMs: number;
  /** In-range slices decoded when the summary was taken. */
  cachedSlices: number;
  /** Stack selected to every slice cached; null if that never happened. */
  fullyCachedMs: number | null;
  requests: number;
  /** Bytes over the network (HTTP cache hits transfer none). */
  bytes: number;
  httpCacheHits: number;
  /** Time from stack selection to this summary. */
  durationMs: number;
}

export type DicomIntentSource = "wheel" | "key" | "slider" | "play" | "link";

export interface DicomViewerMetrics {
  intent: (index: number, cached: boolean, source: DicomIntentSource) => void;
  shown: (index: number) => void;
  firstImage: () => void;
  fullyCached: () => void;
  setCachedSlices: (count: number) => void;
  summary: () => DicomViewerPerformanceSummary;
  dispose: () => void;
}

export function percentile(values: readonly number[], fraction: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[rank]!;
}

interface MetricsOptions {
  strategy: string;
  modality: string | null;
  stackSize: number;
  now?: () => number;
  /** Observe `/api/dicom/file` resource entries; off in unit tests. */
  observeResources?: boolean;
}

export function createDicomViewerMetrics(options: MetricsOptions): DicomViewerMetrics {
  const now = options.now ?? (() => performance.now());
  const startedAt = now();
  let pending: { index: number; at: number } | null = null;
  let intents = 0;
  let shown = 0;
  let skipped = 0;
  let instant = 0;
  let stalls = 0;
  let totalWait = 0;
  const waits: number[] = [];
  let firstImageMs: number | null = null;
  let fullyCachedMs: number | null = null;
  let cachedSlices = 0;
  let requests = 0;
  let bytes = 0;
  let httpCacheHits = 0;

  let observer: PerformanceObserver | null = null;
  if (options.observeResources !== false && typeof PerformanceObserver !== "undefined") {
    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
          if (!entry.name.includes("/api/dicom/file")) continue;
          requests++;
          // transferSize is 0 for a cache hit, and also when the server sends
          // no Timing-Allow-Origin (same origin here, so it is always set).
          if (entry.transferSize === 0 && entry.decodedBodySize > 0) httpCacheHits++;
          else bytes += entry.transferSize || entry.encodedBodySize || 0;
        }
      });
      observer.observe({ type: "resource", buffered: false });
    } catch {
      observer = null;
    }
  }

  function record(wait: number) {
    shown++;
    totalWait += wait;
    if (wait > DICOM_STALL_MS) stalls++;
    if (waits.length < MAX_SAMPLES) waits.push(wait);
  }

  return {
    intent(index, cached, _source) {
      if (pending && pending.index === index) return;
      if (pending) skipped++;
      intents++;
      if (cached) instant++;
      pending = { index, at: now() };
    },
    shown(index) {
      if (!pending || pending.index !== index) return;
      record(Math.max(0, now() - pending.at));
      pending = null;
    },
    firstImage() {
      firstImageMs ??= Math.max(0, now() - startedAt);
    },
    fullyCached() {
      fullyCachedMs ??= Math.max(0, now() - startedAt);
    },
    setCachedSlices(count) {
      cachedSlices = count;
    },
    summary() {
      return {
        strategy: options.strategy,
        modality: options.modality,
        stackSize: options.stackSize,
        firstImageMs,
        intents,
        shown,
        // An intent still waiting when the summary is taken was not seen.
        skipped: skipped + (pending ? 1 : 0),
        instant,
        stalls,
        waitP50Ms: percentile(waits, 0.5),
        waitP95Ms: percentile(waits, 0.95),
        waitMaxMs: waits.length ? Math.max(...waits) : 0,
        totalWaitMs: totalWait,
        cachedSlices,
        fullyCachedMs,
        requests,
        bytes,
        httpCacheHits,
        durationMs: Math.max(0, now() - startedAt),
      };
    },
    dispose() {
      observer?.disconnect();
      observer = null;
    },
  };
}
