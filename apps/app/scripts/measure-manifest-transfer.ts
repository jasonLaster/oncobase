/** Synthetic, content-free transport budget. Run from the repo root:
 * bun apps/app/scripts/measure-manifest-transfer.ts [--pages 10000] [--runs 5]
 * This measures representation/transfer bytes and local server CPU, not
 * production startup time. The `v3` section measures the W1 chunked format:
 * root and chunk response bytes, and the time to assemble the legacy manifest
 * from chunks (cold instance, warm chunk cache after a one-page publish, and
 * a repeat of the same root). */
import { createHash } from "node:crypto";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { buildCompactTreeFromManifest, compactWikiManifest, parseWikiManifest, type WikiManifest, type WikiManifestAsset } from "@oncobase/wiki-content";
import {
  createManifestSnapshotCache,
  createWikiManifestChunkResponse,
  createWikiManifestResponse,
  manifestChunksFromManifest,
  type WikiApiContext,
  type WikiApiDocumentsGateway,
} from "@oncobase/wiki-content/server";

const { values } = parseArgs({ options: { pages: { type: "string", default: "10000" }, runs: { type: "string", default: "5" } } });
const pageCount = Number(values.pages), runs = Number(values.runs);
if (!Number.isInteger(pageCount) || pageCount < 100 || pageCount > 200_000 || !Number.isInteger(runs) || runs < 1 || runs > 50) throw new Error("Use --pages 100..200000 --runs 1..50");

const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 24);
const makePages = (count: number) => Array.from({ length: count }, (_, i) => ({
  slug: `wiki/section-${i % 20}/note-${i}`, title: `Reference note ${i}`,
  tags: ["reference", `topic-${i % 37}`], description: `Synthetic description for reference note ${i}.`,
  contentHash: hash(String(i)), sensitive: false, size: 1000 + i,
}));

// --- v2 representations (unchanged baseline) ---------------------------------
const pages = makePages(5000);
const manifest: WikiManifest = {
  schemaVersion: 1, siteSlug: "synthetic", scope: "public", manifestHash: "synthetic-revision",
  generatedAt: "2026-09-15T00:00:00Z", pages,
  compactTree: buildCompactTreeFromManifest(pages), assets: [],
};
const samples = [manifest, compactWikiManifest(manifest)].map((payload, i) => {
  const json = JSON.stringify(payload);
  const bytes = Buffer.byteLength(json);
  const gzipBytes = gzipSync(json).byteLength;
  const start = performance.now();
  for (let run = 0; run < 20; run++) parseWikiManifest(JSON.parse(json));
  return { format: i ? "compact-v1" : "legacy", bytes, gzipBytes,
    parseMs: Number(((performance.now() - start) / 20).toFixed(2)),
    transferSecondsAt256Kbps: Number((gzipBytes * 8 / 256_000).toFixed(2)) };
});

// --- v3 (W1) -----------------------------------------------------------------
// A site shaped like the measured one: ~11% PDFs per page, ~10% of pages with image versions.
const v3Pages = makePages(pageCount);
const pdfs: WikiManifestAsset[] = Array.from({ length: Math.round(pageCount * 0.11) }, (_, i) => ({
  kind: "pdf", path: `sources/section-${i % 20}/paper-${i}.pdf`, contentHash: hash(`pdf-${i}`), size: null }));
const gateway = (list: typeof v3Pages): WikiApiDocumentsGateway => {
  const none = async () => ({ page: [], isDone: true, continueCursor: null });
  return {
    listManifestPage: async () => ({ page: list, isDone: true, continueCursor: null }),
    listPdfAssetVisibilityPage: async () => ({ page: pdfs.map(asset => ({ path: asset.path, ownerSlugs: [], sensitive: false, contentHash: asset.contentHash })), isDone: true, continueCursor: null }),
    listPageAssetVersionsPage: async () => ({ page: list.filter((_, i) => i % 10 === 3).map(p => ({ slug: p.slug, version: hash(`img-${p.slug}`) })), isDone: true, continueCursor: null }),
    listFileAssetVisibilityPage: none, listPageWithContent: none, listPdfAssetPathsPage: none, listFileAssetPathsPage: none,
    getBySlug: async () => null,
  };
};
const v2Json = async (list: typeof v3Pages) => (await createWikiManifestResponse(new Request("https://measure.invalid/api/wiki/manifest"),
  { siteSlug: "synthetic", documents: gateway(list), manifestAssetVersions: true, getSessionUser: async () => null })).text();

const baseJson = await v2Json(v3Pages);
const base = manifestChunksFromManifest(JSON.parse(baseJson) as WikiManifest);
// One page edited: the next root shares every chunk but one.
const editedJson = await v2Json(v3Pages.map((page, i) => i === Math.floor(pageCount / 2) ? { ...page, title: "Edited" } : page));
const edited = manifestChunksFromManifest(JSON.parse(editedJson) as WikiManifest);

const forbidden = new Proxy({}, { get: () => async () => { throw new Error("live read"); } }) as WikiApiDocumentsGateway;
function v3Context(chunked: typeof base, cache = createManifestSnapshotCache()) {
  const stats = { chunkCalls: 0, chunksRead: 0 };
  const context: WikiApiContext = { siteSlug: "synthetic", documents: forbidden, getSessionUser: async () => null, manifestSnapshotCache: cache,
    getManifestRoot: async () => chunked.record,
    getManifestChunks: async (hashes) => { stats.chunkCalls++; stats.chunksRead += hashes.length; return hashes.map(h => chunked.chunks.get(h) ?? null); } };
  return { context, stats };
}
const gz = { headers: { "Accept-Encoding": "gzip" } };
const bodyBytes = async (response: Response) => (await response.arrayBuffer()).byteLength;
const rawBytes = (text: string) => Buffer.byteLength(text);
const stats = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { median: Number(sorted[Math.floor(sorted.length / 2)]!.toFixed(2)), min: Number(sorted[0]!.toFixed(2)), max: Number(sorted[sorted.length - 1]!.toFixed(2)) };
};

// Root response bytes (public), raw and gzip, through the real handler.
const { context: rootContext } = v3Context(base);
const rootRaw = await bodyBytes(await createWikiManifestResponse(new Request("https://measure.invalid/api/wiki/manifest?format=compact-v1&root=1"), rootContext));
const rootGzip = await bodyBytes(await createWikiManifestResponse(new Request("https://measure.invalid/api/wiki/manifest?format=compact-v1&root=1", gz), rootContext));

// Chunk response bytes per section, raw and gzip, through the chunk handler.
const chunkBytes: Record<string, { count: number; raw: ReturnType<typeof stats>; gzip: ReturnType<typeof stats>; totalRaw: number; totalGzip: number }> = {};
for (const section of ["pages", "assets", "dirs"] as const) {
  const raws: number[] = [], gzips: number[] = [];
  for (const [, chunkHash] of base.root.sections[section].entries) {
    raws.push(await bodyBytes(await createWikiManifestChunkResponse(new Request("https://measure.invalid/c"), rootContext, chunkHash)));
    gzips.push(await bodyBytes(await createWikiManifestChunkResponse(new Request("https://measure.invalid/c", gz), rootContext, chunkHash)));
  }
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  chunkBytes[section] = { count: raws.length, raw: stats(raws), gzip: stats(gzips), totalRaw: sum(raws), totalGzip: sum(gzips) };
}

// Server time to assemble the legacy manifest from chunks (compact-v1, gzip, as readers ask).
const legacyRequest = () => new Request("https://measure.invalid/api/wiki/manifest?format=compact-v1", gz);
async function timed(context: WikiApiContext) {
  const started = performance.now();
  const response = await createWikiManifestResponse(legacyRequest(), context);
  const bytes = await bodyBytes(response);
  if (!response.ok || !/^chunks/.test(response.headers.get("X-Wiki-Manifest-Source") ?? "")) throw new Error("Not assembled from chunks");
  return { ms: performance.now() - started, bytes };
}
const cold: number[] = [], warmChunks: number[] = [], repeat: number[] = [];
let legacyGzip = 0, chunksReadAfterPublish = 0;
await timed(v3Context(base).context); // JIT warm-up, discarded
for (let run = 0; run < runs; run++) {
  const cache = createManifestSnapshotCache();
  const first = await timed(v3Context(base, cache).context);
  cold.push(first.ms);
  legacyGzip = first.bytes;
  repeat.push((await timed(v3Context(base, cache).context)).ms);
  const next = v3Context(edited, cache);
  warmChunks.push((await timed(next.context)).ms);
  chunksReadAfterPublish = next.stats.chunksRead;
}
// v2 baseline: the same legacy manifest decoded from one snapshot (cold, as the v2 path does).
const v2Cold: number[] = [];
for (let run = 0; run < runs; run++) {
  const started = performance.now();
  const response = await createWikiManifestResponse(legacyRequest(), { siteSlug: "synthetic", documents: forbidden, getSessionUser: async () => null,
    manifestSnapshotCache: createManifestSnapshotCache(), getManifestSnapshot: async () => ({ hash: JSON.parse(baseJson).manifestHash, revision: 1, read: async () => baseJson }) });
  await bodyBytes(response);
  v2Cold.push(performance.now() - started);
}

console.log(JSON.stringify({
  conditions: "5000 synthetic pages, unique 24-character hashes, 20 sections; gzip; local parse timing; transfer estimate excludes latency, backend and JavaScript",
  samples,
  v3: {
    conditions: `${pageCount} synthetic pages, ${pdfs.length} PDFs, 10% of pages with image versions; in-memory chunk store (no network); ${runs} runs; times are server CPU in this process`,
    entries: Object.fromEntries((["pages", "assets", "dirs"] as const).map(section => [section, base.root.sections[section].entries.length])),
    rootResponseBytes: { raw: rootRaw, gzip: rootGzip },
    chunkResponseBytes: chunkBytes,
    legacyCompactBytes: { raw: rawBytes(JSON.stringify(compactWikiManifest(JSON.parse(baseJson)))), gzip: legacyGzip },
    legacyAssembleMs: { cold: stats(cold), warmChunksAfterOnePagePublish: stats(warmChunks), repeatSameRoot: stats(repeat), v2SnapshotCold: stats(v2Cold) },
    chunksReadAfterOnePagePublish: chunksReadAfterPublish,
  },
}, null, 2));
