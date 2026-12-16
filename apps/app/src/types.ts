import type { ReaderReason } from "../shared/reader-telemetry";
export type MetricsStatus = "idle" | "syncing" | "ready" | "offline" | "error";
export type NavigationFreshness = "checking" | "current" | "saved" | "offline";
export type StoragePressure = "unknown" | "ok" | "warning" | "critical";

export type Metrics = {
  navigationFreshness?: NavigationFreshness;
  status: MetricsStatus;
  message: string;
  manifestBytes: number;
  markdownBytes: number;
  eventCount: number;
  opfsBytes: number | null;
  storageQuotaBytes: number | null;
  storagePressure: StoragePressure;
  lastSyncMs: number | null;
  coldRouteRenderMs: number | null;
  warmRouteRenderMs: number | null;
  lastRouteRenderMs: number | null;
  failedBodyFetches: number;
  failedBodySlug: string | null;
  /** Fixed class of the latest error status (telemetry only). */
  errorReason?: ReaderReason;
};

export type MetricsPatch = Partial<Metrics>;

export type PageIndexRow = {
  slug: string;
  title: string;
  tagsJson: string;
  description: string | null;
  contentHash: string | null;
  sensitive: boolean;
  size: number;
  /** W1: a public chunk row ('base') or the session overlay's ('overlay'). */
  origin?: "base" | "overlay";
};

export type AssetIndexRow = {
  path: string;
  kind: "pdf" | "file";
  contentHash: string | null;
  size: number | null;
  origin?: "base" | "overlay";
};

export type PageContentStatus = "fresh" | "stale" | "missing" | "deleted" | "sensitive-unavailable";

export type PageContentRow = {
  slug: string;
  title: string;
  content: string;
  tagsJson: string;
  contentHash: string | null;
  expectedContentHash: string | null;
  sensitive: boolean;
  size: number;
  fetchedAt: number;
  missingAt: number | null;
  staleAt: number | null;
  deletedAt: number | null;
  /** Public image hashes by stored path (W2); absent before the body carried them. */
  assetHashesJson?: string | null;
  contentStatus: PageContentStatus;
};

export type SiteStateRow = {
  siteSlug: string;
  scope: "public" | "session";
  manifestHash: string;
  generatedAt: string;
  lastSyncAt: number;
  lastValidatedAt: number;
  manifestSize: number;
  schemaVersion: number;
};
