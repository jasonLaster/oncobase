import crypto from "node:crypto";
import type { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { applyPiiRedactions, parseSitePiiPatterns, type PiiPattern } from "@oncobase/wiki-content/pii";
import { isGlobalManifestAsset, parseWikiManifest, wikiManifestCore } from "@oncobase/wiki-content";
import { embed } from "./embeddings";
import { withSiteSlug } from "./reader-access.js";
import { siteBlobKey } from "./blob";
import { traceBackendPhase, traceBackendAttributes, backendClientTraceId } from "./backend-tracing";
import { retirementKey, validRetirement, validRetirementPaths, type Retirement } from "../convex/lib/publishRetirement";
import { assertPublishRun, MAX_ASSET_BATCH, OWNED_RUN_PREFIX, PUBLISH_LEASE_RENEW_INTERVAL_MS } from "../convex/lib/publishRun";

const MIN_SUPPORTED_PUBLISHER_PROTOCOL_VERSION = 1;
/** Convex embeds changed documents after the publish (convex/embeddingQueue.ts).
 * PUBLISH_EMBEDDING_QUEUE=0 is the rollback lever: publishers embed before
 * upload again and in-process publishes embed inline. */
const embeddingQueueEnabled = () => process.env.PUBLISH_EMBEDDING_QUEUE !== "0";
const PUBLISHER_VERSION_HEADER = "X-Publisher-Version";
const MAX_DOCUMENT_CONTENT_STORAGE_BYTES = 950_000;
const rawCopyFits = (content: string, redacted: string) =>
  new TextEncoder().encode(content).byteLength + new TextEncoder().encode(redacted).byteLength <=
  MAX_DOCUMENT_CONTENT_STORAGE_BYTES;

type Manifest = {
  documents?: Array<{ slug: string; hash: string; sensitive?: boolean }>;
  assets?: Array<{ path: string; hash: string; kind?: "pdf" | "file"; visibilityHash?: string }>;
};

type SyncManifest = {
  documents?: Array<{ slug: string; hash: string }>;
  assets?: Array<{ path: string; hash: string; kind?: "pdf" | "file" }>;
};

type AssetChangeReason =
  | "missingRemoteAssetRow"
  | "missingRemoteContentHash"
  | "missingRemoteBlob"
  | "unverifiedRemoteBytes"
  | "hashMismatch"
  | "metadataMismatch"
  | "forced";

type AssetChange = {
  path: string;
  kind: "pdf" | "file";
  reason: AssetChangeReason;
};

type DocumentHashPage = {
  page: Array<{
    slug: string;
    contentHash?: string;
    hasRawContent?: boolean;
    hashFunctionVersion?: number;
    sensitive?: boolean;
  }>;
  isDone: boolean;
  continueCursor: string | null;
};

type AssetHashPage = {
  page: Array<{
    kind: "pdf" | "file";
    path: string;
    contentHash?: string;
    blobUrl?: string;
  }>;
  isDone: boolean;
  continueCursor: string | null;
};

type PageWithContentPage = {
  page: Array<{
    slug: string;
    contentHash?: string | null;
    [key: string]: unknown;
  }>;
  isDone: boolean;
  continueCursor: string | null;
};

function hashToken(token: string) {
  return `sha256:${crypto.createHash("sha256").update(token).digest("hex")}`;
}

function bearerToken(request: Request) {
  const authorization = request.headers.get("authorization") ?? "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? null;
}

function constantTimeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

function publishTokenMatches(
  site: {
    publishTokenHash: string;
    publishTokenHashes?: string[];
    publishTokens?: Array<{ hash: string; revokedAt?: number }>;
  },
  token: string,
) {
  const tokenHash = hashToken(token);
  const hashes = Array.from(
    new Set([
      site.publishTokenHash,
      ...(site.publishTokenHashes ?? []),
      ...(site.publishTokens ?? [])
        .filter((publishToken) => publishToken.revokedAt === undefined)
        .map((publishToken) => publishToken.hash),
    ].filter(Boolean)),
  );
  return hashes.some((hash) => constantTimeEqual(hash, tokenHash));
}

function publisherVersion(request: Request) {
  const raw = request.headers.get(PUBLISHER_VERSION_HEADER);
  if (!raw) return 0;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : 0;
}

function unsupportedPublisherResponse(request: Request) {
  if (publisherVersion(request) >= MIN_SUPPORTED_PUBLISHER_PROTOCOL_VERSION) {
    return null;
  }
  return new Response(
    `Publisher protocol is too old. Minimum supported version is ${MIN_SUPPORTED_PUBLISHER_PROTOCOL_VERSION}.`,
    { status: 426 },
  );
}

async function requirePublishSite(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  const token = bearerToken(request);
  if (!token) throw new Response("Missing bearer token", { status: 401 });
  const site = await traceBackendPhase("publish.auth", () => client.query(api.sites.getBySlug, { slug: siteSlug }));
  if (!site || !publishTokenMatches(site, token)) {
    throw new Response("Invalid publish token", { status: 401 });
  }
  return { site };
}

function assetKey(asset: { path: string; kind?: "pdf" | "file" }) {
  return `${asset.kind ?? "file"}:${asset.path}`;
}

function pathFromAssetKey(key: string) {
  return key.slice(key.indexOf(":") + 1);
}

function sitePiiPatterns(site: { config?: { piiPatterns?: string[] } }): PiiPattern[] {
  return parseSitePiiPatterns(site.config?.piiPatterns);
}

async function currentDocumentHashes(client: ConvexHttpClient, siteSlug: string) {
  const hashes = new Map<
    string,
    {
      contentHash?: string;
      hasRawContent?: boolean;
      hashFunctionVersion?: number;
      sensitive?: boolean;
    }
  >();
  let cursor: string | null = null;
  let isDone = false;
  while (!isDone) {
    const page: DocumentHashPage = await client.query(
      api.documents.embeddingStatusPage,
      withSiteSlug(siteSlug, { cursor, numItems: 100, includeSensitive: true }),
    );
    for (const doc of page.page) {
      hashes.set(doc.slug, {
        contentHash: doc.contentHash,
        hasRawContent: doc.hasRawContent,
        hashFunctionVersion: doc.hashFunctionVersion,
        sensitive: doc.sensitive,
      });
    }
    isDone = page.isDone;
    cursor = page.continueCursor;
  }
  return hashes;
}

async function currentAssetHashes(client: ConvexHttpClient, siteSlug: string) {
  const hashes = new Map<
    string,
    {
      kind: "pdf" | "file";
      path: string;
      contentHash?: string;
      blobUrl?: string;
    }
  >();
  let cursor: string | null = null;
  let isDone = false;
  while (!isDone) {
    const page: AssetHashPage = await client.query(
      api.documents.assetHashesPage,
      withSiteSlug(siteSlug, { cursor, numItems: 1000, includeSensitive: true }),
    );
    for (const asset of page.page) {
      hashes.set(`${asset.kind}:${asset.path}`, asset);
    }
    isDone = page.isDone;
    cursor = page.continueCursor;
  }
  return hashes;
}

// Malformed bodies are client errors; without this request.json() throws a
// SyntaxError that the route reports as a 500.
// Returns any, like request.json(): each step validates the fields it reads.
async function readJsonObject(request: Request): Promise<any> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new Response("Invalid JSON body", { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new Response("JSON object body required", { status: 400 });
  }
  return body;
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

// Owned runs hold a fixed-length lease. Extend it while the run keeps writing
// so long scoped publishes are not cut off partway, but write the shared site
// row at most once per interval per run (per server instance). A failed
// renewal is not fatal here: the write itself re-checks the lease.
const leaseRenewedAt = new Map<string, number>();
export async function renewPublishLease(client: ConvexHttpClient, siteSlug: string, runId: unknown, now = Date.now()) {
  if (typeof runId !== "string" || !runId.startsWith(OWNED_RUN_PREFIX)) return false;
  const key = `${siteSlug}\n${runId}`;
  if (now - (leaseRenewedAt.get(key) ?? -Infinity) < PUBLISH_LEASE_RENEW_INTERVAL_MS) return false;
  leaseRenewedAt.delete(key);
  leaseRenewedAt.set(key, now);
  for (const [entry, at] of leaseRenewedAt) {
    if (now - at < 2 * PUBLISH_LEASE_RENEW_INTERVAL_MS && leaseRenewedAt.size <= 1000) break;
    leaseRenewedAt.delete(entry);
  }
  try {
    await client.mutation(api.sites.renewPublish, { slug: siteSlug, runId }, { skipQueue: true });
    return true;
  } catch {
    leaseRenewedAt.delete(key);
    return false;
  }
}

type AssetRegistration = {
  assetPath?: string; kind?: string; contentHash?: string; blobUrl?: string; sizeBytes?: number;
  ownerSlugs?: string[]; sensitive?: boolean; sensitiveInclude?: string[]; visibilityHash?: string;
};

/** Validates one uploaded asset's metadata; returns an error message or the mutation fields. */
function parseAssetRegistration(siteSlug: string, owned: boolean, body: AssetRegistration) {
  const assetPath = body.assetPath ?? "";
  if (!assetPath) return "assetPath required";
  const kind: "pdf" | "file" = body.kind === "pdf" ? "pdf" : "file";
  const contentHash = body.contentHash ?? "";
  if (!contentHash) return "contentHash required";
  const blobUrl = body.blobUrl ?? "";
  if (!blobUrl) return "blobUrl required";
  const sizeBytes = Number(body.sizeBytes);
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return "sizeBytes required";
  if (owned && !/^[0-9a-f]{16,64}$/.test(contentHash)) return "Invalid content hash";
  const expectedKey = siteBlobKey(siteSlug, owned ? `${kind}s/${contentHash}/${assetPath}` : `${kind}s/${assetPath}`);
  let blobPath: string;
  try {
    blobPath = decodeURIComponent(new URL(blobUrl).pathname).replace(/^\//, "");
  } catch {
    return "Invalid blobUrl";
  }
  if (blobPath !== expectedKey) return "blobUrl does not match site/path/hash";
  return {
    kind, path: assetPath, blobUrl, sizeBytes, contentHash,
    ownerSlugs: body.ownerSlugs, sensitive: body.sensitive,
    sensitiveInclude: body.sensitiveInclude, visibilityHash: body.visibilityHash,
  };
}

async function handleAssetUpload(request: Request, client: ConvexHttpClient) {
  const body = (await readJsonObject(request)) as AssetRegistration & { siteSlug?: string; runId?: string };
  const siteSlug = body.siteSlug ?? "";
  if (!siteSlug) return new Response("siteSlug required", { status: 400 });
  const owned = body.runId?.startsWith(OWNED_RUN_PREFIX) === true;
  const parsed = parseAssetRegistration(siteSlug, owned, body);
  if (typeof parsed === "string") return new Response(parsed, { status: 400 });
  await requirePublishSite(request, client, siteSlug);
  await renewPublishLease(client, siteSlug, body.runId);
  const { kind, ...asset } = parsed;
  await client.mutation(
    kind === "pdf"
      ? api.documents.upsertPdfAsset
      : api.documents.upsertFileAsset,
    withSiteSlug(siteSlug, { runId: body.runId, ...asset }),
    { skipQueue: owned },
  );
  return Response.json({ ok: true, blobUrl: asset.blobUrl, sizeBytes: asset.sizeBytes });
}

/** Scoped runs register up to MAX_ASSET_BATCH uploaded assets per request. */
async function handleAssetBatch(request: Request, client: ConvexHttpClient) {
  const body = (await readJsonObject(request)) as { siteSlug?: string; runId?: string; assets?: AssetRegistration[] };
  const siteSlug = body.siteSlug ?? "";
  if (!siteSlug) return new Response("siteSlug required", { status: 400 });
  if (typeof body.runId !== "string" || !body.runId.startsWith(OWNED_RUN_PREFIX)) return new Response("Scoped runId required", { status: 400 });
  if (!Array.isArray(body.assets) || body.assets.length === 0 || body.assets.length > MAX_ASSET_BATCH) {
    return new Response(`assets must hold 1 to ${MAX_ASSET_BATCH} entries`, { status: 400 });
  }
  const assets = [];
  for (const entry of body.assets) {
    const parsed = parseAssetRegistration(siteSlug, true, entry ?? {});
    if (typeof parsed === "string") return new Response(`${entry?.assetPath ?? "asset"}: ${parsed}`, { status: 400 });
    assets.push(parsed);
  }
  await requirePublishSite(request, client, siteSlug);
  await renewPublishLease(client, siteSlug, body.runId);
  await client.mutation(api.documents.upsertAssets, withSiteSlug(siteSlug, { runId: body.runId, assets }), { skipQueue: true });
  return Response.json({ ok: true, count: assets.length });
}

async function handleAssetHashBackfill(request: Request, client: ConvexHttpClient) {
  const body = (await readJsonObject(request)) as {
    siteSlug?: string;
    runId?: string;
    entries?: Array<{
      path?: string;
      kind?: string;
      contentHash?: string;
      ownerSlugs?: string[];
      sensitive?: boolean;
      sensitiveInclude?: string[];
      visibilityHash?: string;
    }>;
  };
  const siteSlug = body.siteSlug ?? "";
  if (!siteSlug) return new Response("siteSlug required", { status: 400 });
  const entries = (body.entries ?? []).map((entry) => ({
    path: entry.path ?? "",
    kind: entry.kind === "pdf" ? ("pdf" as const) : ("file" as const),
    contentHash: entry.contentHash ?? "",
    ownerSlugs: Array.isArray(entry.ownerSlugs) ? entry.ownerSlugs : [],
    sensitive: entry.sensitive ?? false,
    hasSensitive: typeof entry.sensitive === "boolean",
    sensitiveInclude: Array.isArray(entry.sensitiveInclude)
      ? entry.sensitiveInclude
      : [],
    visibilityHash: entry.visibilityHash ?? "",
  }));
  if (entries.length === 0) return new Response("entries required", { status: 400 });
  if (
    entries.some(
      (entry) =>
        !entry.path ||
        !entry.contentHash ||
        !entry.hasSensitive ||
        !entry.visibilityHash,
    )
  ) {
    return new Response(
      "entry path, contentHash, sensitive, and visibilityHash required",
      { status: 400 },
    );
  }
  await requirePublishSite(request, client, siteSlug);
  await renewPublishLease(client, siteSlug, body.runId);
  const validatedEntries = entries.map(({ hasSensitive: _, ...entry }) => entry);
  const result = await client.mutation(
    api.documents.backfillAssetHashes,
    withSiteSlug(siteSlug, { entries: validatedEntries, runId: body.runId }),
  );
  return Response.json(result);
}

async function handleDocumentHashBackfill(request: Request, client: ConvexHttpClient) {
  const body = (await readJsonObject(request)) as {
    siteSlug?: string;
    runId?: string;
    hashFunctionVersion?: number;
    entries?: Array<{ slug?: string; contentHash?: string }>;
  };
  const siteSlug = body.siteSlug ?? "";
  if (!siteSlug) return new Response("siteSlug required", { status: 400 });
  const entries = (body.entries ?? []).map((entry) => ({
    slug: entry.slug ?? "",
    contentHash: entry.contentHash ?? "",
  }));
  if (entries.length === 0) return new Response("entries required", { status: 400 });
  if (entries.some((entry) => !entry.slug || !entry.contentHash)) {
    return new Response("entry slug and contentHash required", { status: 400 });
  }
  await requirePublishSite(request, client, siteSlug);
  await renewPublishLease(client, siteSlug, body.runId);
  const result = await client.mutation(
    api.documents.bulkSetContentHash,
    withSiteSlug(siteSlug, {
      runId: body.runId,
      hashFunctionVersion: body.hashFunctionVersion,
      entries,
    }),
  );
  return Response.json(result);
}

function logRouteError(step: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const stack = error instanceof Error ? error.stack : undefined;
  console.error(`[publish] ${step} failed: ${message}`, stack ?? "");
}

async function planRetirement(client: ConvexHttpClient, siteSlug: string, selected: string[], retire: Retirement) {
  const retiring = retire.paths.flatMap(path => retirementKey(path).slug ?? []);
  const protectedAssets = new Set(retire.referenced);
  const results: string[] = [];
  for (let offset = 0; offset < retire.paths.length; offset += 16) {
    const paths = retire.paths.slice(offset, offset + 16);
    const batch = await client.query(api.documents.retirementPlan, {
      siteSlug, paths, selected, retiring, referenced: paths.filter(path => protectedAssets.has(path)),
    });
    if (batch.length !== paths.length) throw new Error("Incomplete retirement plan");
    results.push(...batch);
  }
  return results;
}

async function applyRetirement(
  client: ConvexHttpClient, siteSlug: string, runId: string, selected: string[], retire: Retirement,
  confirmation: { paths?: unknown; count?: unknown } | undefined,
) {
  const plan = await planRetirement(client, siteSlug, selected, retire);
  const paths = retire.paths.filter((_, i) => plan[i] === "remove");
  const confirmed = confirmation?.paths;
  if (confirmation?.count !== paths.length || !isStringArray(confirmed) ||
      paths.some((path, i) => path !== confirmed[i]) || paths.length !== confirmed.length) {
    throw new Response("Retirement plan or count changed; review a fresh dry run", { status: 409 });
  }
  // Documents first. Even a partial failure must never strand a live owner.
  const documents = paths.filter(path => retirementKey(path).slug !== undefined);
  const assets = paths.filter(path => retirementKey(path).asset !== undefined);
  if (paths.length) await renewPublishLease(client, siteSlug, runId);
  for (const group of [documents, assets]) {
    for (let i = 0; i < group.length; i += 8) {
      const batch = group.slice(i, i + 8);
      const changed = await client.mutation(api.documents.retireBatch, { siteSlug, runId, paths: batch });
      if (changed !== batch.length) throw new Error("Incomplete retirement batch");
    }
  }
  return paths.length;
}

type ReadinessScope = {
  retired?: string[];
  minimumRevision: number;
  documents: Array<{ slug: string; hash: string; sensitive: boolean }>;
  assets: Array<{ path: string; kind: "pdf" | "file"; hash: string; sensitive: boolean }>;
};
type ReadinessReceipt = { revision: number; hash: string; documents: string[]; documentHashes: Array<string | null>; assets: string[]; assetHashes: Array<string | null> };
/** How the installed snapshot lists one key: its contentHash, "" when listed
 * without one, null when absent. */
type SnapshotEntries = { page(slug: string): string | null; asset(key: string): string | null };

/** How long `scoped/complete` waits for the build that covers its revision. */
export const READINESS_WAIT_MS = 10_000;
const READINESS_POLL_MS = 120;
const ASSET_READINESS_BATCH = 128;

/** The receipt answers only for the run that requested it, for the current
 * snapshot, and when it covers every key the publisher asks about. */
function receiptEntries(receipt: ReadinessReceipt | null | undefined, revision: number, hash: string, body: ReadinessScope): SnapshotEntries | null {
  if (!receipt || receipt.revision !== revision || receipt.hash !== hash || body.retired?.length ||
      receipt.documentHashes.length !== receipt.documents.length || receipt.assetHashes.length !== receipt.assets.length) return null;
  const pages = new Map(receipt.documents.map((slug, i) => [slug, receipt.documentHashes[i]!]));
  const assets = new Map(receipt.assets.map((key, i) => [key, receipt.assetHashes[i]!]));
  if (body.documents.some(doc => !pages.has(doc.slug)) || body.assets.some(asset => !assets.has(assetKey(asset)))) return null;
  return { page: slug => pages.get(slug) ?? null, asset: key => assets.get(key) ?? null };
}

/** Fallback: download, verify and index the whole snapshot. */
async function downloadedEntries(siteSlug: string, snapshot: { url: string; hash: string }): Promise<SnapshotEntries> {
  const response = await fetch(snapshot.url, { signal: AbortSignal.timeout(5000), cache: "no-store" });
  if (!response.ok) throw new Error("Reader manifest bytes unavailable");
  const raw = await response.json();
  const manifest = parseWikiManifest(raw);
  const core = wikiManifestCore(raw);
  const hash = crypto.createHash("sha256").update(JSON.stringify(core)).digest("hex").slice(0, 24);
  if (manifest.siteSlug !== siteSlug || manifest.scope !== "public" || manifest.manifestHash !== snapshot.hash || hash !== manifest.manifestHash) throw new Error("Reader manifest integrity check failed");
  const pages = new Map(manifest.pages.map(doc => [doc.slug, doc.contentHash ?? ""]));
  const assets = new Map(manifest.assets.map(asset => [assetKey(asset), asset.contentHash ?? ""]));
  return { page: slug => pages.get(slug) ?? null, asset: key => assets.get(key) ?? null };
}

/** Format 3 fallback: the installed root's hashes for exactly the keys this
 * readiness check asks about, read from the chunks that cover them. */
async function rootEntries(client: ConvexHttpClient, siteSlug: string, rootHash: string, body: ReadinessScope): Promise<SnapshotEntries | null> {
  const slugs = new Set(body.documents.map(doc => doc.slug));
  const assetKeys = new Set(body.assets.map(assetKey));
  for (const path of body.retired ?? []) {
    const { slug, asset } = retirementKey(path);
    if (slug !== undefined) slugs.add(slug);
    if (asset) assetKeys.add(asset);
  }
  const slugList = [...slugs], keyList = [...assetKeys];
  const result = await client.query(api.manifestChunks.publisherRootEntries, { siteSlug, rootHash, slugs: slugList, assetKeys: keyList });
  if (!result) return null;
  const pages = new Map(slugList.map((slug, i) => [slug, result.documents[i] ?? null]));
  const assets = new Map(keyList.map((key, i) => [key, result.assets[i] ?? null]));
  return { page: slug => pages.get(slug) ?? null, asset: key => assets.get(key) ?? null };
}

/** Public access to every in-scope asset, as the reader's asset routes see
 * it: one batched query per 128 assets, all in flight together (at most 8). */
async function assetAccess(client: ConvexHttpClient, siteSlug: string, assets: ReadinessScope["assets"]) {
  const batches = await Promise.all(Array.from({ length: Math.ceil(assets.length / ASSET_READINESS_BATCH) }, (_, i) => {
    const slice = assets.slice(i * ASSET_READINESS_BATCH, (i + 1) * ASSET_READINESS_BATCH);
    return client.query(api.documents.publisherAssetReadiness, { siteSlug, assets: slice.map(({ path, kind }) => ({ path, kind })) });
  }));
  const visible = batches.flat();
  if (visible.length !== assets.length) throw new Error("Incomplete asset readiness");
  return assets.map((asset, i) => asset.sensitive ? visible[i] === null : visible[i]?.contentHash === asset.hash && Boolean(visible[i]?.hasBlob));
}

/**
 * Is the selected scope what readers now see? Prefers the build's receipt
 * (requested by `runId`'s finish, written when the snapshot installed); falls
 * back to downloading the snapshot when there is none: an older builder, a
 * revision past the receipt, retirements, or a status poll without `runId`.
 * `waitMs` waits for a queued build to install the required revision.
 */
async function checkReader(client: ConvexHttpClient, siteSlug: string, body: ReadinessScope, options: { runId?: string; waitMs?: number } = {}) {
  return traceBackendPhase("publish.reader", async () => {
    const deadline = Date.now() + (options.waitMs ?? 0);
    let polls = 0;
    let status;
    for (;;) {
      status = await client.query(api.sites.publisherStatus, options.runId ? { slug: siteSlug, runId: options.runId } : { slug: siteSlug });
      polls++;
      // Wait only while a build is queued: nothing else installs a snapshot.
      if ((status.revision >= body.minimumRevision && status.snapshot) || !status.queuedAt || Date.now() + READINESS_POLL_MS > deadline) break;
      await new Promise(resolve => setTimeout(resolve, READINESS_POLL_MS));
    }
    traceBackendAttributes({ "manifest.revision": status.revision, "manifest.minimum_revision": body.minimumRevision,
      "manifest.snapshot_revision": status.snapshotRevision ?? -1, "manifest.queue_age_ms": status.queuedAt ? Date.now() - status.queuedAt : 0,
      "manifest.active_writer": status.activeWriter ?? false, "reader.status_polls": polls,
      "reader.readiness": status.revision < body.minimumRevision ? "revision-behind" : !status.snapshot ? "snapshot-missing" : "checking-content" });
    if (status.revision < body.minimumRevision || !status.snapshot) return { ready: false, revision: status.revision };
    const snapshot = status.snapshot;
    const fromReceipt = receiptEntries((status as { receipt?: ReadinessReceipt | null }).receipt, status.revision, snapshot.hash, body);
    // Format 3 sites have no snapshot file (`url` null): read the root's chunks.
    const readiness = fromReceipt ? "receipt" as const : snapshot.url ? "download" as const : "root" as const;
    traceBackendAttributes({ "reader.source": readiness });
    const entries = fromReceipt
      ?? (snapshot.url ? await downloadedEntries(siteSlug, { url: snapshot.url, hash: snapshot.hash }) : await rootEntries(client, siteSlug, snapshot.hash, body));
    // The root moved underneath (another install): not ready yet; the publisher polls again.
    if (!entries) return { ready: false, revision: status.revision };
    let documentMismatches = body.documents.filter(doc => {
      const listed = entries.page(doc.slug);
      return doc.sensitive ? listed !== null : !listed || listed !== doc.hash;
    }).length;
    // The global manifest must list exactly the public assets its predicate
    // covers, with the publisher's hash where it lists one; every in-scope
    // asset must also be served (or refused) by the public asset routes.
    let assetMismatches = 0;
    for (const path of body.retired ?? []) {
      const { slug, asset } = retirementKey(path);
      if (slug !== undefined && entries.page(slug) !== null) documentMismatches++;
      if (asset && entries.asset(asset) !== null) assetMismatches++;
    }
    const accessible = body.assets.length ? await assetAccess(client, siteSlug, body.assets) : [];
    assetMismatches += body.assets.filter((asset, i) => {
      const listed = entries.asset(assetKey(asset));
      if (!accessible[i]) return true;
      if (asset.sensitive) return listed !== null;
      if (isGlobalManifestAsset(asset) && listed === null) return true;
      // A listed hash names the bytes a versioned URL caches for a year.
      return Boolean(listed) && listed !== asset.hash;
    }).length;
    traceBackendAttributes({ "reader.readiness": documentMismatches || assetMismatches ? "content-mismatch" : "ready", "reader.document_mismatches": documentMismatches, "reader.asset_mismatches": assetMismatches });
    return { ready: documentMismatches === 0 && assetMismatches === 0, revision: status.revision, documentMismatches, assetMismatches, readiness };
  });
}

export type ScopedDocumentInput = {
  slug: string;
  title: string;
  content: string;
  tags: string[];
  sensitiveInclude: string[];
  hash: string;
  sensitive: boolean;
  embedding?: number[];
};

async function upsertPublishedDocument({
  client,
  siteSlug,
  piiPatterns,
  runId,
  slug,
  title,
  content,
  tags,
  sensitiveInclude,
  hash,
  hashFunctionVersion,
  embedding,
  sensitive,
}: {
  client: ConvexHttpClient;
  siteSlug: string;
  piiPatterns: PiiPattern[] | undefined;
  runId?: string;
  slug: string;
  title: string;
  content: string;
  tags: string[];
  sensitiveInclude: string[];
  hash: string;
  hashFunctionVersion?: number;
  embedding?: number[];
  sensitive: boolean;
}) {
  const { redactedContent, rawContent, contentIsRaw } = await traceBackendPhase("publish.document.prepare", () => {
    // Protocol hash v3 covers the exact source content and visibility fields.
    if (runId?.startsWith(OWNED_RUN_PREFIX) || hashFunctionVersion === 3) {
      const computed = crypto
        .createHash("sha256")
        .update(
          JSON.stringify({
            title,
            content,
            tags,
            sensitive,
            sensitiveInclude,
          }),
        )
        .digest("hex")
        .slice(0, 16);
      if (hashFunctionVersion !== 3 || hash !== computed) {
        throw new Response("Source content does not match hash/version", { status: 400 });
      }
    }
    const redactedContent = applyPiiRedactions(content, { patterns: piiPatterns });
    // Unredacted bodies are stored once; only redacted ones need a raw copy.
    if (redactedContent === content) return { redactedContent, rawContent: undefined, contentIsRaw: true };
    return {
      redactedContent,
      rawContent: rawCopyFits(content, redactedContent) ? content : undefined,
      contentIsRaw: false,
    };
  });
  await renewPublishLease(client, siteSlug, runId);
  const owned = typeof runId === "string" && runId.startsWith(OWNED_RUN_PREFIX);
  await client.mutation(
    api.documents.upsert,
    withSiteSlug(siteSlug, {
      runId,
      slug,
      title,
      content: redactedContent,
      rawContent,
      replaceRawContent: true,
      contentIsRaw,
      tags,
      sensitiveInclude,
      contentHash: hash,
      hashFunctionVersion,
      sensitive,
    }),
    // Scoped transactions validate ownership and avoid shared site writes.
    // Allow independent documents through the HTTP client mutation queue.
    { skipQueue: owned },
  );
  // Publishers that embed before upload (older CLIs, --embeddings required)
  // still send a vector; writing it also completes the queued job.
  if (Array.isArray(embedding)) {
    await client.mutation(
      api.documents.upsertEmbedding,
      withSiteSlug(siteSlug, { slug, embedding, embeddingHash: hash, runId }),
      { skipQueue: owned },
    );
  }
}

async function verifyAndCompleteScopedPublish({
  client,
  siteSlug,
  runId,
  verification,
  hashFunctionVersion,
  documents,
  assets,
  readinessWaitMs = 0,
}: {
  client: ConvexHttpClient;
  siteSlug: string;
  runId: string;
  /** Wait this long for the build's receipt before answering not-ready. */
  readinessWaitMs?: number;
  verification: "content" | "metadata";
  hashFunctionVersion: number;
  documents: Array<{
    slug: string;
    hash: string;
    sensitive: boolean;
    sensitiveInclude: string[];
  }>;
  assets: Array<{
    path: string;
    kind: "pdf" | "file";
    hash: string;
    visibilityHash: string;
    sensitive: boolean;
    sizeBytes: number;
  }>;
}) {
  await traceBackendPhase("publish.state", async () => {
    const batches = Math.max(Math.ceil(documents.length / 16), Math.ceil(assets.length / 128));
    // At most two bounded reads in flight; no full-feed reads or database budget increase.
    for (let offset = 0; offset < batches; offset += 2) {
      const checked = await Promise.allSettled(
        Array.from({ length: Math.min(2, batches - offset) }, async (_, index) => {
          const batch = offset + index;
          const docSlice = documents.slice(batch * 16, (batch + 1) * 16);
          const assetSlice = assets.slice(batch * 128, (batch + 1) * 128);
          const state = await client.query(api.documents.publisherState, {
            siteSlug,
            slugs: docSlice.map((doc) => doc.slug),
            assets: assetSlice.map((asset) => ({ path: asset.path, kind: asset.kind })),
          });
          if (
            state.version !== 1 ||
            state.documents.length !== docSlice.length ||
            state.assets.length !== assetSlice.length ||
            docSlice.some((doc, i) => {
              const remote = state.documents[i]!;
              return (
                remote.slug !== doc.slug ||
                !remote.exists ||
                remote.contentHash !== doc.hash ||
                remote.hashFunctionVersion !== hashFunctionVersion ||
                (verification === "content" &&
                  (remote.observedHash !== doc.hash || remote.readerContentConsistent !== true)) ||
                remote.sensitive !== doc.sensitive ||
                JSON.stringify(remote.sensitiveInclude) !== JSON.stringify(doc.sensitiveInclude)
              );
            }) ||
            assetSlice.some((asset, i) => {
              const remote = state.assets[i]!;
              return (
                remote.path !== asset.path ||
                remote.kind !== asset.kind ||
                !remote.exists ||
                !remote.hasBlob ||
                !remote.hasVisibility ||
                remote.contentHash !== asset.hash ||
                remote.visibilityHash !== asset.visibilityHash ||
                remote.observedVisibilityHash !== asset.visibilityHash ||
                remote.sizeBytes !== asset.sizeBytes
              );
            })
          ) {
            throw new Error("Stored content or asset verification failed; publish was not finished");
          }
        }),
      );
      const failure = checked.find((result) => result.status === "rejected");
      if (failure?.status === "rejected") throw failure.reason;
    }
  });
  const finished = await client.mutation(api.sites.finishPublish, {
    slug: siteSlug,
    runId,
    clientTraceId: backendClientTraceId(),
  });
  // Preserve the commit boundary even if the independent reader check fails.
  // The client can poll status; it must not abort/replay a completed run.
  try {
    const readiness = await checkReader(client, siteSlug, {
      minimumRevision: finished.revision,
      documents,
      assets,
    }, { runId, waitMs: readinessWaitMs });
    return { ...readiness, committed: true as const, revision: finished.revision };
  } catch {
    return { committed: true as const, revision: finished.revision, ready: false };
  }
}

/**
 * In-process scoped document publisher shared by Chat wiki-edit approvals so
 * server-initiated writes enforce the exact same hash v3, PII redaction,
 * 950 KB rawContent cap, publisherState verification, and manifest finish
 * pipeline as `oncobase publish`.
 */
export async function publishScopedDocumentsInProcess({
  client,
  siteSlug,
  documents,
  embedDocument,
}: {
  client: ConvexHttpClient;
  siteSlug: string;
  documents: ScopedDocumentInput[];
  embedDocument?: (doc: ScopedDocumentInput) => Promise<number[] | undefined>;
}) {
  if (documents.length === 0 || documents.length > 1000) {
    throw new Error("Scoped publish requires between 1 and 1000 documents");
  }
  const site = await client.query(api.sites.getBySlug, { slug: siteSlug });
  if (!site) throw new Error(`Site not found: ${siteSlug}`);
  const piiPatterns = sitePiiPatterns(site);
  const runId = `${OWNED_RUN_PREFIX}${crypto.randomUUID()}`;
  const runScope = { documents: documents.map((doc) => doc.slug), assets: [] as string[] };

  await traceBackendPhase("publish.lock", () =>
    client.mutation(api.sites.beginPublish, { slug: siteSlug, runId, scope: runScope }),
  );

  let completed = false;
  try {
    for (const doc of documents) {
      let embedding = doc.embedding;
      // With the queue, the document upsert enqueues it; only an explicit
      // embedder (or the rollback lever) embeds inline.
      if (embedding === undefined && (embedDocument || !embeddingQueueEnabled())) {
        try {
          embedding = embedDocument
            ? await embedDocument(doc)
            : process.env.OPENAI_API_KEY
              ? await embed(doc.content)
              : undefined;
        } catch (error) {
          // A missing embedding stays queued in Convex; never fail a committed edit on OpenAI latency/errors.
          console.warn(`[publish] optional embedding skipped for ${doc.slug}:`, error instanceof Error ? error.message : String(error));
        }
      }
      await upsertPublishedDocument({
        client,
        siteSlug,
        piiPatterns,
        runId,
        slug: doc.slug,
        title: doc.title,
        content: doc.content,
        tags: doc.tags,
        sensitiveInclude: doc.sensitiveInclude,
        hash: doc.hash,
        hashFunctionVersion: 3,
        embedding,
        sensitive: doc.sensitive,
      });
    }

    const bytesOk = documents.every((doc) => {
      const redacted = applyPiiRedactions(doc.content, { patterns: piiPatterns });
      return redacted === doc.content || rawCopyFits(doc.content, redacted);
    });
    const result = await verifyAndCompleteScopedPublish({
      client,
      siteSlug,
      runId,
      verification: bytesOk ? "content" : "metadata",
      hashFunctionVersion: 3,
      documents: documents.map((doc) => ({
        slug: doc.slug,
        hash: doc.hash,
        sensitive: doc.sensitive,
        sensitiveInclude: doc.sensitiveInclude,
      })),
      assets: [],
    });
    completed = true;
    return result;
  } catch (error) {
    if (!completed) {
      const message = error instanceof Error ? error.message : String(error);
      await client
        .mutation(api.sites.failPublish, { slug: siteSlug, runId, error: message })
        .catch(() => {});
    }
    throw error;
  }
}

const MAX_IMPORTED_VERSIONS = 200;

/** Validate a git-history import body: `{ slug, versions: [...] }`. */
function parsePastVersions(body: Record<string, any>) {
  if (typeof body.slug !== "string" || !body.slug || !Array.isArray(body.versions) || body.versions.length > MAX_IMPORTED_VERSIONS) return null;
  const versions = [];
  for (const raw of body.versions as unknown[]) {
    const version = raw as Record<string, unknown> | null;
    if (!version || typeof version.title !== "string" || typeof version.content !== "string" ||
        !Array.isArray(version.tags) || !version.tags.every(tag => typeof tag === "string") ||
        (version.sensitiveInclude !== undefined && (!Array.isArray(version.sensitiveInclude) || !version.sensitiveInclude.every(tag => typeof tag === "string"))) ||
        typeof version.sensitive !== "boolean" || typeof version.versionAt !== "number" || !Number.isFinite(version.versionAt) ||
        (version.commitSha !== undefined && (typeof version.commitSha !== "string" || !/^[0-9a-f]{7,64}$/.test(version.commitSha))) ||
        (version.commitMessage !== undefined && typeof version.commitMessage !== "string")) return null;
    versions.push({
      title: version.title,
      content: version.content,
      tags: version.tags as string[],
      sensitive: version.sensitive,
      ...(version.sensitiveInclude === undefined ? {} : { sensitiveInclude: version.sensitiveInclude as string[] }),
      versionAt: version.versionAt,
      ...(version.commitSha ? { commitSha: version.commitSha as string } : {}),
      ...(version.commitMessage ? { commitMessage: version.commitMessage as string } : {}),
    });
  }
  return versions;
}

export async function handlePublishRequest({
  request,
  client,
  step,
}: {
  request: Request;
  client: ConvexHttpClient;
  step: string;
}) {
  let beginningSite: { slug: string; runId?: string } | undefined;
  try {
    if (request.method !== "POST") {
      return Response.json(
        { error: "Method not allowed" },
        { status: 405, headers: { Allow: "POST" } },
      );
    }

    if (step === "asset") return await handleAssetUpload(request, client);
    if (step === "assets") return await handleAssetBatch(request, client);
    if (step === "asset-hashes") {
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      return await handleAssetHashBackfill(request, client);
    }
    if (step === "document-hashes") {
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      return await handleDocumentHashBackfill(request, client);
    }

    const body = await readJsonObject(request);
    const siteSlug = body.siteSlug;
    if (typeof siteSlug !== "string") {
      return new Response("siteSlug is required", { status: 400 });
    }
    const { site } = await requirePublishSite(request, client, siteSlug);
    const piiPatterns = sitePiiPatterns(site);

    if (step === "status") {
      if ((body.retired !== undefined && !validRetirementPaths(body.retired)) ||
          (body.runId !== undefined && (typeof body.runId !== "string" || !body.runId.startsWith(OWNED_RUN_PREFIX))) ||
          !Number.isInteger(body.minimumRevision) || body.minimumRevision < 0 ||
          !Array.isArray(body.documents) || body.documents.length > 1000 ||
          body.documents.some((doc: any) => !doc || typeof doc.slug !== "string" || typeof doc.hash !== "string" || typeof doc.sensitive !== "boolean") ||
          !Array.isArray(body.assets) || body.assets.length > 1024 ||
          body.assets.some((asset: any) => !asset || typeof asset.path !== "string" || typeof asset.hash !== "string" || typeof asset.sensitive !== "boolean" || !["pdf", "file"].includes(asset.kind))) {
        return new Response("Invalid publisher readiness scope", { status: 400 });
      }
      return Response.json(await checkReader(client, siteSlug, body, { runId: body.runId }));
    }

    if (step === "state") {
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      if (!Array.isArray(body.slugs) || body.slugs.length > 16 ||
          body.slugs.some((slug: unknown) => typeof slug !== "string" || !slug || slug.length > 2048) ||
          !Array.isArray(body.assets) || body.assets.length > 128 ||
          body.assets.some((asset: { path?: unknown; kind?: unknown } | null) => !asset || typeof asset.path !== "string" || !asset.path || asset.path.length > 2048 || !["file", "pdf"].includes(String(asset.kind)))) {
        return new Response("state requires at most 16 slugs and 128 assets", { status: 400 });
      }
      return Response.json(await traceBackendPhase("publish.state", () => client.query(
        api.documents.publisherState, { siteSlug, slugs: body.slugs, assets: body.assets },
      )));
    }

    if (step === "sync/documents") {
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      const cursor = typeof body.cursor === "string" ? body.cursor : null;
      const numItems =
        typeof body.numItems === "number" && body.numItems > 0
          ? Math.min(body.numItems, 500)
          : 100;
      return Response.json(
        await client.query(
          api.documents.listPageWithContent,
          withSiteSlug(siteSlug, { cursor, numItems, includeSensitive: true }),
        ),
      );
    }

    if (step === "sync/assets") {
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      const cursor = typeof body.cursor === "string" ? body.cursor : null;
      const numItems =
        typeof body.numItems === "number" && body.numItems > 0
          ? Math.min(body.numItems, 500)
          : 100;
      return Response.json(
        await client.query(
          api.documents.assetHashesPage,
          withSiteSlug(siteSlug, { cursor, numItems, includeSensitive: true }),
        ),
      );
    }

    if (step === "sync/plan") {
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      const manifest = (body.manifest ?? {}) as SyncManifest;
      const localDocHashes = new Map(
        (manifest.documents ?? []).map((doc) => [doc.slug, doc.hash]),
      );
      const localAssetHashes = new Map(
        (manifest.assets ?? []).map((asset) => [assetKey(asset), asset.hash]),
      );

      const documents = [];
      const remoteDocSlugs = new Set<string>();
      let docCursor: string | null = null;
      let docsDone = false;
      while (!docsDone) {
        const page: PageWithContentPage = await client.query(
          api.documents.listPageWithContent,
          withSiteSlug(siteSlug, {
            cursor: docCursor,
            numItems: 500,
            includeSensitive: true,
          }),
        );
        for (const doc of page.page) {
          remoteDocSlugs.add(doc.slug);
          if (localDocHashes.get(doc.slug) !== doc.contentHash) {
            documents.push(doc);
          }
        }
        docsDone = page.isDone;
        docCursor = page.continueCursor;
      }

      const assets = [];
      const remoteAssetKeys = new Set<string>();
      let assetCursor: string | null = null;
      let assetsDone = false;
      while (!assetsDone) {
        const page: AssetHashPage = await client.query(
          api.documents.assetHashesPage,
          withSiteSlug(siteSlug, {
            cursor: assetCursor,
            numItems: 500,
            includeSensitive: true,
          }),
        );
        for (const asset of page.page) {
          const key = `${asset.kind}:${asset.path}`;
          remoteAssetKeys.add(key);
          if (localAssetHashes.get(key) !== asset.contentHash) assets.push(asset);
        }
        assetsDone = page.isDone;
        assetCursor = page.continueCursor;
      }

      return Response.json({
        documents,
        assets,
        orphanDocs: Array.from(localDocHashes.keys()).filter(
          (slug) => !remoteDocSlugs.has(slug),
        ),
        orphanAssets: Array.from(localAssetHashes.keys()).filter(
          (key) => !remoteAssetKeys.has(key),
        ),
      });
    }

    if (step === "begin" || step === "scoped/begin") {
      const scoped = step === "scoped/begin";
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      const manifest = (body.manifest ?? {}) as Manifest;
      if (scoped && (!Array.isArray(manifest.documents) || manifest.documents.length > 1000 ||
          manifest.documents.some(doc => !doc || typeof doc.slug !== "string" || !doc.slug || typeof doc.hash !== "string") ||
          !Array.isArray(manifest.assets) || manifest.assets.length > 1024 ||
          manifest.assets.some(asset => !asset || typeof asset.path !== "string" || !asset.path || typeof asset.hash !== "string" || !["pdf", "file"].includes(asset.kind ?? "")))) {
        return new Response("Scoped publish requires at most 1000 documents and 1024 assets", { status: 400 });
      }
      const runId = scoped ? (body.runId ?? `${OWNED_RUN_PREFIX}${crypto.randomUUID()}`) : crypto.randomUUID();
      if (scoped && (typeof runId !== "string" || !/^scoped:[0-9a-f-]{36}$/.test(runId))) return new Response("Invalid scoped runId", { status: 400 });
      const runScope = scoped ? { documents: manifest.documents!.map(doc => doc.slug), assets: manifest.assets!.map(assetKey) } : undefined;
      if (runScope && JSON.stringify(runScope).length > 200_000) return new Response("Scoped publish manifest is too large", { status: 400 });
      if (body.retire !== undefined && (!runScope || body.force ||
          !validRetirement(body.retire, runScope.documents, runScope.assets))) {
        return new Response("Invalid or overlapping scoped retirement", { status: 400 });
      }
      const retire: Retirement | undefined = body.retire;
      const force = Boolean(body.force);
      const dryRun = Boolean(body.dryRun);
      const manifestHashFunctionVersion =
        typeof body.hashFunctionVersion === "number"
          ? body.hashFunctionVersion
          : undefined;
      if (!dryRun) {
        await traceBackendPhase("publish.lock", () => client.mutation(api.sites.beginPublish, { slug: siteSlug, runId: scoped ? runId : undefined, scope: runScope && retire ? { ...runScope, retire } : runScope }));
        beginningSite = { slug: siteSlug, runId: scoped ? runId : undefined };
      }
      const selectedStates: Awaited<ReturnType<typeof client.query<typeof api.documents.publisherState>>>[] = [];
      if (scoped) {
        const docs = manifest.documents!, assets = manifest.assets!;
        for (let i = 0; i < Math.max(Math.ceil(docs.length / 16), Math.ceil(assets.length / 128)); i++) {
          selectedStates.push(await traceBackendPhase("publish.state", () => client.query(api.documents.publisherState, {
            siteSlug, slugs: docs.slice(i * 16, (i + 1) * 16).map(doc => doc.slug),
            assets: assets.slice(i * 128, (i + 1) * 128).map(asset => ({ path: asset.path, kind: asset.kind! })),
          })));
        }
      }
      const existingDocHashes = scoped
        ? new Map(selectedStates.flatMap(state => state.documents.filter(doc => doc.exists).map(doc => [doc.slug, {
            contentHash: doc.readerContentConsistent === false ? undefined : doc.observedHash != null && doc.observedHash !== doc.contentHash ? doc.observedHash : doc.contentHash ?? undefined, hasRawContent: doc.observedHash != null,
            hashFunctionVersion: doc.hashFunctionVersion, sensitive: doc.sensitive,
          }] as const)))
        : await traceBackendPhase("publish.inventory.documents", () => currentDocumentHashes(client, siteSlug));
      const docManifest = manifest.documents ?? [];
      const missingDocumentSlugs: string[] = [];
      const rawContentBackfillSlugs: string[] = [];
      const staleHashVersionSlugs: string[] = [];
      for (const doc of docManifest) {
        const existing = existingDocHashes.get(doc.slug);
        const missingRawContent =
          existing &&
          existing.contentHash === doc.hash &&
          (existing.sensitive === true) === (doc.sensitive === true) &&
          !existing.hasRawContent && !(scoped && body.verification === "metadata");
        if (
          force ||
          !existing ||
          existing.contentHash !== doc.hash ||
          (scoped && manifestHashFunctionVersion !== undefined && existing.hashFunctionVersion !== manifestHashFunctionVersion) ||
          existing.sensitive === true !== (doc.sensitive === true) ||
          missingRawContent
        ) {
          missingDocumentSlugs.push(doc.slug);
          if (!force && missingRawContent) rawContentBackfillSlugs.push(doc.slug);
          if (
            existing &&
            manifestHashFunctionVersion !== undefined &&
            (existing.hashFunctionVersion ?? 0) < manifestHashFunctionVersion
          ) {
            staleHashVersionSlugs.push(doc.slug);
          }
        }
      }
      const manifestDocumentSlugs = new Set(docManifest.map((doc) => doc.slug));
      const staleDocumentSlugs = Array.from(existingDocHashes.keys()).filter(
        (slug) => !manifestDocumentSlugs.has(slug),
      );

      const existingAssetHashes = scoped
        ? new Map(selectedStates.flatMap(state => state.assets.filter(asset => asset.exists).map(asset => [assetKey(asset), {
            kind: asset.kind, path: asset.path, contentHash: asset.contentHash ?? undefined,
            blobUrl: asset.hasBlob ? "present" : undefined,
            visibilityHash: asset.hasVisibility && asset.visibilityHash === asset.observedVisibilityHash ? asset.visibilityHash ?? undefined : undefined,
          }] as const)))
        : await traceBackendPhase("publish.inventory.assets", () => currentAssetHashes(client, siteSlug));
      const assetChanges: AssetChange[] = [];
      for (const asset of manifest.assets ?? []) {
        const kind = asset.kind ?? "file";
        const existing = existingAssetHashes.get(assetKey(asset));
        if (force) {
          assetChanges.push({ path: asset.path, kind, reason: "forced" });
        } else if (!existing) {
          assetChanges.push({
            path: asset.path,
            kind,
            reason: "missingRemoteAssetRow",
          });
        } else if (!existing.blobUrl) {
          assetChanges.push({ path: asset.path, kind, reason: "missingRemoteBlob" });
        } else if (!existing.contentHash && existing.blobUrl) {
          assetChanges.push({
            path: asset.path,
            kind,
            reason: scoped ? "unverifiedRemoteBytes" : "missingRemoteContentHash",
          });
        } else if (existing.contentHash !== asset.hash) {
          assetChanges.push({ path: asset.path, kind, reason: "hashMismatch" });
        } else if (scoped && "visibilityHash" in existing && existing.visibilityHash !== asset.visibilityHash) {
          assetChanges.push({ path: asset.path, kind, reason: "metadataMismatch" });
        }
      }
      const missingAssetPaths = assetChanges
        .filter((asset) => asset.reason !== "missingRemoteContentHash")
        .map((asset) => asset.path);
      const manifestAssetKeys = new Set(
        (manifest.assets ?? []).map((asset) => assetKey(asset)),
      );
      const staleAssetPaths = Array.from(existingAssetHashes.keys())
        .filter((key) => !manifestAssetKeys.has(key))
        .map(pathFromAssetKey);

      return Response.json({
        scoped,
        capabilities: scoped ? { complete: 1, assetBatch: MAX_ASSET_BATCH, ...(embeddingQueueEnabled() ? { embeddingQueue: 1 } : {}) } : embeddingQueueEnabled() ? { embeddingQueue: 1 } : undefined,
        retirement: retire ? await planRetirement(client, siteSlug, runScope!.documents, retire) : undefined,
        runId,
        missingDocumentSlugs,
        rawContentBackfillSlugs,
        missingAssetPaths,
        assetChanges,
        staleDocumentSlugs: scoped ? [] : staleDocumentSlugs,
        staleAssetPaths: scoped ? [] : staleAssetPaths,
        staleHashVersionSlugs,
      });
    }

    if (step === "versions") {
      const versions = parsePastVersions(body);
      if (!versions) return new Response("slug and a versions array (at most 200) are required", { status: 400 });
      const result = await client.mutation(
        api.documents.importVersions,
        withSiteSlug(siteSlug, {
          slug: body.slug as string,
          // Stored like documents.content: redacted with the site's patterns.
          versions: versions.map(version => ({
            ...version,
            content: applyPiiRedactions(version.content, { patterns: piiPatterns }),
            ...(version.commitMessage ? { commitMessage: applyPiiRedactions(version.commitMessage, { patterns: piiPatterns }) } : {}),
          })),
        }),
      );
      return Response.json(result);
    }

    if (step === "document") {
      const {
        slug,
        title,
        content,
        tags,
        sensitiveInclude,
        hash,
        hashFunctionVersion,
        embedding,
        sensitive,
      } = body as {
        slug?: string;
        title?: string;
        content?: string;
        tags?: string[];
        sensitiveInclude?: string[];
        hash?: string;
        hashFunctionVersion?: number;
        embedding?: number[];
        sensitive?: boolean;
      };
      if (!slug || !title || typeof content !== "string" || !hash) {
        return new Response("slug, title, content, and hash are required", {
          status: 400,
        });
      }
      await upsertPublishedDocument({
        client,
        siteSlug,
        piiPatterns,
        runId: typeof body.runId === "string" ? body.runId : undefined,
        slug,
        title,
        content,
        tags: Array.isArray(tags) ? tags : [],
        sensitiveInclude: Array.isArray(sensitiveInclude) ? sensitiveInclude : [],
        hash,
        hashFunctionVersion,
        embedding: Array.isArray(embedding) ? embedding : undefined,
        sensitive: sensitive === true,
      });
      return Response.json({ ok: true });
    }

    if (step === "abort" || step === "scoped/abort") {
      if (step === "scoped/abort" && (typeof body.runId !== "string" || !body.runId.startsWith(OWNED_RUN_PREFIX))) return new Response("Scoped runId required", { status: 400 });
      const errorMessage =
        typeof body.error === "string" ? body.error.slice(0, 2000) : "publisher aborted";
      await client.mutation(api.sites.failPublish, { slug: siteSlug, error: errorMessage, runId: typeof body.runId === "string" ? body.runId : undefined });
      return Response.json({ ok: true });
    }

    if (step === "scoped/complete") {
      const unsupported = unsupportedPublisherResponse(request);
      if (unsupported) return unsupported;
      if (typeof body.runId !== "string" || !body.runId.startsWith(OWNED_RUN_PREFIX) ||
          !["content", "metadata"].includes(body.verification) || body.hashFunctionVersion !== 3 ||
          !Array.isArray(body.documents) || body.documents.length > 1000 ||
          body.documents.some((doc: any) => !doc || typeof doc.slug !== "string" || !doc.slug || typeof doc.hash !== "string" || typeof doc.sensitive !== "boolean" || !Array.isArray(doc.sensitiveInclude) || doc.sensitiveInclude.some((value: unknown) => typeof value !== "string")) ||
          !Array.isArray(body.assets) || body.assets.length > 1024 ||
          body.assets.some((asset: any) => !asset || typeof asset.path !== "string" || !asset.path || typeof asset.hash !== "string" || typeof asset.visibilityHash !== "string" || typeof asset.sensitive !== "boolean" || !["pdf", "file"].includes(asset.kind) || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 0)) {
        return new Response("Invalid completion scope or verification policy", { status: 400 });
      }
      assertPublishRun(site, body.runId);
      if (site.publishScope?.retire || body.retire !== undefined) {
        return new Response("Retirement requires scoped/finish after verification", { status: 409 });
      }
      const sameScope = (expected: string[], actual: string[]) => {
        const selected = new Set(actual);
        return expected.length === actual.length && selected.size === actual.length && expected.every(value => selected.has(value));
      };
      if (!site.publishScope || !sameScope(site.publishScope.documents, body.documents.map((doc: any) => doc.slug)) ||
          !sameScope(site.publishScope.assets, body.assets.map(assetKey))) {
        return new Response("Completion must verify the entire declared scope", { status: 409 });
      }
      return Response.json(
        await verifyAndCompleteScopedPublish({
          client,
          siteSlug,
          runId: body.runId,
          verification: body.verification,
          hashFunctionVersion: body.hashFunctionVersion,
          documents: body.documents,
          assets: body.assets,
          readinessWaitMs: READINESS_WAIT_MS,
        }),
      );
    }

    if (step === "finish" || step === "scoped/finish") {
      if (step === "scoped/finish" && (typeof body.runId !== "string" || !body.runId.startsWith(OWNED_RUN_PREFIX))) return new Response("Scoped runId required", { status: 400 });
      const runId = typeof body.runId === "string" ? body.runId : undefined;
      const deletedDocSlugs: unknown = body.deletedDocSlugs ?? [];
      const deletedAssetPaths: unknown = body.deletedAssetPaths ?? [];
      if (!isStringArray(deletedDocSlugs) || !isStringArray(deletedAssetPaths)) {
        return new Response("deletedDocSlugs and deletedAssetPaths must be arrays of strings", { status: 400 });
      }
      assertPublishRun(site, runId, { deletion: deletedDocSlugs.length > 0 || deletedAssetPaths.length > 0 });
      const retire = site.publishScope?.retire;
      if ((retire || body.retire !== undefined) && (step !== "scoped/finish" || !retire || !body.retire)) {
        return new Response("Retirement requires a declared scope and explicit confirmation", { status: 409 });
      }
      try {
        const retiredCount = retire
          ? await applyRetirement(client, siteSlug, runId!, site.publishScope!.documents, retire, body.retire)
          : undefined;
        for (const slug of deletedDocSlugs) {
          await client.mutation(
            api.documents.deleteBySlug,
            withSiteSlug(siteSlug, { slug }),
          );
        }
        for (const assetPath of deletedAssetPaths) {
          await client.mutation(
            api.documents.deletePdfAssetByPath,
            withSiteSlug(siteSlug, { path: assetPath }),
          );
          await client.mutation(
            api.documents.deleteFileAssetByPath,
            withSiteSlug(siteSlug, { path: assetPath }),
          );
        }
        const finished = await client.mutation(api.sites.finishPublish, { slug: siteSlug, runId, clientTraceId: backendClientTraceId() });
        return Response.json({ ok: true, revision: finished.revision, postPublishRunId: null, retiredCount });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        await client
          .mutation(api.sites.failPublish, { slug: siteSlug, error: message, runId })
          .catch(() => {});
        throw error;
      }
    }

    return new Response(`Unknown publish step: ${step}`, { status: 404 });
  } catch (error) {
    if (beginningSite) {
      await client.mutation(api.sites.failPublish, { ...beginningSite, error: "Publish planning failed" }).catch(() => {});
    }
    if (error instanceof Response) return error;
    logRouteError(step, error);
    const message = error instanceof Error ? error.message : String(error);
    return Response.json({ step, error: message }, { status: message.includes("Publish conflict:") || message.includes("publish already running") ? 409 : 500 });
  }
}
