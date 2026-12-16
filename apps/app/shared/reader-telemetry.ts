export const READER_PHASES = ["identity-start", "identity-ready", "identity-error", "storage-ready", "reader-live-handoff", "store-existing-leader", "store-new-leader", "store-timeout", "store-boot-enter", "store-boot-complete", "snapshot-dismiss", "reader-ready", "sync-idle", "sync-syncing", "sync-ready", "sync-offline", "sync-error", "request-session", "request-manifest", "request-pages", "request-prefetch",
  // Document request to first byte; LCP; worst interaction; blocking time before LCP.
  "nav-document", "vital-lcp", "vital-inp", "vital-tbt",
  // In-app navigation to rendered body (cached: body already local); search latency.
  "route-render", "search-text", "search-ai",
  // An error boundary caught a render error (scope only; never the message).
  "render-error-root", "render-error-route", "render-error-body", "render-error-comments",
  // Browser boot, as time since navigation: first module evaluated, entry body
  // reached render, first React commit, WikiViteRoot and LiveStoreRoot modules evaluated.
  "boot-script", "boot-entry", "boot-react-commit", "boot-reader-module", "boot-store-module",
  // LiveStore boot observed from app code (no library patches): workers constructed
  // (the dedicated worker only exists once this tab holds the leader lock), the
  // worker script evaluating, the worker's wasm load + OPFS open and a state-db
  // recreate, and the main thread's whole adapter boot through snapshot import
  // (the last three with real durations, from the library's own measures).
  "store-shared-worker-created", "store-worker-created", "store-worker-script", "store-worker-db-open", "store-worker-recreate", "store-adapter",
  // The guarded OPFS fast-path read (directory scans + two full reads), with its path.
  "store-fast-path",
  // Resource timing per fixed boot category (never URLs): offsetMs = fetch start
  // since navigation, duration = first start to last response end, bytes = transfer size.
  "resource-entry", "resource-reader", "resource-css", "resource-worker", "resource-shared-worker", "resource-wasm",
  // A cached presentation met a different verified identity: duration = wait from
  // identity to the visible store swap, offsetMs = swap since navigation, outcome below.
  "session-handoff",
  // A WebMCP tool call from an in-browser AI agent: duration, result bytes, tool below.
  "webmcp-call",
  // The reader runs without its persistent store; reason = the storage probe's answer or the timed-out boot milestone.
  "store-fallback",
  // DICOM viewer, one set per stack viewed (sent when the stack is left or the page hidden):
  // first-image = stack selected to first slice rendered (count = stack size);
  // scroll = slice navigation (count = slices asked for, duration = total wait, with p50/p95/max wait, stalls, skipped, instant);
  // prefetch = background loading (duration = time to cache the whole stack, or time on the stack when cached = false;
  // count = slices cached, bytes = network bytes, hits = HTTP cache hits, requests = file requests).
  "dicom-first-image", "dicom-scroll", "dicom-prefetch",
  // One chunked-manifest sync (W1), from the root to the last commit: bytes = root + chunk bytes,
  // count = chunks fetched, requests = chunk requests, hits = batches committed, maxMs = time in
  // store commits, stalls = attempts that hit a missing or mismatched chunk, cached = warm (the
  // store held chunks), reason = the fallback to the legacy manifest, if any.
  "manifest-sync"] as const;
export type ReaderPhase = typeof READER_PHASES[number];
/** Fixed failure classes for store-timeout (furthest boot milestone reached) and sync-error (source-kind). */
export const READER_REASONS = ["adapter", "lock-wait", "follower", "worker-boot", "leader-boot", "store-create", "temporary",
  // storage-ready / store-fallback: what the storage probe answered (persistent, no OPFS, denied, timed out, diagnostic request).
  "storage-opfs", "storage-unsupported", "storage-denied", "storage-timeout", "storage-diagnostic", "storage-web-storage-blocked",
  "auth",
  // manifest-sync: why a chunked sync fell back to the legacy manifest.
  "chunk-missing", "chunk-mismatch",
  ...(["manifest", "body"] as const).flatMap(source => (["timeout", "network", "http4xx", "http5xx", "other"] as const).map(kind => `${source}-${kind}` as const))] as const;
export type ReaderReason = typeof READER_REASONS[number];
/** session-handoff outcomes: the public page stayed until the session store held the route,
 * the wait hit its deadline, sync failed first, or the identity change required a remount. */
export const READER_HANDOFF_OUTCOMES = ["kept-mounted", "timeout", "sync-error", "remount-required"] as const;
export type ReaderHandoffOutcome = typeof READER_HANDOFF_OUTCOMES[number];
/** How the store got its initial SQLite image: read locally (fast), from the
 * leader because no local state exists (leader), from the leader because the
 * guard rejected the local image (fallback-*), or a tab-local temporary store. */
export const READER_STORE_PATHS = ["fast", "leader", "fallback-journal", "fallback-changed", "fallback-invalid", "fallback-error", "memory"] as const;
export type ReaderStorePath = typeof READER_STORE_PATHS[number];
/** WebMCP tools the reader and education pages register (src/webmcp, src/education). */
export const READER_WEBMCP_TOOLS = ["search_wiki", "read_page", "get_related_pages", "browse", "list_tags", "get_pages_by_tag", "list_source_files", "recent_pages",
  "get_current_view", "open_page", "show_passage", "open_search", "open_tag", "open_source_file", "ask_wiki_chat", "list_comments",
  "search_education", "read_section", "lesson_sections", "list_lessons", "ask_tutor", "read_docs"] as const;
export type ReaderWebMcpTool = typeof READER_WEBMCP_TOOLS[number];
/** DICOM prefetch presets (packages/diagnostics/src/dicom/stack-prefetch.ts). */
export const READER_DICOM_STRATEGIES = ["off", "neighbors-2", "window-16", "stack-4", "stack-8", "stack-16", "stack-8-ahead"] as const;
export type ReaderDicomStrategy = typeof READER_DICOM_STRATEGIES[number];
/** Imaging modality classes; anything else is reported as "other". */
export const READER_DICOM_MODALITIES = ["CT", "MR", "US", "PT", "NM", "CR", "DX", "MG", "XA", "other"] as const;
export type ReaderDicomModality = typeof READER_DICOM_MODALITIES[number];
export function readerDicomModality(value: string | null | undefined): ReaderDicomModality {
  const upper = value?.trim().toUpperCase();
  return READER_DICOM_MODALITIES.find(modality => modality === upper) ?? "other";
}
/** serverMs/serverTraceId come from the response's Server-Timing `app` and `trace` entries. */
export type ReaderSpan = { name: ReaderPhase; start: number; duration: number; status: number; rpcMs?: number; serverMs?: number; serverTraceId?: string; partial?: boolean; cached?: boolean;
  reason?: ReaderReason; outcome?: ReaderHandoffOutcome; offsetMs?: number; bytes?: number; count?: number; path?: ReaderStorePath; tool?: ReaderWebMcpTool;
  strategy?: ReaderDicomStrategy; modality?: ReaderDicomModality; p50Ms?: number; p95Ms?: number; maxMs?: number; stalls?: number; skipped?: number; instant?: number; hits?: number; requests?: number };
const bounded = (value: unknown, max: number) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;

// Coarse page-level classes, the same for every span of a page view. They exist
// to split percentiles (phone vs desktop, cold vs cached, people vs automation);
// none identifies a browser, a person or a page.
export const READER_VIEWPORTS = ["narrow", "medium", "wide"] as const;
export const READER_INPUTS = ["touch", "pointer"] as const;
export const READER_CPUS = ["low", "mid", "high"] as const;
export const READER_CONNECTIONS = ["slow-2g", "2g", "3g", "4g"] as const;
export const READER_ROUTE_TYPES = ["wiki", "landing", "sign-in", "search", "chat", "admin", "diagnostics", "comments", "tags", "tools", "education", "share", "other"] as const;
/** What the first paint came from: the saved local snapshot, the page data inlined in the document, or the network. */
export const READER_STARTUPS = ["snapshot", "bootstrap", "network"] as const;
export type ReaderRouteType = typeof READER_ROUTE_TYPES[number];
export type ReaderStartup = typeof READER_STARTUPS[number];
export type ReaderContext = {
  /** Browser automation (`navigator.webdriver`): end-to-end tests and other scripted traffic. */
  synthetic?: boolean; viewport?: typeof READER_VIEWPORTS[number]; input?: typeof READER_INPUTS[number]; cpu?: typeof READER_CPUS[number];
  connection?: typeof READER_CONNECTIONS[number]; route?: ReaderRouteType; startup?: ReaderStartup;
};
export type ReaderBatch = { version: 1; traceId: string; spans: ReaderSpan[]; dropped: number; context?: ReaderContext };

/** Route family of the first document, from the top-level app and the first path segment only. */
export function readerRouteType(rootRoute: string, pathname: string): ReaderRouteType {
  if (rootRoute === "login") return pathname === "/" ? "landing" : "sign-in";
  if (rootRoute === "sign-in" || rootRoute === "password") return "sign-in";
  if (rootRoute === "education" || rootRoute === "share") return rootRoute;
  if (rootRoute === "pathology" || rootRoute === "pdf" || rootRoute === "dicom") return "tools";
  if (rootRoute !== "reader") return "other";
  const segment = pathname.split("/")[1] ?? "";
  return (["search", "chat", "admin", "diagnostics", "comments", "tags", "tools"] as const).find(name => name === segment) ?? "wiki";
}

function parseReaderContext(value: unknown): ReaderContext | undefined {
  if (!value || typeof value !== "object") return undefined;
  const item = value as Record<string, unknown>;
  const pick = <T extends string>(allowed: readonly T[], candidate: unknown) => allowed.includes(candidate as T) ? candidate as T : undefined;
  const context: ReaderContext = {
    ...(item.synthetic === true ? { synthetic: true } : {}),
    viewport: pick(READER_VIEWPORTS, item.viewport), input: pick(READER_INPUTS, item.input), cpu: pick(READER_CPUS, item.cpu),
    connection: pick(READER_CONNECTIONS, item.connection), route: pick(READER_ROUTE_TYPES, item.route), startup: pick(READER_STARTUPS, item.startup),
  };
  for (const key of Object.keys(context) as Array<keyof ReaderContext>) if (context[key] === undefined) delete context[key];
  return Object.keys(context).length ? context : undefined;
}

/** A browser clock may run ahead by this much. */
const MAX_FUTURE_SKEW_MS = 600_000;
/** Vitals are measured from navigation and sent when the page is first hidden,
 * which can be hours later. A ten-minute limit rejected those batches whole. */
export const MAX_SPAN_AGE_MS = 24 * 3_600_000;
export const READER_BATCH_REJECTIONS = ["shape", "span-name", "span-clock", "span-duration", "span-status"] as const;
export type ReaderBatchRejection = typeof READER_BATCH_REJECTIONS[number];

export function parseReaderBatch(value: unknown, now = Date.now()): ReaderBatch | null {
  const result = readReaderBatch(value, now);
  return "batch" in result ? result.batch : null;
}

// Reconstruct a strict allowlist, rather than forwarding arbitrary properties.
// A rejection names a fixed class, so a rising 400 rate can be explained.
export function readReaderBatch(value: unknown, now = Date.now()): { batch: ReaderBatch } | { rejected: ReaderBatchRejection } {
  if (!value || typeof value !== "object") return { rejected: "shape" };
  const body = value as ReaderBatch;
  if (body.version !== 1 || !/^[a-f0-9]{32}$/.test(body.traceId) || /^0+$/.test(body.traceId) || !Array.isArray(body.spans) || body.spans.length > 32 || !body.spans.length) return { rejected: "shape" };
  const spans: ReaderSpan[] = [];
  for (const item of body.spans) {
    if (!item || !READER_PHASES.includes(item.name)) return { rejected: "span-name" };
    if (!Number.isFinite(item.start) || item.start - now > MAX_FUTURE_SKEW_MS || now - item.start > MAX_SPAN_AGE_MS) return { rejected: "span-clock" };
    if (!Number.isFinite(item.duration) || item.duration < 0 || item.duration > 300_000) return { rejected: "span-duration" };
    if (!Number.isInteger(item.status) || item.status < 0 || item.status > 599) return { rejected: "span-status" };
    spans.push({ name: item.name, start: item.start, duration: item.duration, status: item.status,
      ...(typeof item.rpcMs === "number" && Number.isFinite(item.rpcMs) && item.rpcMs >= 0 && item.rpcMs <= 300_000 ? { rpcMs: item.rpcMs } : {}),
      ...(typeof item.serverMs === "number" && Number.isFinite(item.serverMs) && item.serverMs >= 0 && item.serverMs <= 300_000 ? { serverMs: item.serverMs } : {}),
      ...(typeof item.serverTraceId === "string" && /^[a-f0-9]{32}$/.test(item.serverTraceId) && !/^0+$/.test(item.serverTraceId) ? { serverTraceId: item.serverTraceId } : {}),
      ...(typeof item.partial === "boolean" ? { partial: item.partial } : {}),
      ...(typeof item.cached === "boolean" ? { cached: item.cached } : {}),
      ...(READER_REASONS.includes(item.reason as ReaderReason) ? { reason: item.reason } : {}),
      ...(READER_HANDOFF_OUTCOMES.includes(item.outcome as ReaderHandoffOutcome) ? { outcome: item.outcome } : {}),
      ...(READER_STORE_PATHS.includes(item.path as ReaderStorePath) ? { path: item.path } : {}),
      ...(READER_WEBMCP_TOOLS.includes(item.tool as ReaderWebMcpTool) ? { tool: item.tool } : {}),
      ...(bounded(item.offsetMs, 300_000) ? { offsetMs: item.offsetMs } : {}),
      ...(Number.isInteger(item.bytes) && bounded(item.bytes, 1e9) ? { bytes: item.bytes } : {}),
      // Resource counts stay small; DICOM stacks reach a couple of thousand slices.
      ...(Number.isInteger(item.count) && bounded(item.count, item.name.startsWith("dicom-") ? 100_000 : 1000) ? { count: item.count } : {}),
      ...(READER_DICOM_STRATEGIES.includes(item.strategy as ReaderDicomStrategy) ? { strategy: item.strategy } : {}),
      ...(READER_DICOM_MODALITIES.includes(item.modality as ReaderDicomModality) ? { modality: item.modality } : {}),
      ...(bounded(item.p50Ms, 300_000) ? { p50Ms: item.p50Ms } : {}),
      ...(bounded(item.p95Ms, 300_000) ? { p95Ms: item.p95Ms } : {}),
      ...(bounded(item.maxMs, 300_000) ? { maxMs: item.maxMs } : {}),
      ...(Number.isInteger(item.stalls) && bounded(item.stalls, 100_000) ? { stalls: item.stalls } : {}),
      ...(Number.isInteger(item.skipped) && bounded(item.skipped, 100_000) ? { skipped: item.skipped } : {}),
      ...(Number.isInteger(item.instant) && bounded(item.instant, 100_000) ? { instant: item.instant } : {}),
      ...(Number.isInteger(item.hits) && bounded(item.hits, 100_000) ? { hits: item.hits } : {}),
      ...(Number.isInteger(item.requests) && bounded(item.requests, 100_000) ? { requests: item.requests } : {}),
    });
  }
  const context = parseReaderContext(body.context);
  return { batch: { version: 1, traceId: body.traceId, spans, dropped: Number.isInteger(body.dropped) && body.dropped >= 0 && body.dropped <= 1e6 ? body.dropped : 0,
    ...(context ? { context } : {}) } };
}
