import { buildCompactTreeFromManifest } from "./manifest-tree.ts";
import { PAGE_ASSET_CANDIDATE_LIMIT, pageImageCandidatePaths } from "./page-assets.ts";
import type { ManifestSnapshotCache } from "./manifest-snapshot-cache.ts";
import {
  CHUNK_RULE,
  MANIFEST_ROOT_VERSION,
  MANIFEST_SECTIONS,
  assetFromRow,
  assetVersionsFromPageRows,
  chunkAll,
  compareKeys,
  dirRowsFor,
  entryOf,
  locate,
  pageFromRow,
  pageRowsFromManifest,
  parseChunkBody,
  rootOf,
  rowKey,
  sha256Hex24Sync,
  sortRows,
  toAssetRow,
  toPageRow,
  verifyManifestRoot,
  type AnyRow,
  type AssetRow,
  type ChunkEntry,
  type DirRow,
  type ManifestRoot,
  type ManifestRootSection,
  type PageRow,
  type Section,
} from "./manifest-chunks.ts";
export {
  createManifestSnapshotCache,
  type ManifestSnapshotCache,
  type ManifestSnapshotCacheKind,
  type ManifestSnapshotCacheOptions,
} from "./manifest-snapshot-cache.ts";
import crypto from "node:crypto";
import { gzip } from "node:zlib";
import { promisify } from "node:util";
import type {
  WikiManifest,
  WikiManifestAsset,
  WikiManifestPage,
  WikiPageBatch,
  WikiPageRecord,
  WikiScope,
  WikiSessionIdentity,
  WikiUnavailablePage,
} from "./index.ts";
import {
  compactWikiManifest,
  isGlobalManifestAsset,
  isListedManifestAsset,
  isManifestFileAssetPath,
  makePublicWikiSessionIdentity,
  parseWikiManifest,
  readerContentVersion,
  wikiManifestCore,
  VERSIONED_PRIVATE_CACHE_CONTROL,
  WIKI_MANIFEST_SCHEMA_VERSION,
  WIKI_SESSION_CACHE_VERSION,
  WIKI_VERSION_HEADER,
  WIKI_VERSION_PARAM,
} from "./index.ts";

const PUBLIC_CACHE_CONTROL =
  "public, max-age=60, s-maxage=300, stale-while-revalidate=3600";
const PUBLIC_CDN_CACHE_CONTROL = "public, s-maxage=300, stale-while-revalidate=3600";
const PRIVATE_CACHE_CONTROL = "private, max-age=30, stale-while-revalidate=300";
const MANIFEST_PAGE_SIZE = 500;
const MANIFEST_FALLBACK_PAGE_SIZE = 25;
const ASSET_PAGE_SIZE = 1000;
const MANIFEST_TIMEOUT_MS = 20_000;
const MANIFEST_BOUNDED_FALLBACK_TIMEOUT_MS = 5_000;
const DEFAULT_PAGE_LIMIT = 25;
const MAX_PAGE_LIMIT = 100;
const gzipAsync = promisify(gzip);

function representationHeaders(init: HeadersInit) {
  const headers = new Headers(init);
  if (!headers.get("Vary")?.toLowerCase().split(/,\s*/).includes("accept-encoding")) headers.append("Vary", "Accept-Encoding");
  return headers;
}

function acceptsGzip(request: Request) {
  return (request.headers.get("accept-encoding") ?? "").split(",").some(part => {
    const [name, ...parameters] = part.trim().toLowerCase().split(";");
    const q = parameters.find(p => p.trim().startsWith("q="))?.trim().slice(2);
    return name === "gzip" && (q === undefined || (Number.isFinite(Number(q)) && Number(q) > 0));
  });
}

type EncodedContent = { body: Uint8Array<ArrayBuffer> | string; gzip: boolean };

async function encodeContent(json: string, gzipAccepted: boolean): Promise<EncodedContent> {
  if (json.length >= 1024 && gzipAccepted) return { body: new Uint8Array(await gzipAsync(json)), gzip: true };
  return { body: json, gzip: false };
}

function encodedResponse({ body, gzip }: EncodedContent, init: HeadersInit) {
  const headers = representationHeaders(init);
  headers.set("Content-Type", "application/json");
  if (gzip) headers.set("Content-Encoding", "gzip");
  return new Response(body, { headers });
}

async function contentResponse(request: Request, json: string, init: HeadersInit) {
  return encodedResponse(await encodeContent(json, acceptsGzip(request)), init);
}

/** RFC 9110 If-None-Match uses weak comparison: `W/"x"` and `"x"` both match. */
function ifNoneMatchMatches(request: Request, etag: string) {
  const header = request.headers.get("if-none-match");
  if (!header) return false;
  return header.split(",").some((candidate) => {
    const tag = candidate.trim();
    return tag === "*" || tag.replace(/^W\//, "") === `"${etag}"`;
  });
}

function manifestJson(request: Request, manifest: WikiManifest) {
  return JSON.stringify(new URL(request.url).searchParams.get("format") === "compact-v1"
    ? compactWikiManifest(manifest) : manifest);
}

export type WikiApiSessionUser = {
  _id: string;
};

export type WikiApiSlugAccess = {
  slug: string;
  allowed: boolean;
  hasDocument: boolean;
};

export type WikiApiAccessAdapter = {
  canUserAccessSlug(user: WikiApiSessionUser, slug: string): Promise<boolean>;
  filterAccessibleSlugs(
    user: WikiApiSessionUser,
    slugs: string[],
  ): Promise<WikiApiSlugAccess[]>;
  getAllowedSlugs(user: WikiApiSessionUser): Promise<string[]>;
  listAllowedManifestPage?(user: WikiApiSessionUser, args: { cursor: string | null; numItems: number }): Promise<ManifestPageResult>;
  /** The site's revision fence, read alone: the cheap "has anything changed"
   * answer behind `?known=`. Null when the backend cannot answer it. */
  getManifestState?(): Promise<WikiManifestState | null>;
  /** One transaction per call: the user's allowed sensitive pages, every PDF
   * asset path the user may see, and the fence they were read at. Pass a list
   * as null to start it, a cursor to continue, or omit it when done. Null when
   * the backend has no such query. */
  listSessionManifestOverlay?(user: WikiApiSessionUser, args: {
    pages?: string | null; assets?: string | null; files?: string | null; numItems: number; includeSnapshot: boolean;
  }): Promise<WikiSessionOverlayPage | null>;
};

/** What a manifest response depends on besides the user: every change to the
 * site's content bumps manifestRevision and every change to who can read what
 * bumps accessRevision, in the same transaction as the change. */
export type WikiManifestState = {
  manifestRevision: number;
  accessRevision: number;
  policyVersion: number;
  snapshotHash: string | null;
  /** A publisher holds the site; content can change without a bump. */
  publishing: boolean;
};

/** Rows one overlay call read, by outcome (telemetry; absent from older backends). */
export type WikiOverlayScan = { read: number; deleted: number; denied: number; kept: number;
  /** Owner/sibling document reads behind the asset and file checks (newer backends). */
  lookups?: number };
export type WikiOverlayStats = { calls: number; lookups: number } & Record<"pages" | "assets" | "files", WikiOverlayScan>;

export type WikiSessionOverlayPage = {
  fence: WikiManifestState;
  scan?: Record<"pages" | "assets" | "files", WikiOverlayScan>;
  /** Only when requested and the fence names a current snapshot. */
  snapshot: { hash: string; read: () => Promise<BodyInit> } | null;
  pages: WikiManifestPage[];
  pagesDone: boolean;
  pagesCursor: string | null;
  /** Visible PDF asset paths, public and sensitive, in index order. */
  assets: string[];
  /** Content hashes parallel to `assets`; absent from older backends. */
  assetHashes?: Array<string | null>;
  assetsDone: boolean;
  assetsCursor: string | null;
  /** Visible non-PDF asset paths, when `files` was requested and the backend
   * supports it; `filesDone` is absent otherwise. */
  files?: string[];
  fileHashes?: Array<string | null>;
  filesDone?: boolean;
  filesCursor?: string | null;
};

/** Durable, content-addressed storage for public manifest bytes (P10), so a
 * new instance does not rebuild what another already encoded. Keys name
 * immutable content; implementations must never be given per-user data. */
export type ManifestArtifactStore = {
  get(key: string): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Fire and forget; failures are the store's to log. */
  put(key: string, body: Uint8Array<ArrayBuffer>): void;
};

export type ManifestPageResult = {
  page: WikiManifestPage[];
  isDone: boolean;
  continueCursor: string | null;
};

export type PageWithContent = {
  slug: string;
  title: string;
  content: string;
  tags: string[];
  description?: string | null;
  contentHash?: string | null;
  sensitive?: boolean;
};

export type PageWithContentResult = {
  page: PageWithContent[];
  isDone: boolean;
  continueCursor: string | null;
};

export type AssetPathResult = {
  page: string[];
  isDone: boolean;
  continueCursor: string | null;
};

export type AssetVisibilityRecord = {
  path: string;
  ownerSlugs: string[];
  sensitive: boolean;
  /** The stored content hash; absent from older backends and unhashed rows. */
  contentHash?: string | null;
};

export type AssetVisibilityResult = {
  page: AssetVisibilityRecord[];
  isDone: boolean;
  continueCursor: string | null;
};

/** A page's asset version and the hashes of the public images it references
 * and owns (see ./page-assets.ts). */
export type PageAssetsRecord = {
  slug: string;
  version: string | null;
  hashes: Array<[string, string]>;
};

export type PageAssetVersionsResult = {
  page: Array<{ slug: string; version: string }>;
  isDone: boolean;
  continueCursor: string | null;
};

export type WikiApiDocumentsGateway = {
  /** Asset versions of pages whose images changed after the page was
   * published, in slug order. Absent from older backends. */
  listPageAssetVersionsPage?(args: { cursor: string | null; numItems: number }): Promise<PageAssetVersionsResult>;
  /** Public image hashes for page bodies, from candidate paths the server
   * parsed out of each body. Only ever called for public pages. */
  getPageAssets?(args: { pages: Array<{ slug: string; paths: string[] }> }): Promise<PageAssetsRecord[]>;
  listManifestPage(args: {
    cursor: string | null;
    numItems: number;
    includeSensitive?: boolean;
  }): Promise<ManifestPageResult>;
  listPageWithContent(args: {
    cursor: string | null;
    numItems: number;
    includeSensitive?: boolean;
  }): Promise<PageWithContentResult>;
  listPdfAssetPathsPage(args: {
    cursor: string | null;
    numItems: number;
    includeSensitive?: boolean;
  }): Promise<AssetPathResult>;
  listFileAssetPathsPage(args: {
    cursor: string | null;
    numItems: number;
    includeSensitive?: boolean;
  }): Promise<AssetPathResult>;
  listPdfAssetVisibilityPage(args: {
    cursor: string | null;
    numItems: number;
    includeSensitive?: boolean;
  }): Promise<AssetVisibilityResult>;
  listFileAssetVisibilityPage(args: {
    cursor: string | null;
    numItems: number;
    includeSensitive?: boolean;
  }): Promise<AssetVisibilityResult>;
  getBySlug(args: {
    slug: string;
    includeSensitive?: boolean;
  }): Promise<PageWithContent | null>;
};

export type WikiApiContext = {
  siteSlug: string;
  publicIdentity?: WikiSessionIdentity;
  documents: WikiApiDocumentsGateway;
  getSessionUser(request: Request): Promise<WikiApiSessionUser | null>;
  access?: WikiApiAccessAdapter;
  manifestPrioritySlugs?: string[];
  /** List page asset versions (`WikiManifest.assetVersions`). Only the
   * snapshot builder sets it: its output is stored and reused, and signed-in
   * manifests take them from that snapshot. Live fallbacks omit them; bodies
   * still carry current image hashes, the reader just learns of image-only
   * changes at the next snapshot. */
  manifestAssetVersions?: boolean;
  // Only public-scope snapshots; session responses still compute access live.
  getManifestSnapshot?: () => Promise<{ hash: string; revision?: number; read: () => Promise<BodyInit> } | null>;
  // Per-instance memo keyed by snapshot hash: skips the storage read and the
  // decode/compact/gzip work for repeat requests of the same snapshot.
  manifestSnapshotCache?: ManifestSnapshotCache;
  /** Public manifest bytes persisted across instances, keyed by snapshot hash. */
  manifestArtifacts?: ManifestArtifactStore;
  decorateHeaders?: (headers: HeadersInit) => HeadersInit;
  logger?: Pick<Console, "error" | "warn">;
  onManifestFallback?: (reason: WikiManifestFallbackReason) => void;
  /** Totals for one signed-in overlay read: how many calls and rows it took. */
  onManifestOverlay?: (stats: WikiOverlayStats) => void;
  onManifestPhase?: (phase: "read" | "overlay" | "assets" | "filter" | "tree" | "hash" | "serialize" | "snapshot-encode" | "snapshot-derive", durationMs: number) => void;
  // A fixed, public subset of the public manifest (e.g. the education curriculum
  // for logged-out readers). It is derived from the verified public snapshot by
  // filtering, then rebuilt and hashed exactly like the live path. Only for
  // callers whose live gateway applies the same filters; the equivalence is
  // pinned by apps/app/server/education-manifest.test.ts.
  publicSubset?: WikiPublicSubset;
  /**
   * v3 (W1): the site's installed chunked root (`manifestChunks.currentRoot`),
   * or null when the site is not on format 3, a publisher holds it, or its
   * build is behind (D7). Null, a failure or an unverifiable root uses the v2
   * snapshot path below, exactly as before. Requires `getManifestChunks`.
   */
  getManifestRoot?: () => Promise<WikiManifestRootRecord | null>;
  /** v3: this site's chunks by hash, in input order, at most
   * `MANIFEST_CHUNK_BATCH_LIMIT` per call; null = unknown for this site. */
  getManifestChunks?: (hashes: string[]) => Promise<Array<WikiManifestChunkRecord | null>>;
  /** v3 server spans (design §7.2): counts, bytes and enums only. */
  onManifestSpan?: (name: WikiManifestSpan, durationMs: number, attributes: Record<string, string | number | boolean>) => void;
};

export type WikiManifestFallbackReason = "snapshot-unavailable" | "snapshot-invalid" | "private-query" | "snapshot-changed" |
  "overlay-unavailable" | "overlay-changed" |
  // v3: the root could not be read, did not verify, its chunks could not be
  // loaded or verified, or a session overlay disagreed with the public base.
  "root-unavailable" | "root-invalid" | "chunks-unavailable" | "root-overlay-mismatch";

export type WikiPublicSubset = {
  name: string;
  includePage(page: { slug: string; sensitive?: boolean }): boolean;
  includeAsset(asset: { kind: string; path: string }): boolean;
  /**
   * Optional, v3 only: key prefixes (exact, case-sensitive) that every page
   * slug and asset path the subset can include starts with. Only chunks
   * overlapping them are loaded. Omit it unless the filters guarantee it.
   */
  prefixes?: readonly string[];
};

/** `manifestChunks.currentRoot(...).root`: the installed root for the site's current revision. */
export type WikiManifestRootRecord = {
  revision: number;
  rootHash: string;
  rootVersion: number;
  ruleId: number;
  schemaVersion: number;
  /** JSON of `Record<Section, { depth, entries }>`. */
  sections: string;
  /** Milliseconds since the epoch. */
  generatedAt: number;
};

/** One `manifestChunks.chunks` result. */
export type WikiManifestChunkRecord = { hash: string; section: string; body: string };

export type WikiManifestSpan = "root" | "chunk" | "base-assemble";

function requestedScope(request: Request): WikiScope {
  const scope = new URL(request.url).searchParams.get("scope");
  return scope === "session" ? "session" : "public";
}

function hashJson(value: unknown) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex")
    .slice(0, 24);
}

function fullHashJson(value: unknown) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function userHash(siteSlug: string, userId: string) {
  return crypto
    .createHash("sha256")
    .update(`${siteSlug}:${userId}:${WIKI_SESSION_CACHE_VERSION}`)
    .digest("hex")
    .slice(0, 24);
}

// --- "Has anything changed?" (`?known=`) -----------------------------------
//
// A manifest response carries `X-Wiki-Known: <token>` when the server can
// prove what it depends on. A client that still holds that manifest sends the
// token back as `?known=<token>`; if nothing it depends on has changed the
// server answers 204 before reading or deriving anything.
//
// - public: the response is a pure function of the immutable snapshot (hash)
//   and the optional public subset, so the token names those.
// - session: the response is a function of the user, the snapshot and the
//   site's manifestRevision/accessRevision fence, read in the same
//   transaction as the user's private overlay. The 204 check re-reads only
//   the fence. While a publisher holds the site no token is issued or honored.
//
// Every token also names the deployment, so new derivation code re-sends
// every manifest once. Tokens are opaque to clients.
const KNOWN_TOKEN_VERSION = "k1";
export const WIKI_KNOWN_HEADER = "X-Wiki-Known";

function deploymentId() {
  return process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || process.env.WIKI_BUILD_ID || "dev";
}

export function publicKnownToken(siteSlug: string, snapshotHash: string, subset: string | null = null) {
  return fullHashJson([KNOWN_TOKEN_VERSION, deploymentId(), WIKI_MANIFEST_SCHEMA_VERSION, siteSlug, "public", subset, snapshotHash]).slice(0, 40);
}

export function sessionKnownToken(siteSlug: string, userId: string, state: WikiManifestState) {
  if (state.publishing || !state.snapshotHash) return null;
  return fullHashJson([KNOWN_TOKEN_VERSION, deploymentId(), WIKI_MANIFEST_SCHEMA_VERSION, siteSlug, "session",
    userHash(siteSlug, userId), state.manifestRevision, state.accessRevision, state.policyVersion, state.snapshotHash]).slice(0, 40);
}

function sameFence(a: WikiManifestState, b: WikiManifestState) {
  return a.manifestRevision === b.manifestRevision && a.accessRevision === b.accessRevision &&
    a.policyVersion === b.policyVersion && a.snapshotHash === b.snapshotHash && a.publishing === b.publishing;
}

function knownUnchangedResponse(context: WikiApiContext, scope: WikiScope, token: string | null, result: "match" | "have-match" = "match") {
  // Never cacheable: the same URL means "unchanged" only until the next change.
  return new Response(null, {
    status: 204,
    headers: decorate(context, {
      "Cache-Control": "private, no-store",
      Vary: "Accept, Accept-Encoding, Cookie, x-site-slug",
      ...(token ? { [WIKI_KNOWN_HEADER]: token } : {}),
      "X-Wiki-Known-Result": result,
      "X-Wiki-Cache-Scope": scope,
      "X-Wiki-Manifest-Source": "known",
    }),
  });
}

function withKnownHeaders(response: Response, token: string | null, result: string | null) {
  if (!token && !result) return response;
  const headers = new Headers(response.headers);
  if (token) headers.set(WIKI_KNOWN_HEADER, token);
  if (result && !headers.has("X-Wiki-Known-Result")) headers.set("X-Wiki-Known-Result", result);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function cacheHeaders(scope: WikiScope, etag: string) {
  return {
    "Cache-Control": scope === "public" ? PUBLIC_CACHE_CONTROL : PRIVATE_CACHE_CONTROL,
    ...(scope === "public" ? { "CDN-Cache-Control": PUBLIC_CDN_CACHE_CONTROL } : {}),
    Vary: scope === "public" ? "Accept, Accept-Encoding, x-site-slug" : "Accept, Accept-Encoding, Cookie, x-site-slug",
    ETag: `W/"${etag}"`,
    "X-Wiki-Cache-Scope": scope,
  };
}

/**
 * P11: a versioned read answered with exactly the requested content. Only the
 * handler that checked access and the hash builds these; the gate keeps the
 * long cache for them alone (apps/app/server/api/gate.ts).
 */
export function versionedCacheHeaders(headers: Record<string, string>) {
  const { "CDN-Cache-Control": _cdn, ...rest } = headers;
  return { ...rest, "Cache-Control": VERSIONED_PRIVATE_CACHE_CONTROL, [WIKI_VERSION_HEADER]: "match" };
}

/** `?v=` for a slug batch: one hash per slug, in order. */
function parseVersions(url: URL) {
  const raw = url.searchParams.get(WIKI_VERSION_PARAM);
  if (raw === null) return null;
  return raw.split(",").map((value) => value.trim());
}

function provisionalManifestHeaders(scope: WikiScope, etag: string) {
  return {
    "Cache-Control": scope === "session" ? "private, no-store" : "no-store",
    Vary: scope === "public" ? "Accept, Accept-Encoding, x-site-slug" : "Accept, Accept-Encoding, Cookie, x-site-slug",
    ETag: `W/"${etag}"`,
    "X-Wiki-Cache-Scope": scope,
    "X-Wiki-Manifest-Partial": "true",
  };
}

function decorate(context: WikiApiContext, headers: HeadersInit) {
  return context.decorateHeaders ? context.decorateHeaders(headers) : headers;
}

function pageRecord(page: PageWithContent): WikiPageRecord {
  return {
    slug: page.slug,
    title: page.title,
    content: page.content,
    tags: page.tags,
    contentHash: page.contentHash ?? null,
    sensitive: page.sensitive === true,
    size: page.content.length,
  };
}

function manifestPageFromContent(page: PageWithContent): WikiManifestPage {
  return {
    slug: page.slug,
    title: page.title,
    tags: page.tags,
    description: page.description ?? null,
    contentHash: page.contentHash ?? null,
    sensitive: page.sensitive === true,
    size: page.content.length,
  };
}

function unavailablePageFromContent(page: PageWithContent): WikiUnavailablePage {
  return {
    slug: page.slug,
    title: "Private page",
    tags: [],
    description: null,
    contentHash: null,
    sensitive: true,
    size: 0,
    reason: "sensitive-unavailable",
  };
}

type ManifestSource = "snapshot-overlay" | "chunks-overlay" | "manifest" | "content-fallback" | "bounded-content-fallback";

async function requireSessionIfNeeded(
  request: Request,
  context: WikiApiContext,
  scope: WikiScope,
) {
  if (scope === "public") return null;
  return await context.getSessionUser(request);
}

const ACCESS_CHECK_CHUNK_SIZE = 100;
const ACCESS_CHECK_CONCURRENCY = 4;
// `/api/wiki/pages?slugs=` accepts up to MAX_PAGE_LIMIT slugs; bound the
// per-slug document reads instead of issuing them all at once.
const PAGE_LOOKUP_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}

// A manifest checks some slugs both as asset owners and as documents. Share
// in-flight/results only within this response, never across users or requests.
function withManifestAccessCache(context: WikiApiContext): WikiApiContext {
  const adapter = context.access;
  if (!adapter) return context;
  const users = new Map<string, Map<string, Promise<WikiApiSlugAccess | undefined>>>();
  return {
    ...context,
    access: {
      ...adapter,
      async filterAccessibleSlugs(user, slugs) {
        let cache = users.get(user._id);
        if (!cache) { cache = new Map(); users.set(user._id, cache); }
        const missing = [...new Set(slugs)].filter((slug) => !cache.has(slug));
        if (missing.length > 0) {
          const pending = adapter.filterAccessibleSlugs(user, missing)
            .then((results) => new Map(results.map((result) => [result.slug, result])));
          for (const slug of missing) cache.set(slug, pending.then((results) => results.get(slug)));
        }
        const results = await Promise.all(slugs.map((slug) => cache!.get(slug)!));
        return results.filter((result): result is WikiApiSlugAccess => result !== undefined);
      },
    },
  };
}

async function accessBySlug(
  context: WikiApiContext,
  user: WikiApiSessionUser | null,
  slugs: string[],
): Promise<Map<string, WikiApiSlugAccess>> {
  const access = new Map<string, WikiApiSlugAccess>();
  if (slugs.length === 0) return access;
  if (!user || !context.access) {
    for (const slug of slugs) {
      access.set(slug, { slug, allowed: false, hasDocument: false });
    }
    return access;
  }
  const unique = [...new Set(slugs)];
  for (let i = 0; i < unique.length; i += ACCESS_CHECK_CHUNK_SIZE * ACCESS_CHECK_CONCURRENCY) {
    const chunks: string[][] = [];
    for (let j = i; j < Math.min(unique.length, i + ACCESS_CHECK_CHUNK_SIZE * ACCESS_CHECK_CONCURRENCY); j += ACCESS_CHECK_CHUNK_SIZE) {
      chunks.push(unique.slice(j, j + ACCESS_CHECK_CHUNK_SIZE));
    }
    const batches = await Promise.all(chunks.map((chunk) => context.access!.filterAccessibleSlugs(user, chunk)));
    for (const results of batches) {
      for (const result of results) access.set(result.slug, result);
    }
  }
  return access;
}

async function filterReadablePages<T extends Pick<PageWithContent | WikiManifestPage, "sensitive" | "slug">>(
  context: WikiApiContext,
  user: WikiApiSessionUser | null,
  pages: T[],
): Promise<T[]> {
  const sensitiveSlugs = pages
    .filter((page) => page.sensitive === true)
    .map((page) => page.slug);
  const access = await accessBySlug(context, user, sensitiveSlugs);
  return pages.filter(
    (page) => page.sensitive !== true || access.get(page.slug)?.allowed === true,
  );
}

type ManifestAssetCandidate = WikiManifestAsset & {
  ownerSlugs: string[];
  sensitive: boolean;
};

function publicManifestAsset(
  asset: ManifestAssetCandidate,
): WikiManifestAsset {
  return {
    kind: asset.kind,
    path: asset.path,
    contentHash: asset.contentHash,
    size: asset.size,
  };
}

async function filterAssetsForUser(
  context: WikiApiContext,
  user: WikiApiSessionUser | null,
  assets: ManifestAssetCandidate[],
) {
  const access = await accessBySlug(
    context,
    user,
    assets.filter((asset) => asset.sensitive).flatMap((asset) => asset.ownerSlugs),
  );
  return assets
    .filter((asset) => {
      if (!asset.sensitive) return true;
      if (asset.ownerSlugs.length === 0) return false;
      return asset.ownerSlugs.every((slug) => {
        const result = access.get(slug);
        return result?.hasDocument === true && result.allowed === true;
      });
    })
    .map(publicManifestAsset);
}

type ManifestPages = { pages: WikiManifestPage[]; source: ManifestSource; base?: { hash: string; overlay: WikiManifestPage[] };
  /** Asset versions of the verified public base's pages. */
  assetVersions?: Array<[string, string]> };

async function listManifestPages(
  context: WikiApiContext,
  includeSensitive: boolean,
): Promise<ManifestPages> {
  const pages: WikiManifestPage[] = [];
  let cursor: string | null = null;
  let isDone = false;
  let source: ManifestSource = "manifest";
  let useContentFallback = false;
  while (!isDone) {
    const args: {
      cursor: string | null;
      numItems: number;
      includeSensitive?: boolean;
    } = {
      cursor,
      numItems: useContentFallback ? MANIFEST_FALLBACK_PAGE_SIZE : MANIFEST_PAGE_SIZE,
      ...(includeSensitive ? { includeSensitive: true } : {}),
    };
    const result: ManifestPageResult = useContentFallback
      ? await listManifestPageFromContent(context, args)
      : await context.documents.listManifestPage(args).catch(async (error) => {
          context.logger?.warn("[wiki manifest] Falling back to content metadata", error);
          if ((context.manifestPrioritySlugs?.length ?? 0) > 0) {
            throw error;
          }
          source = "content-fallback";
          useContentFallback = true;
          return listManifestPageFromContent(context, args);
        });
    pages.push(...result.page);
    isDone = result.isDone;
    cursor = result.continueCursor;
  }
  // Index choice must not change response order or validators. Public rows
  // with unset/false sensitivity arrive in separate index groups.
  pages.sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  return { pages, source };
}

type PublicSnapshot = { hash: string; read: () => Promise<BodyInit> };

// Decode and verify the public snapshot (shape, site, scope, no restricted
// pages, content hash), memoized per hash. Anything that trusts the snapshot
// beyond serving its bytes goes through here.
function loadVerifiedBase(context: WikiApiContext, snapshot: PublicSnapshot) {
  const loadBase = async () => {
    const json = await new Response(await snapshot.read()).text();
    const raw = JSON.parse(json) as WikiManifest;
    parseWikiManifest(raw);
    const core = wikiManifestCore(raw);
    if (raw.siteSlug !== context.siteSlug || raw.scope !== "public" || raw.pages.some(page => page.sensitive) ||
        raw.manifestHash !== snapshot.hash || hashJson(core) !== snapshot.hash) throw new Error("Invalid public base");
    return { raw, bytes: json.length };
  };
  return context.manifestSnapshotCache
    ? context.manifestSnapshotCache.get("base", `${context.siteSlug}:${snapshot.hash}`, loadBase, base => base.bytes)
    : loadBase();
}

// Reuse only a verified, revision-fenced public base. Private metadata and asset
// permissions are read afresh for this user; no session result enters shared cache.
async function sessionManifestPages(context: WikiApiContext, user: WikiApiSessionUser): Promise<ManifestPages> {
  if (context.getManifestSnapshot && context.access?.listAllowedManifestPage) {
    let failure: Parameters<NonNullable<WikiApiContext["onManifestFallback"]>>[0] = "snapshot-unavailable";
    try {
      const snapshot = await context.getManifestSnapshot();
      if (!snapshot || snapshot.revision === undefined) throw new Error("No versioned snapshot");
      failure = "snapshot-invalid";
      // The verified base is immutable for its hash; only the private overlay
      // and the revision fence below run per request.
      const { raw } = await loadVerifiedBase(context, snapshot);
      failure = "private-query";
      const overlay: WikiManifestPage[] = [];
      let cursor: string | null = null;
      const cursors = new Set<string>();
      for (;;) {
        const result = await context.access.listAllowedManifestPage(user, { cursor, numItems: MANIFEST_PAGE_SIZE });
        overlay.push(...result.page);
        if (result.isDone) break;
        if (!result.continueCursor || cursors.has(result.continueCursor)) throw new Error("Invalid private cursor");
        cursor = result.continueCursor;
        cursors.add(cursor);
      }
      failure = "snapshot-changed";
      const current = await context.getManifestSnapshot();
      if (!current || current.revision !== snapshot.revision || current.hash !== snapshot.hash) throw new Error("Public base changed");
      const pages = [...raw.pages, ...overlay];
      if (new Set(pages.map(page => page.slug)).size !== pages.length) throw new Error("Manifest membership changed");
      pages.sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
      // `overlay` is exactly what this user's fresh access query returned; with
      // the base hash it fully determines `pages`.
      return { pages, source: "snapshot-overlay" as const, base: { hash: snapshot.hash, overlay }, assetVersions: raw.assetVersions };
    } catch {
      try { context.onManifestFallback?.(failure); } catch { /* Telemetry cannot break fallback. */ }
      // Older backends, corrupt snapshots and concurrent publishes use the live oracle.
    }
  }
  return listManifestPages(context, Boolean(context.access));
}

function reportFallback(context: WikiApiContext, reason: Parameters<NonNullable<WikiApiContext["onManifestFallback"]>>[0]) {
  try { context.onManifestFallback?.(reason); } catch { /* Telemetry cannot break fallback. */ }
}

type OverlayManifest = { pages: ManifestPages; assets: WikiManifestAsset[]; fence: WikiManifestState };

/** Everything one fenced overlay read returned, before any public base is loaded. */
type OverlayRead = {
  fence: WikiManifestState;
  overlay: WikiManifestPage[];
  /** Visible PDFs, public and sensitive. */
  assets: WikiManifestAsset[];
  files: WikiManifestAsset[];
  filesSupported: boolean;
  /** The public base the fence names: a v2 snapshot or a v3 root. */
  base: { kind: "snapshot"; snapshot: PublicSnapshot } | { kind: "root"; root: VerifiedRoot };
};

type OverlayResult = { kind: "legacy"; manifest: OverlayManifest } | { kind: "root"; read: OverlayRead; root: VerifiedRoot };

// The signed-in manifest from one transaction per page of private rows: the
// verified public base plus this user's allowed sensitive pages and visible
// assets, all read at one fence. Any inconsistency (a fence that moves between
// pages, a publisher, no current snapshot, an older backend) returns null and
// the caller uses the older paths, which re-read everything.
//
// v3: when the fence names the site's current root (`snapshotHash` is the
// root hash on format-3 sites) the base is that root. A `root=1` request then
// gets the root and the overlay rows inline (`kind: "root"`); anything else
// gets the legacy manifest assembled from the root's chunks.
async function overlayManifest(context: WikiApiContext, user: WikiApiSessionUser, rootForm = false): Promise<OverlayResult | null> {
  const list = context.access?.listSessionManifestOverlay;
  if (!list) return null;
  // The root read overlaps the first overlay call; it never throws.
  const rootRead = currentRoot(context);
  // Load the verified public base while the overlay pages through Convex
  // instead of after it: on a fresh instance that is ~0.6 s of storage read,
  // parse and hash. The first overlay call names the same snapshot hash in
  // the common case, and the per-instance cache shares the in-flight load
  // (a failed load is evicted, so the awaited read below simply retries).
  if (context.manifestSnapshotCache) {
    void rootRead.then((root): Promise<unknown> | undefined => root
      ? rootForm ? loadSectionRows(context, chunkLoader(context), "assets", root.root.sections.assets.entries) : loadChunkBase(context, root)
      : context.getManifestSnapshot?.().then(snapshot => snapshot ? loadVerifiedBase(context, snapshot) : undefined)).catch(() => undefined);
  }
  const first = await list(user, { pages: null, assets: null, files: null, numItems: MANIFEST_PAGE_SIZE, includeSnapshot: true });
  if (!first) { reportFallback(context, "overlay-unavailable"); return null; }
  const { fence } = first;
  const zero = (): WikiOverlayScan => ({ read: 0, deleted: 0, denied: 0, kept: 0 });
  const stats: WikiOverlayStats = { calls: 0, lookups: 0, pages: zero(), assets: zero(), files: zero() };
  const tally = (page: WikiSessionOverlayPage) => {
    stats.calls++;
    for (const list of ["pages", "assets", "files"] as const) {
      const scan = page.scan?.[list];
      if (scan) for (const key of ["read", "deleted", "denied", "kept"] as const) stats[list][key] += scan[key];
      stats.lookups += scan?.lookups ?? 0;
    }
  };
  tally(first);
  const root = await rootRead;
  const base: OverlayRead["base"] | null = root && fence.snapshotHash === root.root.rootHash ? { kind: "root", root }
    : first.snapshot && first.snapshot.hash === fence.snapshotHash ? { kind: "snapshot", snapshot: first.snapshot } : null;
  if (fence.publishing || !fence.snapshotHash || !base) {
    reportFallback(context, "snapshot-unavailable");
    return null;
  }
  const overlay = [...first.pages];
  const assets: WikiManifestAsset[] = [];
  const files: WikiManifestAsset[] = [];
  const collect = (into: WikiManifestAsset[], kind: WikiManifestAsset["kind"], paths: string[], hashes: Array<string | null> | undefined) => {
    paths.forEach((path, index) => into.push({ kind, path, contentHash: hashes?.[index] ?? null, size: null }));
  };
  collect(assets, "pdf", first.assets, first.assetHashes);
  // A backend without the files list leaves them out (no hashes, as before).
  const filesSupported = first.filesDone !== undefined;
  if (filesSupported) collect(files, "file", first.files ?? [], first.fileHashes);
  // The overlay lists only the user's sensitive files; public ones (and their
  // hashes) come from the verified public base, read at the same fence.
  let { pagesDone, assetsDone, pagesCursor, assetsCursor } = first;
  let filesDone = filesSupported ? first.filesDone! : true;
  let filesCursor = filesSupported ? first.filesCursor ?? null : null;
  const seen = new Set<string>();
  while (!pagesDone || !assetsDone || !filesDone) {
    const key = `${pagesDone ? "-" : pagesCursor}|${assetsDone ? "-" : assetsCursor}|${filesDone ? "-" : filesCursor}`;
    if ((!pagesDone && !pagesCursor) || (!assetsDone && !assetsCursor) || (!filesDone && !filesCursor) || seen.has(key)) throw new Error("Invalid overlay cursor");
    seen.add(key);
    const next = await list(user, {
      ...(pagesDone ? {} : { pages: pagesCursor }),
      ...(assetsDone ? {} : { assets: assetsCursor }),
      ...(filesDone ? {} : { files: filesCursor }),
      numItems: MANIFEST_PAGE_SIZE, includeSnapshot: false,
    });
    if (!next || !sameFence(next.fence, fence)) { reportFallback(context, "overlay-changed"); return null; }
    tally(next);
    if (!pagesDone) { overlay.push(...next.pages); pagesDone = next.pagesDone; pagesCursor = next.pagesCursor; }
    if (!assetsDone) { collect(assets, "pdf", next.assets, next.assetHashes); assetsDone = next.assetsDone; assetsCursor = next.assetsCursor; }
    if (!filesDone) {
      if (next.filesDone === undefined) throw new Error("Invalid overlay files page");
      collect(files, "file", next.files ?? [], next.fileHashes);
      filesDone = next.filesDone; filesCursor = next.filesCursor ?? null;
    }
  }
  try { context.onManifestOverlay?.(stats); } catch { /* Telemetry cannot break the manifest. */ }
  const read: OverlayRead = { fence, overlay, assets, files, filesSupported, base };
  if (rootForm && base.kind === "root") return { kind: "root", read, root: base.root };
  return { kind: "legacy", manifest: await legacyOverlayManifest(context, read) };
}

/** Today's signed-in manifest from one overlay read: the public base (v2
 * snapshot or v3 chunks) plus the user's rows. */
async function legacyOverlayManifest(context: WikiApiContext, read: OverlayRead): Promise<OverlayManifest> {
  const { fence, overlay, assets, files, filesSupported, base } = read;
  const raw = base.kind === "root" ? await loadChunkBase(context, base.root) : (await loadVerifiedBase(context, base.snapshot)).raw;
  const pages = [...raw.pages, ...overlay];
  if (new Set(pages.map(page => page.slug)).size !== pages.length) throw new Error("Manifest membership changed");
  pages.sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  return {
    pages: { pages, source: base.kind === "root" ? "chunks-overlay" : "snapshot-overlay", base: { hash: fence.snapshotHash!, overlay }, assetVersions: raw.assetVersions },
    assets: filesSupported
      ? [...assets, ...raw.assets.filter(asset => asset.kind === "file"), ...files.filter(asset => isManifestFileAssetPath(asset.path))]
      : assets,
    fence,
  };
}

async function boundedManifestFallback(
  context: WikiApiContext,
  includeSensitive: boolean,
) {
  const args = {
    cursor: null,
    numItems: MANIFEST_FALLBACK_PAGE_SIZE,
    ...(includeSensitive ? { includeSensitive: true } : {}),
  };
  const pageResult = await withTimeout(
    listManifestPageFromContent(context, args),
    MANIFEST_BOUNDED_FALLBACK_TIMEOUT_MS,
    "Wiki bounded manifest page fallback",
  );
  const priorityPages = await priorityManifestPages(
    context,
    includeSensitive,
    pageResult.page.map((page) => page.slug),
  );
  const assetArgs = {
    cursor: null,
    numItems: 100,
    ...(includeSensitive ? { includeSensitive: true } : {}),
  };
  const assets = await withTimeout(
    context.documents.listPdfAssetVisibilityPage(assetArgs),
    MANIFEST_BOUNDED_FALLBACK_TIMEOUT_MS,
    "Wiki bounded manifest asset fallback",
  )
    .then((result) =>
      result.page.map((asset) => ({
        kind: "pdf" as const,
        path: asset.path,
        contentHash: asset.contentHash ?? null,
        size: null,
        ownerSlugs: asset.ownerSlugs,
        sensitive: asset.sensitive,
      })),
    )
    .catch((error) => {
      context.logger?.warn("[wiki manifest] Bounded asset fallback unavailable", error);
      return [] as ManifestAssetCandidate[];
    });

  return {
    pages: [...pageResult.page, ...priorityPages],
    assets,
    source: "bounded-content-fallback" as const,
  };
}

async function priorityManifestPages(
  context: WikiApiContext,
  includeSensitive: boolean,
  existingSlugs: string[],
) {
  const seen = new Set(existingSlugs);
  const slugs = [
    ...new Set(
      (context.manifestPrioritySlugs ?? [])
        .map((slug) => slug.trim().replace(/^\/+/, ""))
        .filter((slug) => slug.length > 0 && !seen.has(slug)),
    ),
  ];
  if (slugs.length === 0) return [];

  const argsForSlug = (slug: string) =>
    includeSensitive ? { slug, includeSensitive: true as const } : { slug };
  const records = await withTimeout(
    (signal) => {
      const documents = cancellableContext(context, signal).documents;
      return Promise.allSettled(
        slugs.map(async (slug) => {
          const exact = await documents.getBySlug(argsForSlug(slug));
          if (exact || slug.endsWith("/index")) return exact;
          return documents.getBySlug(argsForSlug(`${slug}/index`));
        }),
      );
    },
    MANIFEST_BOUNDED_FALLBACK_TIMEOUT_MS,
    "Wiki bounded manifest priority fallback",
  ).catch((error) => {
    context.logger?.warn("[wiki manifest] Bounded priority fallback unavailable", error);
    return [] as PromiseSettledResult<PageWithContent | null>[];
  });

  const pages: WikiManifestPage[] = [];
  for (const result of records) {
    if (result.status !== "fulfilled" || !result.value) continue;
    if (seen.has(result.value.slug)) continue;
    seen.add(result.value.slug);
    pages.push(manifestPageFromContent(result.value));
  }
  return pages;
}

async function listManifestPageFromContent(
  context: WikiApiContext,
  args: {
    cursor: string | null;
    numItems: number;
    includeSensitive?: boolean;
  },
): Promise<ManifestPageResult> {
  const result = await context.documents.listPageWithContent(args);
  return {
    page: result.page.map(manifestPageFromContent),
    isDone: result.isDone,
    continueCursor: result.continueCursor,
  };
}

async function listAssets(
  context: WikiApiContext,
  includeSensitive: boolean,
  user: WikiApiSessionUser | null,
): Promise<{ assets: WikiManifestAsset[]; complete: boolean }> {
  const listVisibleAssets = async (
    kind: WikiManifestAsset["kind"],
    fetchPage: (args: {
      cursor: string | null;
      numItems: number;
      includeSensitive?: boolean;
    }) => Promise<AssetVisibilityResult>,
  ) => {
    const assets: ManifestAssetCandidate[] = [];
    let cursor: string | null = null;
    let isDone = false;
    while (!isDone) {
      const result = await fetchPage({
        cursor,
        numItems: ASSET_PAGE_SIZE,
        ...(includeSensitive ? { includeSensitive: true } : {}),
      });
      assets.push(
        ...result.page.map((asset) => ({
          kind,
          path: asset.path,
          contentHash: asset.contentHash ?? null,
          size: null,
          ownerSlugs: asset.ownerSlugs,
          sensitive: asset.sensitive,
        })),
      );
      isDone = result.isDone;
      cursor = result.continueCursor;
    }
    return assets;
  };

  try {
    // Images are not listed: their hashes travel with page bodies.
    const assets = (await listVisibleAssets("pdf", (args) => context.documents.listPdfAssetVisibilityPage(args)))
      .filter(isGlobalManifestAsset);
    return {
      assets: !includeSensitive
        ? assets.map(publicManifestAsset)
        : await filterAssetsForUser(context, user, assets),
      complete: true,
    };
  } catch (error) {
    context.logger?.warn(
      "[wiki manifest] Asset ownership metadata unavailable; omitting assets",
      error,
    );
    return { assets: [], complete: false };
  }
}

const ASSET_VERSION_PAGE_SIZE = 1000;

async function listPageAssetVersions(context: WikiApiContext): Promise<Array<[string, string]> | undefined> {
  const list = context.documents.listPageAssetVersionsPage;
  if (!list) return undefined;
  const versions: Array<[string, string]> = [];
  let cursor: string | null = null;
  for (;;) {
    const result: PageAssetVersionsResult = await list({ cursor, numItems: ASSET_VERSION_PAGE_SIZE });
    for (const row of result.page) versions.push([row.slug, row.version]);
    if (result.isDone) break;
    if (!result.continueCursor || result.continueCursor === cursor) throw new Error("Invalid asset version cursor");
    cursor = result.continueCursor;
  }
  return versions;
}

/** Sorted `[slug, version]` pairs for listed pages only, or undefined. */
export function versionsForPages(versions: Array<[string, string]> | undefined, pages: Array<{ slug: string }>) {
  if (!versions?.length) return undefined;
  const listed = new Set(pages.map(page => page.slug));
  const kept = versions.filter(([slug]) => listed.has(slug)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return kept.length ? kept : undefined;
}

function parseLimit(url: URL) {
  const raw = Number(url.searchParams.get("limit") ?? DEFAULT_PAGE_LIMIT);
  if (!Number.isFinite(raw)) return DEFAULT_PAGE_LIMIT;
  return Math.max(1, Math.min(MAX_PAGE_LIMIT, Math.floor(raw)));
}

function parseSlugs(url: URL) {
  return (url.searchParams.get("slugs") ?? "")
    .split(",")
    .map((slug) => slug.trim())
    .filter(Boolean)
    .slice(0, MAX_PAGE_LIMIT);
}

/** Race work against a deadline. When given a factory, the losing work's
 * signal is aborted so cancellation-aware loops stop issuing further reads
 * instead of paginating long after the response was sent. */
export function withTimeout<T>(
  work: Promise<T> | ((signal: AbortSignal) => Promise<T>),
  timeoutMs: number,
  label: string,
): Promise<T> {
  const controller = new AbortController();
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      const error = new Error(`${label} timed out after ${timeoutMs}ms`);
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  const promise = typeof work === "function" ? work(controller.signal) : work;
  // The loser may still reject after the race settles; never leave it unhandled.
  promise.catch(() => undefined);

  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timeout) clearTimeout(timeout);
  });
}

/** A view of the context whose gateway/access calls fail fast once `signal`
 * aborts. Paginated readers check nothing themselves; their next page read
 * throws, ending the loop. In-flight calls are bounded by the transport. */
export function cancellableContext(context: WikiApiContext, signal: AbortSignal): WikiApiContext {
  const guard = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => {
      if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Aborted"));
      return fn(...args);
    };
  const wrap = <O extends object>(target: O): O => new Proxy(target, {
    get(object, key, receiver) {
      const value = Reflect.get(object, key, receiver);
      return typeof value === "function"
        ? guard((...args: unknown[]) => (value as (...a: unknown[]) => Promise<unknown>).apply(object, args))
        : value;
    },
  });
  return {
    ...context,
    documents: wrap(context.documents),
    ...(context.access ? { access: wrap(context.access) } : {}),
    ...(context.getManifestSnapshot ? { getManifestSnapshot: guard(context.getManifestSnapshot) } : {}),
    ...(context.getManifestRoot ? { getManifestRoot: guard(context.getManifestRoot) } : {}),
    ...(context.getManifestChunks ? { getManifestChunks: guard(context.getManifestChunks) } : {}),
  };
}

export async function createWikiSessionResponse(
  request: Request,
  context: WikiApiContext,
) {
  const scope = requestedScope(request);

  if (scope === "public") {
    const identity = context.publicIdentity ?? makePublicWikiSessionIdentity(context.siteSlug);
    return Response.json(identity, {
      headers: decorate(context, {
        "Cache-Control": "public, max-age=300",
        Vary: "Accept, x-site-slug",
        "X-Wiki-Cache-Scope": "public",
      }),
    });
  }

  const sessionUser = await context.getSessionUser(request);
  if (!sessionUser) {
    // Automatic readers can select public in this same response. This decision
    // depends on the current cookie, so even its public result is never shared.
    if (new URL(request.url).searchParams.get("fallback") === "public") {
      return Response.json(context.publicIdentity ?? makePublicWikiSessionIdentity(context.siteSlug), {
        headers: decorate(context, {
          "Cache-Control": "private, no-store",
          Vary: "Accept, Cookie, x-site-slug",
          "X-Wiki-Cache-Scope": "public",
        }),
      });
    }
    return Response.json(
      { error: "Session scope requires a signed-in wiki session" },
      {
        status: 401,
        headers: decorate(context, {
          "Cache-Control": "private, no-store",
          "X-Wiki-Cache-Scope": "session",
        }),
      },
    );
  }

  const allowedSlugs = context.access
    ? await context.access.getAllowedSlugs(sessionUser).catch((error) => {
        context.logger?.warn("[wiki session] Failed to compute access-aware cache key", error);
        return [] as string[];
      })
    : [];
  const accessHash = hashJson([...allowedSlugs].sort());
  const hash = userHash(context.siteSlug, `${sessionUser._id}:${accessHash}`);
  const identity: WikiSessionIdentity = {
    siteSlug: context.siteSlug,
    scope,
    authenticated: true,
    cacheVersion: WIKI_SESSION_CACHE_VERSION,
    cacheKey: `${context.siteSlug}:session:${hash}:${WIKI_SESSION_CACHE_VERSION}`,
    userHash: hash,
  };

  return Response.json(identity, {
    headers: decorate(context, {
      "Cache-Control": "private, no-store",
      Vary: "Accept, Cookie, x-site-slug",
      "X-Wiki-Cache-Scope": "session",
    }),
  });
}

export async function createWikiManifestResponse(
  request: Request,
  context: WikiApiContext,
) {
  context = withManifestAccessCache(context);
  const scope = requestedScope(request);
  const url = new URL(request.url);
  const known = url.searchParams.get("known")?.slice(0, 128) || null;
  // `have=<manifestHash>`: the validator as a query parameter, because the
  // platform strips If-None-Match before the function runs. A match answers
  // 204 with a fresh token instead of the body.
  const have = url.searchParams.get("have")?.slice(0, 128) || null;
  // The fence read overlaps the session lookup: the 204 answer costs one round trip.
  const knownState = known && scope === "session" && context.access?.getManifestState
    ? context.access.getManifestState().catch(() => null) : null;
  const sessionUser = await requireSessionIfNeeded(request, context, scope);

  if (scope === "session" && !sessionUser) {
    return Response.json(
      { error: "Session scope requires a signed-in wiki session" },
      {
        status: 401,
        headers: decorate(context, { "Cache-Control": "private, no-store" }),
      },
    );
  }

  let knownResult: "mismatch" | "unavailable" | null = known ? "unavailable" : null;
  if (knownState && sessionUser) {
    const state = await knownState;
    const current = state ? sessionKnownToken(context.siteSlug, sessionUser._id, state) : null;
    if (current && current === known) return knownUnchangedResponse(context, scope, current);
    if (current) knownResult = "mismatch";
  }

  const phase = (name: Parameters<NonNullable<WikiApiContext["onManifestPhase"]>>[0], started: number) => {
    try { context.onManifestPhase?.(name, performance.now() - started); } catch { /* Profiling cannot fail readers. */ }
  };
  // `root=1`: a v3-capable client. Without a current root the answer is the
  // legacy manifest, exactly as an older server would give it.
  const rootForm = url.searchParams.get("root") === "1";
  if (scope === "public") {
    const root = await currentRoot(context);
    if (root) {
      try {
        const token = publicKnownToken(context.siteSlug, root.root.rootHash, context.publicSubset?.name ?? null);
        if (known === token) return knownUnchangedResponse(context, scope, token);
        if (known) knownResult = "mismatch";
        if (context.publicSubset) {
          return withKnownHeaders(await subsetManifestResponse(request, context, chunkSubsetBase(context, root, context.publicSubset), context.publicSubset, phase, { have, token }), token, knownResult);
        }
        if (rootForm) return await publicRootResponse(request, context, root, { have, token, knownResult });
        return withKnownHeaders(await chunkManifestResponse(request, context, root, phase, { have, token }), token, knownResult);
      } catch {
        // Unverifiable or missing chunks: the v2 snapshot, then the live path.
        reportFallback(context, "chunks-unavailable");
        knownResult = known ? "unavailable" : null;
      }
    }
  }
  if (scope === "public" && context.getManifestSnapshot) {
    try {
      const snapshot = await context.getManifestSnapshot();
      const token = snapshot ? publicKnownToken(context.siteSlug, snapshot.hash, context.publicSubset?.name ?? null) : null;
      if (token && known === token) return knownUnchangedResponse(context, scope, token);
      if (token && known) knownResult = "mismatch";
      if (snapshot && context.publicSubset) {
        // Any doubt (unverifiable snapshot, parse failure) throws to the live path.
        return withKnownHeaders(await subsetManifestResponse(request, context, snapshotSubsetBase(context, snapshot), context.publicSubset, phase, { have, token }), token, knownResult);
      }
      if (snapshot) {
        const headers = representationHeaders(decorate(context, { ...cacheHeaders(scope, snapshot.hash), "Content-Type": "application/json", "X-Wiki-Manifest-Source": "snapshot",
          ...(token ? { [WIKI_KNOWN_HEADER]: token } : {}), ...(knownResult ? { "X-Wiki-Known-Result": knownResult } : {}) }));
        // The validator is the snapshot hash, so revalidation needs no storage read.
        if (have === snapshot.hash && token) return knownUnchangedResponse(context, scope, token, "have-match");
        if (ifNoneMatchMatches(request, snapshot.hash)) return new Response(null, { status: 304, headers });
        const compact = url.searchParams.get("format") === "compact-v1";
        const gzipAccepted = acceptsGzip(request);
        const format = compact ? "compact-v1" : "full";
        const encode = () => persistedEncoding(context, gzipAccepted ? artifactKey(context.siteSlug, snapshot.hash, format) : null, async () => {
          const bytes = await snapshot.read();
          // Decode, compact, re-serialize and compress depend only on the hash,
          // the wire format and the negotiated encoding.
          const encodeStarted = performance.now();
          const json = await new Response(bytes).text();
          const encoded = await encodeContent(
            compact ? JSON.stringify(compactWikiManifest(parseWikiManifest(JSON.parse(json)))) : json,
            gzipAccepted);
          phase("snapshot-encode", encodeStarted);
          return encoded;
        });
        const encoded = context.manifestSnapshotCache
          ? await context.manifestSnapshotCache.get("response",
              `${context.siteSlug}:${snapshot.hash}:${format}:${gzipAccepted ? "gzip" : "identity"}`,
              encode, value => typeof value.body === "string" ? value.body.length : value.body.byteLength)
          : await encode();
        return encodedResponse(encoded, headers);
      }
    } catch {
      // A missing, stale, failed or retired snapshot uses the normal live path.
      // Never serve stale visibility metadata just to keep the fast path running.
    }
  }
  const readStarted = performance.now();
  const includeSensitive = scope === "session" && Boolean(sessionUser);
  let pageResult: Awaited<ReturnType<typeof listManifestPages>>;
  let assets: WikiManifestAsset[];
  let listedAssetVersions: Array<[string, string]> | undefined;
  let partialManifest = false;
  let fence: WikiManifestState | null = null;
  let overlay: OverlayManifest | null = null;
  if (includeSensitive && sessionUser && context.access?.listSessionManifestOverlay) {
    const started = performance.now();
    try {
      const result = await withTimeout((signal) => overlayManifest(cancellableContext(context, signal), sessionUser, rootForm),
        MANIFEST_TIMEOUT_MS, "Wiki session overlay");
      if (result?.kind === "root") {
        const token = sessionKnownToken(context.siteSlug, sessionUser._id, result.read.fence);
        const response = await sessionRootResponse(request, context, result.root, result.read, { have, token, knownResult });
        if (response) { phase("overlay", started); return response; }
        // The overlay disagreed with the public base: the legacy manifest.
        overlay = await legacyOverlayManifest(context, result.read);
      } else {
        overlay = result?.manifest ?? null;
      }
    } catch {
      reportFallback(context, "private-query");
    }
    phase("overlay", started);
  }
  if (overlay) {
    pageResult = overlay.pages;
    assets = overlay.assets;
    fence = overlay.fence;
  } else try {
    const [nextPageResult, assetResult, versionResult] = await withTimeout(
      (signal) => {
        const live = cancellableContext(context, signal);
        // Separate phases show which side of the parallel read is the long pole.
        const timed = async <T,>(name: "overlay" | "assets", work: Promise<T>) => {
          const started = performance.now();
          try { return await work; } finally { phase(name, started); }
        };
        return Promise.all([
          timed("overlay", includeSensitive && sessionUser ? sessionManifestPages(live, sessionUser) : listManifestPages(live, false)),
          timed("assets", listAssets(live, includeSensitive && Boolean(context.access), sessionUser)),
          !includeSensitive && context.manifestAssetVersions ? listPageAssetVersions(live) : undefined,
        ]);
      },
      MANIFEST_TIMEOUT_MS,
      "Wiki manifest generation",
    );
    pageResult = nextPageResult;
    assets = assetResult.assets;
    listedAssetVersions = versionResult;
    partialManifest = !assetResult.complete;
  } catch (error) {
    context.logger?.warn("[wiki manifest] Full manifest unavailable; using bounded fallback", error);
    try {
      const fallback = await boundedManifestFallback(context, includeSensitive && Boolean(context.access));
      pageResult = { pages: fallback.pages, source: fallback.source };
      assets = includeSensitive && context.access
        ? await filterAssetsForUser(context, sessionUser, fallback.assets)
        : fallback.assets.map(publicManifestAsset);
      partialManifest = true;
    } catch (fallbackError) {
      context.logger?.error("[wiki manifest] Reliable manifest metadata unavailable", fallbackError);
      return Response.json(
        { error: "Reliable wiki manifest metadata is unavailable" },
        { status: 503, headers: decorate(context, { "Cache-Control": "no-store" }) },
      );
    }
  }
  phase("read", readStarted);
  const { source } = pageResult;
  let pages = pageResult.pages;
  if (source !== "snapshot-overlay" && source !== "chunks-overlay") {
    const filterStarted = performance.now();
    pages = await filterReadablePages(context, sessionUser, pageResult.pages);
    phase("filter", filterStarted);
  }
  // snapshot-overlay rows are the verified public base plus this request's own
  // fresh allowed-pages query, so re-checking them one by one adds nothing.

  // Only versions of pages this response lists; never another scope's slugs.
  const assetVersions = versionsForPages(pageResult.assetVersions ?? listedAssetVersions, pages);
  const derive = () => {
    const treeStarted = performance.now();
    const compactTree = buildCompactTreeFromManifest(pages, assets.filter(isListedManifestAsset));
    phase("tree", treeStarted);
    const manifestCore = wikiManifestCore({
      schemaVersion: WIKI_MANIFEST_SCHEMA_VERSION,
      siteSlug: context.siteSlug,
      scope,
      compactTree,
      pages,
      assets,
      assetVersions,
    });
    const hashStarted = performance.now();
    const manifestHash = hashJson(manifestCore);
    phase("hash", hashStarted);
    return { ...manifestCore, manifestHash, generatedAt: new Date().toISOString() } satisfies WikiManifest;
  };
  // A session response is a pure function of the verified public base and this
  // request's freshly read overlay rows and assets. Key the memo by the content
  // of those fresh inputs (never by user identity): access was just evaluated,
  // so a revoked or changed grant yields different inputs and a different key.
  const derivedKey = pageResult.base && !partialManifest && context.manifestSnapshotCache
    ? `${context.siteSlug}:session:${pageResult.base.hash}:${fullHashJson([pageResult.base.overlay.slice().sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0), assets])}`
    : null;
  // Only the one-transaction overlay proves which fence these rows belong to.
  const token = fence && sessionUser && !partialManifest ? sessionKnownToken(context.siteSlug, sessionUser._id, fence) : null;
  return withKnownHeaders(await serveDerivedManifest(request, context, { scope, source, partial: partialManifest, derive, key: derivedKey, phase, have, token }), token, knownResult);
}

// P10: gzip bytes of a public representation, durable across instances.
const ARTIFACT_VERSION = 1;
function artifactKey(siteSlug: string, snapshotHash: string, variant: string) {
  return `manifest/v${ARTIFACT_VERSION}-s${WIKI_MANIFEST_SCHEMA_VERSION}/${siteSlug}/${snapshotHash}/${variant}.json.gz`;
}

async function persistedEncoding(context: WikiApiContext, key: string | null, encode: () => Promise<EncodedContent>): Promise<EncodedContent> {
  const store = key ? context.manifestArtifacts : undefined;
  if (store && key) {
    const stored = await store.get(key).catch(() => null);
    if (stored) return { body: stored, gzip: true };
  }
  const encoded = await encode();
  if (store && key && encoded.gzip && typeof encoded.body !== "string") {
    try { store.put(key, encoded.body); } catch { /* Persistence is an optimization. */ }
  }
  return encoded;
}

type DerivedManifestOptions = {
  scope: WikiScope;
  source: string;
  partial: boolean;
  derive: () => WikiManifest | Promise<WikiManifest>;
  /** Memo key for derive() and its encoded forms. null disables caching. */
  key: string | null;
  phase: (name: "serialize", started: number) => void;
  /** The client's manifest hash (`?have=`) and the token for this response. */
  have?: string | null;
  token?: string | null;
};

// Shared tail: validator check, serialization and per-format/encoding bytes.
async function serveDerivedManifest(request: Request, context: WikiApiContext, options: DerivedManifestOptions) {
  const { scope, key } = options;
  const cache = key ? context.manifestSnapshotCache : undefined;
  let computed = false;
  const derive = async () => { computed = true; return options.derive(); };
  const manifest = cache
    ? await cache.get("derived", key!, derive, value => value.pages.length * 300 + value.assets.length * 120)
    : await derive();
  const responseCacheHeaders = options.partial
    ? provisionalManifestHeaders(scope, manifest.manifestHash)
    : cacheHeaders(scope, manifest.manifestHash);
  // A memoized derivation reports `-cached` so traces separate the two costs.
  const source = cache && !computed ? `${options.source}-cached` : options.source;
  const headers = decorate(context, { ...responseCacheHeaders, "X-Wiki-Manifest-Source": source });
  if (options.have && !options.partial && options.have === manifest.manifestHash) {
    return knownUnchangedResponse(context, scope, options.token ?? null, "have-match");
  }
  if (ifNoneMatchMatches(request, manifest.manifestHash)) {
    return new Response(null, { status: 304, headers: representationHeaders(headers) });
  }
  const compact = new URL(request.url).searchParams.get("format") === "compact-v1";
  const gzipAccepted = acceptsGzip(request);
  const encode = async () => {
    const started = performance.now();
    const encoded = await encodeContent(manifestJson(request, manifest), gzipAccepted);
    options.phase("serialize", started);
    return encoded;
  };
  const encoded = cache
    ? await cache.get("response", `${key}:${compact ? "compact-v1" : "full"}:${gzipAccepted ? "gzip" : "identity"}`,
        encode, value => typeof value.body === "string" ? value.body.length : value.body.byteLength)
    : await encode();
  return encodedResponse(encoded, headers);
}

/** A verified public base, from a v2 snapshot or a v3 root's chunks. */
type PublicBase = Pick<WikiManifest, "pages" | "assets" | "assetVersions" | "generatedAt">;
type SubsetBase = { hash: string; source: "snapshot" | "chunks"; load: () => Promise<PublicBase> };

function snapshotSubsetBase(context: WikiApiContext, snapshot: PublicSnapshot): SubsetBase {
  return { hash: snapshot.hash, source: "snapshot", load: async () => (await loadVerifiedBase(context, snapshot)).raw };
}

function chunkSubsetBase(context: WikiApiContext, root: VerifiedRoot, subset: WikiPublicSubset): SubsetBase {
  return { hash: root.root.rootHash, source: "chunks", load: () => loadChunkBase(context, root, subset.prefixes) };
}

// A public subset (education) filtered out of the verified public base and
// rebuilt/hashed the way the live path does, so its validator is identical.
async function subsetManifestResponse(
  request: Request,
  context: WikiApiContext,
  base: SubsetBase,
  subset: WikiPublicSubset,
  phase: (name: "snapshot-derive" | "serialize", started: number) => void,
  known: { have: string | null; token: string | null } = { have: null, token: null },
) {
  const raw = await base.load();
  const derive = () => {
    const started = performance.now();
    const pages = raw.pages.filter(page => subset.includePage(page));
    const assets = raw.assets.filter(asset => subset.includeAsset(asset));
    const core = wikiManifestCore({ schemaVersion: WIKI_MANIFEST_SCHEMA_VERSION, siteSlug: context.siteSlug, scope: "public" as const,
      compactTree: buildCompactTreeFromManifest(pages, assets.filter(isListedManifestAsset)), pages, assets,
      assetVersions: versionsForPages(raw.assetVersions, pages) });
    const manifest: WikiManifest = { ...core, manifestHash: hashJson(core), generatedAt: raw.generatedAt };
    phase("snapshot-derive", started);
    return manifest;
  };
  return serveDerivedManifest(request, context, { scope: "public", source: `${base.source}-${subset.name}`, partial: false, derive,
    key: context.manifestSnapshotCache ? `${context.siteSlug}:${base.hash}:${subset.name}` : null, phase, ...known });
}

// --- v3: the chunked manifest (W1) ------------------------------------------
//
// A format-3 site's public manifest is a small root plus immutable,
// content-addressed chunks (./manifest-chunks.ts). Readers that send
// `root=1` get the root and fetch the chunks they lack from
// `/api/wiki/manifest/chunk/<hash>`; everyone else gets the legacy manifest,
// assembled here from verified chunks. Every chunk is checked against its hash
// and its root entry before anything trusts it, and the root against its own
// hash, which binds the site. Anything that fails verification falls back to
// the v2 snapshot path and then the live path, as a bad v2 snapshot does.

/** The most hashes one `getManifestChunks` call and one batch request may name. */
export const MANIFEST_CHUNK_BATCH_LIMIT = 32;
const CHUNK_FETCH_CONCURRENCY = 4;
const CHUNK_HASH = /^[0-9a-f]{24}$/;

type VerifiedRoot = { root: ManifestRoot; revision: number; generatedAt: string };

function reportSpan(context: WikiApiContext, name: WikiManifestSpan, started: number, attributes: Record<string, string | number | boolean>) {
  try { context.onManifestSpan?.(name, performance.now() - started, attributes); } catch { /* Telemetry cannot fail readers. */ }
}

function isChunkEntry(value: unknown): value is ChunkEntry {
  return Array.isArray(value) && value.length === 4 && typeof value[0] === "string" && typeof value[1] === "string" &&
    CHUNK_HASH.test(value[1]) && Number.isInteger(value[2]) && (value[2] as number) > 0 && Number.isInteger(value[3]) && (value[3] as number) > 0;
}

function verifyRoot(context: WikiApiContext, record: WikiManifestRootRecord): VerifiedRoot {
  const fail = () => { throw new Error("Invalid manifest root"); };
  if (record.rootVersion !== MANIFEST_ROOT_VERSION || record.ruleId !== CHUNK_RULE.id ||
      record.schemaVersion !== WIKI_MANIFEST_SCHEMA_VERSION || typeof record.sections !== "string" ||
      !Number.isFinite(record.generatedAt)) fail();
  const parsed = JSON.parse(record.sections) as Record<string, { depth?: unknown; entries?: unknown } | undefined>;
  const sections = {} as Record<Section, ManifestRootSection>;
  for (const section of MANIFEST_SECTIONS) {
    const value = parsed?.[section];
    // Depth 2 (index chunks) is reserved; this server reads depth 1 only (D1).
    if (!value || value.depth !== 1 || !Array.isArray(value.entries) || !value.entries.every(isChunkEntry)) fail();
    const entries = value!.entries as ChunkEntry[];
    for (let i = 1; i < entries.length; i++) if (compareKeys(entries[i - 1]![0], entries[i]![0]) >= 0) fail();
    sections[section] = { depth: 1, entries };
  }
  // The root hash covers the site slug and scope, so a root for another site
  // (or a tampered one) never verifies here.
  const root: ManifestRoot = { rootVersion: MANIFEST_ROOT_VERSION, ruleId: CHUNK_RULE.id, schemaVersion: record.schemaVersion,
    siteSlug: context.siteSlug, scope: "public", sections, rootHash: record.rootHash };
  if (!verifyManifestRoot(root)) fail();
  return { root, revision: record.revision, generatedAt: new Date(record.generatedAt).toISOString() };
}

/** The verified current root, or null for the v2 path. Never throws. */
async function currentRoot(context: WikiApiContext): Promise<VerifiedRoot | null> {
  if (!context.getManifestRoot || !context.getManifestChunks) return null;
  let record: WikiManifestRootRecord | null;
  try {
    record = await context.getManifestRoot();
  } catch {
    reportFallback(context, "root-unavailable");
    return null;
  }
  if (!record) return null;
  try {
    return verifyRoot(context, record);
  } catch {
    reportFallback(context, "root-invalid");
    return null;
  }
}

type LoadedChunk = { section: string; body: string; rows: AnyRow[] | ChunkEntry[] };

class MissingChunkError extends Error {}

/** A stored chunk checked against its hash, parsed, ordered, and (pages) public only. */
function verifyChunk(hash: string, record: WikiManifestChunkRecord): LoadedChunk {
  const fail = (): never => { throw new Error("Invalid manifest chunk"); };
  if (!record || record.hash !== hash || typeof record.body !== "string" || sha256Hex24Sync(record.body) !== hash) fail();
  const section = record.section;
  if (section === "index") {
    const rows = JSON.parse(record.body) as unknown;
    if (!Array.isArray(rows) || !rows.every(isChunkEntry)) fail();
    return { section, body: record.body, rows: rows as ChunkEntry[] };
  }
  if (!(MANIFEST_SECTIONS as readonly string[]).includes(section)) fail();
  const rows = parseChunkBody(section as Section, record.body);
  if (rows.length === 0) fail();
  for (let i = 1; i < rows.length; i++) {
    if (compareKeys(rowKey(section as Section, rows[i - 1]!), rowKey(section as Section, rows[i]!)) >= 0) fail();
  }
  // Chunks are public-scope rows only; a sensitive page here is a builder bug.
  if (section === "pages" && (rows as PageRow[]).some(row => row[5] !== false)) fail();
  return { section, body: record.body, rows };
}

type ChunkLoader = {
  /** The verified chunk, or null when this site has no chunk with that hash. */
  load(hash: string): Promise<LoadedChunk | null>;
  readonly stats: { requested: number; backend: number; missing: number };
};

/**
 * Loads chunks through the per-instance cache (kind `chunk`, keyed by site and
 * hash). Misses requested in the same tick share backend calls of up to
 * `MANIFEST_CHUNK_BATCH_LIMIT` hashes, at most `CHUNK_FETCH_CONCURRENCY` at once.
 */
function chunkLoader(context: WikiApiContext): ChunkLoader {
  const stats = { requested: 0, backend: 0, missing: 0 };
  let queue: Array<{ hash: string; resolve: (record: WikiManifestChunkRecord | null) => void; reject: (error: unknown) => void }> = [];
  const flush = async () => {
    const batch = queue;
    queue = [];
    const groups: Array<typeof batch> = [];
    for (let i = 0; i < batch.length; i += MANIFEST_CHUNK_BATCH_LIMIT) groups.push(batch.slice(i, i + MANIFEST_CHUNK_BATCH_LIMIT));
    await mapWithConcurrency(groups, CHUNK_FETCH_CONCURRENCY, async (group) => {
      try {
        const records = await context.getManifestChunks!(group.map(item => item.hash));
        if (!Array.isArray(records) || records.length !== group.length) throw new Error("Invalid chunk batch");
        group.forEach((item, index) => item.resolve(records[index] ?? null));
      } catch (error) {
        for (const item of group) item.reject(error);
      }
    });
  };
  const fetchRecord = (hash: string) => new Promise<WikiManifestChunkRecord | null>((resolve, reject) => {
    if (queue.length === 0) queueMicrotask(() => void flush());
    queue.push({ hash, resolve, reject });
  });
  const read = async (hash: string) => {
    stats.backend++;
    const record = await fetchRecord(hash);
    // Unknown now does not mean unknown later: never cache a miss.
    if (!record) throw new MissingChunkError("Unknown manifest chunk");
    return verifyChunk(hash, record);
  };
  return {
    stats,
    async load(hash) {
      stats.requested++;
      if (!context.getManifestChunks || !CHUNK_HASH.test(hash)) { stats.missing++; return null; }
      try {
        return context.manifestSnapshotCache
          ? await context.manifestSnapshotCache.get("chunk", `${context.siteSlug}:${hash}`, () => read(hash), chunk => chunk.body.length * 4)
          : await read(hash);
      } catch (error) {
        if (error instanceof MissingChunkError) { stats.missing++; return null; }
        throw error;
      }
    },
  };
}

type SectionRowOf<S extends Section> = S extends "pages" ? PageRow : S extends "assets" ? AssetRow : DirRow;

/** The rows of `entries` (a slice of one section of a verified root), each
 * chunk checked against its entry: section, count, first key, and that its
 * keys stay below the next entry's start. */
async function loadSectionRows<S extends Section>(context: WikiApiContext, loader: ChunkLoader, section: S, entries: readonly ChunkEntry[],
  next: (index: number) => string | undefined = index => entries[index + 1]?.[0]): Promise<Array<SectionRowOf<S>>> {
  const chunks = await Promise.all(entries.map(entry => loader.load(entry[1])));
  const rows: Array<SectionRowOf<S>> = [];
  chunks.forEach((chunk, index) => {
    if (!chunk) throw new MissingChunkError("Unknown manifest chunk");
    const entry = entries[index]!;
    const chunkRows = chunk.rows as Array<SectionRowOf<S>>;
    const limit = next(index);
    if (chunk.section !== section || chunkRows.length !== entry[2] || rowKey(section, chunkRows[0]!) !== entry[0] ||
        (limit !== undefined && compareKeys(rowKey(section, chunkRows[chunkRows.length - 1]!), limit) >= 0)) {
      throw new Error("Manifest chunk does not match its root entry");
    }
    for (const row of chunkRows) rows.push(row);
  });
  return rows;
}

/** Entries of one section whose key range can hold a key starting with one of `prefixes`. */
function entriesForPrefixes(entries: readonly ChunkEntry[], prefixes: readonly string[]) {
  const keep = new Set<number>();
  for (const prefix of prefixes) {
    // The chunk holding `prefix` itself, then every chunk whose start is in
    // the prefix's range. A start past the prefix that does not begin with it
    // is past every key that does.
    for (let index = Math.max(0, locate(entries, prefix)); index < entries.length; index++) {
      const start = entries[index]![0];
      if (compareKeys(start, prefix) > 0 && !start.startsWith(prefix)) break;
      keep.add(index);
    }
  }
  return [...keep].sort((a, b) => a - b);
}

const jsOrder = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

type ChunkBase = PublicBase & { hash: string; bytes: number };

/**
 * The public base of a verified root, in the v2 snapshot's shape: pages in JS
 * slug order with their asset versions split back out (`assetVersions`), PDFs
 * in path order. With `prefixes`, only chunks overlapping them are loaded (a
 * public subset filters the result further). Cached per root (kind `root`).
 */
function loadChunkBase(context: WikiApiContext, verified: VerifiedRoot, prefixes?: readonly string[]): Promise<ChunkBase> {
  const { rootHash, sections } = verified.root;
  const load = async (): Promise<ChunkBase> => {
    const started = performance.now();
    const loader = chunkLoader(context);
    const pick = (section: "pages" | "assets") => {
      const entries = sections[section].entries;
      if (!prefixes) return { entries, next: (index: number) => entries[index + 1]?.[0] };
      const indexes = entriesForPrefixes(entries, prefixes);
      return { entries: indexes.map(index => entries[index]!), next: (index: number) => entries[indexes[index]! + 1]?.[0] };
    };
    const pageSlice = pick("pages"), assetSlice = pick("assets");
    const [pageRows, assetRows] = await Promise.all([
      loadSectionRows(context, loader, "pages", pageSlice.entries, pageSlice.next),
      loadSectionRows(context, loader, "assets", assetSlice.entries, assetSlice.next),
    ]);
    const pages = pageRows.map(row => pageFromRow(row).page).sort((a, b) => jsOrder(a.slug, b.slug));
    const assets = assetRows.map(assetFromRow).sort((a, b) => jsOrder(a.path, b.path));
    const bytes = [...pageSlice.entries, ...assetSlice.entries].reduce((sum, entry) => sum + entry[3], 0);
    reportSpan(context, "base-assemble", started, {
      chunks: pageSlice.entries.length + assetSlice.entries.length, "chunks.backend": loader.stats.backend,
      rows: pageRows.length + assetRows.length, bytes, subset: Boolean(prefixes),
    });
    return { hash: rootHash, pages, assets, assetVersions: assetVersionsFromPageRows(pageRows), generatedAt: verified.generatedAt, bytes: bytes * 3 };
  };
  const key = `${context.siteSlug}:${rootHash}${prefixes ? `:prefixes:${hashJson([...prefixes].sort())}` : ""}`;
  return context.manifestSnapshotCache ? context.manifestSnapshotCache.get("root", key, load, base => base.bytes) : load();
}

// The legacy manifest for a format-3 site: what the v2 builder would have
// stored for the same content, rebuilt from the verified chunks. Its hash is
// computed like v2's, so a client switching paths keeps its validator when
// the content agrees.
async function chunkManifestResponse(
  request: Request,
  context: WikiApiContext,
  root: VerifiedRoot,
  phase: (name: "snapshot-derive" | "serialize", started: number) => void,
  known: { have: string | null; token: string | null },
) {
  const base = await loadChunkBase(context, root);
  const derive = () => {
    const started = performance.now();
    const core = wikiManifestCore({ schemaVersion: WIKI_MANIFEST_SCHEMA_VERSION, siteSlug: context.siteSlug, scope: "public" as const,
      compactTree: buildCompactTreeFromManifest(base.pages, base.assets.filter(isListedManifestAsset)), pages: base.pages, assets: base.assets,
      assetVersions: base.assetVersions });
    const manifest: WikiManifest = { ...core, manifestHash: hashJson(core), generatedAt: base.generatedAt };
    phase("snapshot-derive", started);
    return manifest;
  };
  return serveDerivedManifest(request, context, { scope: "public", source: "chunks", partial: false, derive,
    key: context.manifestSnapshotCache ? `${context.siteSlug}:root:${root.root.rootHash}` : null, phase, ...known });
}

/** Design §4.1 `wireFormat: "root-v1"`. */
export type WikiManifestRootResponse = {
  wireFormat: "root-v1";
  schemaVersion: number;
  siteSlug: string;
  scope: WikiScope;
  /** public: the root hash. session: a hash of the root hash and the overlay hash. */
  manifestHash: string;
  generatedAt: string;
  rootVersion: number;
  ruleId: number;
  sections: Record<Section, ManifestRootSection>;
  /** Session only. `unchanged` when the request's `overlayHave` named this hash. */
  overlay?: { hash: string; pages: PageRow[]; assets: Array<[kind: WikiManifestAsset["kind"], path: string, contentHash: string | null, size: number | null]> } |
    { hash: string; unchanged: true };
};

function rootResponseBody(context: WikiApiContext, verified: VerifiedRoot, scope: WikiScope, manifestHash: string,
  overlay?: WikiManifestRootResponse["overlay"]): WikiManifestRootResponse {
  const { root } = verified;
  return { wireFormat: "root-v1", schemaVersion: root.schemaVersion, siteSlug: context.siteSlug, scope, manifestHash,
    generatedAt: verified.generatedAt, rootVersion: root.rootVersion, ruleId: root.ruleId, sections: root.sections,
    ...(overlay ? { overlay } : {}) };
}

type RootKnown = { have: string | null; token: string | null; knownResult: string | null };

async function publicRootResponse(request: Request, context: WikiApiContext, verified: VerifiedRoot, known: RootKnown) {
  const started = performance.now();
  const hash = verified.root.rootHash;
  const headers = representationHeaders(decorate(context, { ...cacheHeaders("public", hash), "Content-Type": "application/json", "X-Wiki-Manifest-Source": "root",
    ...(known.token ? { [WIKI_KNOWN_HEADER]: known.token } : {}), ...(known.knownResult ? { "X-Wiki-Known-Result": known.knownResult } : {}) }));
  // The validator is the root hash: revalidation reads no chunk.
  if (known.have === hash && known.token) return knownUnchangedResponse(context, "public", known.token, "have-match");
  if (ifNoneMatchMatches(request, hash)) return new Response(null, { status: 304, headers });
  const gzipAccepted = acceptsGzip(request);
  const encode = () => encodeContent(JSON.stringify(rootResponseBody(context, verified, "public", hash)), gzipAccepted);
  const encoded = context.manifestSnapshotCache
    ? await context.manifestSnapshotCache.get("response", `${context.siteSlug}:root-v1:${hash}:${gzipAccepted ? "gzip" : "identity"}`,
        encode, value => typeof value.body === "string" ? value.body.length : value.body.byteLength)
    : await encode();
  reportSpan(context, "root", started, { scope: "public", source: "root", bytes: encodedBytes(encoded), gzip: encoded.gzip,
    entries: MANIFEST_SECTIONS.reduce((sum, section) => sum + verified.root.sections[section].entries.length, 0) });
  return encodedResponse(encoded, headers);
}

function encodedBytes(encoded: EncodedContent) {
  return typeof encoded.body === "string" ? Buffer.byteLength(encoded.body) : encoded.body.byteLength;
}

/**
 * A signed-in root response (D6): the public root's sections plus this
 * user's rows inline. Overlay pages are the user's allowed sensitive pages;
 * overlay assets are the visible assets the public base does not list. The
 * public base's PDFs must all be visible to the user with the same hashes
 * (they were read at one fence); otherwise this returns null and the caller
 * serves the legacy manifest.
 */
async function sessionRootResponse(request: Request, context: WikiApiContext, verified: VerifiedRoot, read: OverlayRead, known: RootKnown) {
  const started = performance.now();
  const baseAssets = await loadSectionRows(context, chunkLoader(context), "assets", verified.root.sections.assets.entries);
  const visible = [...read.assets, ...(read.filesSupported ? read.files.filter(asset => isManifestFileAssetPath(asset.path)) : [])];
  const visiblePdfs = new Map(read.assets.map(asset => [asset.path, asset]));
  for (const row of baseAssets) {
    const asset = visiblePdfs.get(row[1]);
    if (!asset || asset.contentHash !== row[2]) { reportFallback(context, "root-overlay-mismatch"); return null; }
  }
  const inBase = new Set(baseAssets.map(row => row[1]));
  const assets = visible.filter(asset => !(asset.kind === "pdf" && inBase.has(asset.path)))
    .map(asset => [asset.kind, asset.path, asset.contentHash, asset.size] as [WikiManifestAsset["kind"], string, string | null, number | null])
    .sort((a, b) => compareKeys(a[1], b[1]) || jsOrder(a[0], b[0]));
  const pages = read.overlay.map(page => toPageRow(page)).sort((a, b) => compareKeys(a[0], b[0]));
  if (new Set(pages.map(row => row[0])).size !== pages.length) throw new Error("Manifest membership changed");
  const overlayHash = sha256Hex24Sync(JSON.stringify([pages, assets]));
  const manifestHash = sha256Hex24Sync(JSON.stringify([verified.root.rootHash, overlayHash]));
  const headers = representationHeaders(decorate(context, { ...cacheHeaders("session", manifestHash), "Content-Type": "application/json",
    "X-Wiki-Manifest-Source": "root-overlay",
    ...(known.token ? { [WIKI_KNOWN_HEADER]: known.token } : {}), ...(known.knownResult ? { "X-Wiki-Known-Result": known.knownResult } : {}) }));
  if (known.have === manifestHash) return knownUnchangedResponse(context, "session", known.token, "have-match");
  if (ifNoneMatchMatches(request, manifestHash)) return new Response(null, { status: 304, headers });
  const overlayHave = new URL(request.url).searchParams.get("overlayHave")?.slice(0, 128) || null;
  const elided = overlayHave === overlayHash;
  const body = rootResponseBody(context, verified, "session", manifestHash,
    elided ? { hash: overlayHash, unchanged: true } : { hash: overlayHash, pages, assets });
  const encoded = await encodeContent(JSON.stringify(body), acceptsGzip(request));
  reportSpan(context, "root", started, { scope: "session", source: "root-overlay", bytes: encodedBytes(encoded), gzip: encoded.gzip,
    overlay: elided ? "unchanged" : "inline", "overlay.pages": pages.length, "overlay.assets": assets.length });
  return encodedResponse(encoded, headers);
}

function chunkNotFound(context: WikiApiContext) {
  return Response.json({ error: "Unknown manifest chunk" }, {
    status: 404, headers: decorate(context, { "Cache-Control": "private, no-store", Vary: "Accept, x-site-slug" }),
  });
}

/**
 * `GET /api/wiki/manifest/chunk/<hash>`: one chunk body, a JSON array of rows.
 * The route requires the site's password gate like the manifest itself
 * (chunks hold public-scope rows only). A chunk is immutable for its hash, so
 * it takes P11's versioned-read headers (`versionedCacheHeaders`, the rule for
 * `?v=` page bodies): a year, `immutable`, always `private`, and
 * `X-Wiki-Version: match`, which the gate honours. Unknown here (never
 * stored, swept, or another site's) is 404.
 */
export async function createWikiManifestChunkResponse(request: Request, context: WikiApiContext, hash: string) {
  const started = performance.now();
  const loader = chunkLoader(context);
  let chunk: LoadedChunk | null;
  try {
    chunk = await loader.load(hash);
  } catch {
    reportSpan(context, "chunk", started, { outcome: "invalid", batch: false, requested: 1 });
    return Response.json({ error: "Manifest chunk unavailable" }, { status: 503, headers: decorate(context, { "Cache-Control": "private, no-store" }) });
  }
  if (!chunk) {
    reportSpan(context, "chunk", started, { outcome: "missing", batch: false, requested: 1 });
    return chunkNotFound(context);
  }
  const headers = representationHeaders(decorate(context, { ...versionedCacheHeaders(cacheHeaders("public", hash)), "Content-Type": "application/json" }));
  if (ifNoneMatchMatches(request, hash)) return new Response(null, { status: 304, headers });
  const gzipAccepted = acceptsGzip(request);
  const body = chunk.body;
  const encoded = gzipAccepted && context.manifestSnapshotCache
    ? await context.manifestSnapshotCache.get("chunk", `${context.siteSlug}:${hash}:gzip`, () => encodeContent(body, true), encodedBytes)
    : await encodeContent(body, gzipAccepted);
  reportSpan(context, "chunk", started, { outcome: "served", batch: false, requested: 1, hit: loader.stats.backend ? "backend" : "memory",
    bytes: encodedBytes(encoded), gzip: encoded.gzip });
  return encodedResponse(encoded, headers);
}

/**
 * `GET /api/wiki/manifest/chunks?ids=h1,h2,…` (≤ 32): NDJSON, one line per
 * id in order, `{"hash","section","body"}` or `{"hash","missing":true}`. For
 * cold starts (D5); not cached by URL.
 */
export async function createWikiManifestChunksResponse(request: Request, context: WikiApiContext) {
  const started = performance.now();
  const ids = (new URL(request.url).searchParams.get("ids") ?? "").split(",").map(id => id.trim()).filter(Boolean);
  if (ids.length === 0 || ids.length > MANIFEST_CHUNK_BATCH_LIMIT) {
    return Response.json({ error: `Name 1 to ${MANIFEST_CHUNK_BATCH_LIMIT} chunk hashes` }, { status: 400, headers: decorate(context, { "Cache-Control": "private, no-store" }) });
  }
  const loader = chunkLoader(context);
  // A chunk that fails verification is reported missing: the client restarts from the root.
  const chunks = await Promise.all(ids.map(id => loader.load(id).catch(() => null)));
  const lines = chunks.map((chunk, index) => JSON.stringify(chunk ? { hash: ids[index], section: chunk.section, body: chunk.body } : { hash: ids[index], missing: true }));
  const encoded = await encodeContent(`${lines.join("\n")}\n`, acceptsGzip(request));
  const headers = representationHeaders(decorate(context, { "Cache-Control": "private, no-store", Vary: "Accept, Accept-Encoding, x-site-slug", "X-Wiki-Cache-Scope": "public" }));
  headers.set("Content-Type", "application/x-ndjson");
  if (encoded.gzip) headers.set("Content-Encoding", "gzip");
  const missing = chunks.filter(chunk => !chunk).length;
  reportSpan(context, "chunk", started, { outcome: missing ? "partial" : "served", batch: true, requested: ids.length, missing,
    "chunks.backend": loader.stats.backend, bytes: encodedBytes(encoded), gzip: encoded.gzip });
  return new Response(encoded.body, { headers });
}

/**
 * The v3 root and chunks that hold exactly a v2 public manifest's content
 * (pages with their asset versions, listed PDFs, directory rows): what a
 * correct v3 build of the same state produces. For operator verification
 * (`rebuild-manifests --root`), benchmarks and tests; the builders live in Convex.
 */
export function manifestChunksFromManifest(manifest: WikiManifest, generatedAt = Date.parse(manifest.generatedAt) || 0) {
  const chunks = new Map<string, WikiManifestChunkRecord>();
  const entries = (section: Section, rows: AnyRow[]) => [...chunkAll(section, rows as never)].map(chunk => {
    chunks.set(chunk.hash, { hash: chunk.hash, section, body: chunk.body });
    return entryOf(chunk);
  });
  const pdfs = manifest.assets.filter(isListedManifestAsset);
  const root = rootOf({ schemaVersion: manifest.schemaVersion, siteSlug: manifest.siteSlug, sections: {
    pages: entries("pages", pageRowsFromManifest(manifest)),
    assets: entries("assets", sortRows("assets", pdfs.map(toAssetRow))),
    dirs: entries("dirs", dirRowsFor(manifest.pages.map(page => page.slug), pdfs.map(asset => asset.path))),
  } });
  const record: WikiManifestRootRecord = { revision: 0, rootHash: root.rootHash, rootVersion: root.rootVersion, ruleId: root.ruleId,
    schemaVersion: root.schemaVersion, sections: JSON.stringify(root.sections), generatedAt };
  return { root, record, chunks };
}

/**
 * v3: the directory rows named by `dirs` (e.g. the root `""` and the current
 * page's ancestors, for the navigation slice), read from the current root's
 * `dirs` chunks only. Null when the site has no current root or a chunk
 * cannot be loaded; callers then use their v2 source.
 */
export async function loadManifestDirRows(context: WikiApiContext, dirs: readonly string[]): Promise<Map<string, DirRow> | null> {
  const verified = await currentRoot(context);
  if (!verified) return null;
  const entries = verified.root.sections.dirs.entries;
  const wanted = new Set(dirs);
  const indexes = [...new Set(dirs.map(dir => locate(entries, dir)).filter(index => index >= 0))].sort((a, b) => a - b);
  try {
    const rows = await loadSectionRows(context, chunkLoader(context), "dirs", indexes.map(index => entries[index]!),
      index => entries[indexes[index]! + 1]?.[0]);
    return new Map(rows.filter(row => wanted.has(row[0])).map(row => [row[0], row]));
  } catch {
    reportFallback(context, "chunks-unavailable");
    return null;
  }
}

const PAGE_ASSET_BATCH_PAGES = 16;
const PAGE_ASSET_BATCH_PATHS = 2 * PAGE_ASSET_CANDIDATE_LIMIT;

/**
 * Public page bodies gain `assetHashes` (their public images' hashes) and
 * `assetsVersion` (see ./page-assets.ts). Restricted bodies get neither:
 * their images keep the session manifest's hashes or stay unversioned. A
 * backend without the lookup, or a failed one, leaves bodies as they were;
 * their image URLs are then unversioned, which is correct, only less cached.
 */
async function withPageAssets(context: WikiApiContext, pages: WikiPageRecord[]): Promise<WikiPageRecord[]> {
  const lookup = context.documents.getPageAssets;
  if (!lookup) return pages;
  const requests = pages.filter((page) => !page.sensitive)
    .map((page) => ({ slug: page.slug, paths: pageImageCandidatePaths(page.slug, page.content) }));
  if (requests.length === 0) return pages;
  const batches: Array<typeof requests> = [];
  let batch: typeof requests = [], paths = 0;
  for (const request of requests) {
    if (batch.length && (batch.length >= PAGE_ASSET_BATCH_PAGES || paths + request.paths.length > PAGE_ASSET_BATCH_PATHS)) {
      batches.push(batch); batch = []; paths = 0;
    }
    batch.push(request); paths += request.paths.length;
  }
  batches.push(batch);
  try {
    const results = (await Promise.all(batches.map((pages) => lookup({ pages })))).flat();
    const bySlug = new Map(results.map((result) => [result.slug, result]));
    return pages.map((page) => {
      const assets = page.sensitive ? undefined : bySlug.get(page.slug);
      if (!assets) return page;
      return {
        ...page,
        ...(assets.hashes.length ? { assetHashes: Object.fromEntries(assets.hashes) } : {}),
        ...(assets.version ? { assetsVersion: assets.version } : {}),
      };
    });
  } catch (error) {
    context.logger?.warn("[wiki pages] Page asset hashes unavailable", error);
    return pages;
  }
}

export async function createWikiPagesResponse(
  request: Request,
  context: WikiApiContext,
) {
  const url = new URL(request.url);
  const scope = requestedScope(request);
  const sessionUser = await requireSessionIfNeeded(request, context, scope);

  if (scope === "session" && !sessionUser) {
    return Response.json(
      { error: "Session scope requires a signed-in wiki session" },
      {
        status: 401,
        headers: decorate(context, { "Cache-Control": "private, no-store" }),
      },
    );
  }

  const includeSensitive = scope === "session" && Boolean(sessionUser) && Boolean(context.access);
  const slugs = parseSlugs(url);
  const toRecord = (page: PageWithContent): WikiPageRecord =>
    context.publicSubset?.name === "education"
      ? { ...pageRecord(page), description: page.description ?? null }
      : pageRecord(page);
  let pages: WikiPageRecord[] = [];
  let unavailable: WikiUnavailablePage[] = [];
  let isDone = true;
  let continueCursor: string | null = null;

  if (slugs.length > 0) {
    // One includeSensitive read per candidate covers both public and
    // restricted rows (the gateway may still narrow it, e.g. education), then
    // one batched access check decides which restricted rows become stubs.
    const found = await mapWithConcurrency(slugs, PAGE_LOOKUP_CONCURRENCY, async (slug) => {
      const candidates = slug.endsWith("/index") ? [slug] : [slug, `${slug}/index`];
      for (const candidate of candidates) {
        const page = await context.documents.getBySlug({ slug: candidate, includeSensitive: true });
        if (page) return page;
      }
      return null;
    });
    const access = await accessBySlug(
      context,
      sessionUser,
      found.filter((page): page is PageWithContent => page?.sensitive === true).map((page) => page.slug),
    );
    const records = found.map((page) => {
      if (!page) return { page: null, unavailable: null };
      if (page.sensitive !== true || access.get(page.slug)?.allowed === true) {
        return { page, unavailable: null };
      }
      return { page: null, unavailable: unavailablePageFromContent(page) };
    });
    pages = records
      .map((record) => record.page)
      .filter((page): page is PageWithContent => Boolean(page))
      .map(toRecord);
    unavailable = records
      .map((record) => record.unavailable)
      .filter((page): page is WikiUnavailablePage => Boolean(page));
  } else {
    const limit = parseLimit(url);
    let cursor = url.searchParams.get("cursor");
    isDone = false;

    while (!isDone && pages.length < limit) {
      const result = await context.documents.listPageWithContent({
        cursor,
        numItems: limit - pages.length,
        ...(includeSensitive ? { includeSensitive: true } : {}),
      });

      const readable = await filterReadablePages(context, sessionUser, result.page);
      pages.push(...readable.map(toRecord));
      isDone = result.isDone;
      cursor = result.continueCursor;

      if (!isDone && !cursor) {
        throw new Error("Wiki page pagination did not return a continuation cursor");
      }
    }

    continueCursor = isDone ? null : cursor;
  }

  pages = await withPageAssets(context, pages);

  const body: WikiPageBatch = {
    siteSlug: context.siteSlug,
    generatedAt: new Date().toISOString(),
    scope,
    pages,
    ...(unavailable.length > 0 ? { unavailable } : {}),
    isDone,
    continueCursor,
  };
  const etag = hashJson({
    siteSlug: body.siteSlug,
    scope,
    slugs,
    pages: pages.map((page) => [page.slug, page.contentHash, page.size,
      ...(page.assetsVersion || page.assetHashes ? [page.assetsVersion ?? null, page.assetHashes ?? null] : [])]),
    unavailable: unavailable.map((page) => [page.slug, page.contentHash, page.size, page.reason]),
    isDone,
    continueCursor,
  });

  // P11: the long cache only when every requested slug was served, readable,
  // with exactly the hash the request named. A mismatch, a stub, a missing
  // page or a list request gets today's headers.
  const versions = parseVersions(url);
  const versionMatch = versions !== null && slugs.length > 0 && unavailable.length === 0 &&
    versions.length === slugs.length && pages.length === slugs.length &&
    pages.every((page, index) => page.contentHash !== null && readerContentVersion(page.contentHash, page.assetsVersion) === versions[index]);
  const headers = versionMatch
    ? versionedCacheHeaders(cacheHeaders(scope, etag))
    : { ...cacheHeaders(scope, etag), ...(versions !== null ? { [WIKI_VERSION_HEADER]: "mismatch" } : {}) };

  if (request.headers.get("if-none-match")?.includes(etag)) {
    return new Response(null, {
      status: 304,
      headers: representationHeaders(decorate(context, headers)),
    });
  }

  return contentResponse(request, JSON.stringify(body), decorate(context, headers));
}
