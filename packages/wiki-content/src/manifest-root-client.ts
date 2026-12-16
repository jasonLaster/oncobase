/**
 * The W1 root client's parsing and chunk fetching, loaded on first use by
 * `validateManifestRoot` and `fetchManifestChunks` in ./index.ts so neither
 * (nor the chunk library and SHA-256 behind `verifyChunkBody`) sits in the
 * reader's first-paint graph.
 */
import {
  asNumber, asScope, asString, assertObject, expandManifestRow, MANIFEST_CHUNK_BATCH, MANIFEST_CHUNK_PARALLEL,
  parseManifestAsset, parseManifestPage, urlWithParams, WIKI_MANIFEST_ROOT_VERSION,
  type FetchManifestChunksResult, type WikiManifestChunkResult, type WikiManifestOverlayAssetRow, type WikiManifestRoot,
  type WikiManifestRootOverlay, type WikiManifestRootSection,
} from "./index.ts";
import { verifyChunkBody, type ChunkEntry, type PageRow, type Section as ManifestChunkSection } from "./manifest-chunks.ts";

const MANIFEST_ROOT_SECTIONS = ["pages", "assets", "dirs"] as const;

function parseChunkEntries(value: unknown, label: string): ChunkEntry[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value.map((entry) => {
    if (!Array.isArray(entry) || entry.length !== 4 || typeof entry[0] !== "string" || typeof entry[1] !== "string" || !entry[1] ||
        !Number.isInteger(entry[2]) || entry[2] < 0 || !Number.isInteger(entry[3]) || entry[3] < 0) {
      throw new Error(`${label} has an invalid chunk entry`);
    }
    return [entry[0], entry[1], entry[2], entry[3]] as ChunkEntry;
  });
}

function parseOverlayPageRow(value: unknown): PageRow {
  if (!Array.isArray(value) || (value.length !== 7 && value.length !== 8)) throw new Error("Invalid overlay page row");
  parseManifestPage(expandManifestRow(value.slice(0, 7), "page"));
  if (value.length === 8 && (typeof value[7] !== "string" || !value[7])) throw new Error("Invalid overlay page row");
  return value as PageRow;
}

function parseOverlayAssetRow(value: unknown): WikiManifestOverlayAssetRow {
  const asset = parseManifestAsset(expandManifestRow(value, "asset"));
  return [asset.kind, asset.path, asset.contentHash, asset.size];
}

/**
 * Parse a `wireFormat: "root-v1"` manifest root. Throws on anything this
 * client cannot apply, including a depth-2 section (decision D1: reserved in
 * the format, not built yet), so the caller falls back to the legacy manifest.
 * Entry order and chunk bodies are checked by the sync, against the library.
 */
export function parseManifestRoot(value: unknown): WikiManifestRoot {
  const object = assertObject(value, "manifest root");
  if (object.wireFormat !== "root-v1") throw new Error(`Unsupported manifest root wireFormat: ${String(object.wireFormat)}`);
  if (object.rootVersion !== WIKI_MANIFEST_ROOT_VERSION) throw new Error(`Unsupported manifest rootVersion: ${String(object.rootVersion)}`);
  const sectionsObject = assertObject(object.sections, "manifest root sections");
  const sections = {} as Record<ManifestChunkSection, WikiManifestRootSection>;
  for (const section of MANIFEST_ROOT_SECTIONS) {
    const value = assertObject(sectionsObject[section], `manifest root section ${section}`);
    if (value.depth !== 1) throw new Error(`Unsupported manifest root depth for ${section}: ${String(value.depth)}`);
    sections[section] = { depth: 1, entries: parseChunkEntries(value.entries, `manifest root ${section}`) };
  }
  const scope = asScope(object.scope);
  let overlay: WikiManifestRootOverlay | null = null;
  if (object.overlay != null) {
    const raw = assertObject(object.overlay, "manifest root overlay");
    const hash = asString(raw.hash, "overlay.hash");
    if (raw.unchanged === true) {
      overlay = { hash, unchanged: true };
    } else {
      if (!Array.isArray(raw.pages) || !Array.isArray(raw.assets)) throw new Error("manifest root overlay must list pages and assets");
      overlay = { hash, pages: raw.pages.map(parseOverlayPageRow), assets: raw.assets.map(parseOverlayAssetRow) };
    }
  }
  if (scope === "public" && overlay) throw new Error("A public manifest root has no overlay");
  const ruleId = asNumber(object.ruleId, "manifest root ruleId");
  return {
    wireFormat: "root-v1",
    schemaVersion: asNumber(object.schemaVersion, "manifest root schemaVersion"),
    siteSlug: asString(object.siteSlug, "manifest root siteSlug"),
    scope,
    manifestHash: asString(object.manifestHash, "manifest root manifestHash"),
    generatedAt: asString(object.generatedAt, "manifest root generatedAt"),
    rootVersion: WIKI_MANIFEST_ROOT_VERSION,
    ruleId,
    sections,
    overlay,
  };
}

/** Run `tasks` with at most `limit` in flight; results in input order. */
async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** A chunk body as its exact bytes: a string, or rows a server re-serialized (JSON.stringify round-trips the canonical body). */
function chunkBodyText(body: unknown) {
  return typeof body === "string" ? body : JSON.stringify(body);
}

type ChunkFetchContext = { fetchFn: typeof fetch; baseUrl: string; credentials: RequestCredentials; requestTimeoutMs: number };

/**
 * Fetch chunk bodies by hash and verify each (D9). Up to
 * `MANIFEST_CHUNK_PARALLEL` hashes use the immutable per-chunk URL, all in
 * parallel, so the HTTP cache answers repeats; more use the NDJSON batch
 * endpoint, `MANIFEST_CHUNK_BATCH` per request. A 404 or a `missing` line is
 * `missing`; a body whose hash differs is `mismatch`, and so is a 503 (the
 * server found the stored chunk corrupt). Other HTTP failures throw.
 */
export async function fetchManifestChunks(
  { fetchFn, baseUrl, credentials, requestTimeoutMs }: ChunkFetchContext,
  hashes: readonly string[],
  signal?: AbortSignal,
): Promise<FetchManifestChunksResult> {
  const unique = [...new Set(hashes)];
  let requests = 0;
  let bytes = 0;
  const verified = async (hash: string, body: string): Promise<WikiManifestChunkResult> =>
    await verifyChunkBody(hash, body) ? { hash, status: "ok", body, bytes: body.length } : { hash, status: "mismatch" };
  const request = async (url: string, accept: string, requestCache: RequestCache) => {
    const controller = new AbortController();
    const timeout = globalThis.setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      requests++;
      const response = await fetchFn(url, { cache: requestCache, credentials, headers: { Accept: accept },
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal });
      if (response.status === 404) return MISSING;
      if (response.status === 503) return CORRUPT;
      if (!response.ok) throw new Error(`Wiki request failed: ${response.status} ${response.statusText}`);
      const text = await response.text();
      bytes += text.length;
      return text;
    } catch (error) {
      if (controller.signal.aborted) throw new Error(`Wiki request timed out after ${requestTimeoutMs}ms`);
      throw error;
    } finally {
      globalThis.clearTimeout(timeout);
    }
  };
  const MISSING = Symbol("missing");
  const CORRUPT = Symbol("corrupt");
  let results: WikiManifestChunkResult[];
  if (unique.length <= MANIFEST_CHUNK_PARALLEL) {
    // The URL names one immutable body: let the HTTP cache answer it.
    results = await mapLimited(unique, MANIFEST_CHUNK_PARALLEL, async hash => {
      const text = await request(urlWithParams(baseUrl, `/api/wiki/manifest/chunk/${encodeURIComponent(hash)}`, {}), "application/json", "default");
      if (text === MISSING) return { hash, status: "missing" as const };
      return text === CORRUPT ? { hash, status: "mismatch" as const } : verified(hash, text);
    });
  } else {
    const groups: string[][] = [];
    for (let start = 0; start < unique.length; start += MANIFEST_CHUNK_BATCH) groups.push(unique.slice(start, start + MANIFEST_CHUNK_BATCH));
    const answered = new Map<string, string | null | typeof CORRUPT>();
    await mapLimited(groups, 4, async group => {
      const text = await request(urlWithParams(baseUrl, "/api/wiki/manifest/chunks", { ids: group.join(",") }), "application/x-ndjson, application/json", "default");
      if (text === MISSING || text === CORRUPT) {
        for (const hash of group) answered.set(hash, text === CORRUPT ? CORRUPT : null);
        return;
      }
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        const item = assertObject(JSON.parse(line), "manifest chunk line");
        const hash = asString(item.hash, "manifest chunk hash");
        if (!group.includes(hash)) continue;
        answered.set(hash, item.missing === true || item.body == null ? null : chunkBodyText(item.body));
      }
    });
    results = await Promise.all(unique.map(async hash => {
      const body = answered.get(hash);
      if (body === CORRUPT) return { hash, status: "mismatch" as const };
      return body == null ? { hash, status: "missing" as const } : verified(hash, body);
    }));
  }
  return { chunks: results, requests, bytes };
}
