import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { isGlobalManifestAsset, isListedManifestAsset, parseWikiManifest, wikiManifestCore, type WikiManifest, type WikiManifestAsset, type WikiManifestPage } from "@oncobase/wiki-content";
import { buildCompactTreeFromManifest } from "@oncobase/wiki-content/manifest-tree";

/** SHA-256 of the serialized core, the same value as the full builder's. The
 * snapshot is several megabytes, so prefer native WebCrypto (several times
 * faster than the pure-JS digest) and fall back where it is unavailable. */
async function hash(core: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(core));
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) return bytesToHex(new Uint8Array(await subtle.digest("SHA-256", bytes))).slice(0, 24);
  } catch { /* fall back to the portable digest */ }
  return bytesToHex(sha256(bytes)).slice(0, 24);
}
/** The public visibility of one upserted asset, read after the publish. */
export type ManifestAssetUpdate = { kind: "pdf" | "file"; path: string; listed: boolean; contentHash: string | null };
/** A changed page entry, with its asset version when it has one (W2). */
export type ManifestPageUpdate = WikiManifestPage & { assetsVersion?: string };

/** Apply asset upserts the way the full builder lists them: global manifest
 * assets (PDFs) in path order. Returns whether that set changed. */
function patchAssets(base: WikiManifestAsset[], updates: ManifestAssetUpdate[]) {
  // A snapshot built before W2 also lists images; the full builder no longer does.
  const assets = base.filter(isGlobalManifestAsset);
  let listedChanged = false;
  for (const update of updates) {
    if (!isGlobalManifestAsset(update)) continue;
    const index = assets.findIndex(asset => asset.kind === update.kind && asset.path === update.path);
    if (!update.listed) {
      if (index >= 0) { assets.splice(index, 1); listedChanged ||= isListedManifestAsset(update); }
    } else if (index >= 0) {
      assets[index] = { ...assets[index], contentHash: update.contentHash };
    } else {
      const at = assets.findIndex(asset => asset.kind === update.kind && asset.path > update.path);
      assets.splice(at < 0 ? assets.length : at, 0, { kind: update.kind, path: update.path, contentHash: update.contentHash, size: null });
      listedChanged ||= isListedManifestAsset(update);
    }
  }
  return { assets, listedChanged };
}

/** Page asset versions after the delta: changed pages take theirs (or lose
 * it), removed pages drop it; sorted by slug like the full builder's. */
function patchAssetVersions(base: Array<[string, string]> | undefined, updates: ManifestPageUpdate[], removals: Set<string>) {
  const versions = new Map(base ?? []);
  for (const slug of removals) versions.delete(slug);
  for (const page of updates) {
    if (page.assetsVersion) versions.set(page.slug, page.assetsVersion);
    else versions.delete(page.slug);
  }
  const sorted = [...versions].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return sorted.length ? sorted : undefined;
}

/** Public document and asset upserts, plus removals: `removed` names slugs
 * that are now sensitive or deleted, so they leave the public manifest.
 * Additions and removals rebuild the tree from the verified snapshot. */
export async function patchManifestPages(raw: unknown, siteSlug: string, expectedHash: string, updates: ManifestPageUpdate[], assetUpdates: ManifestAssetUpdate[] = [], removed: string[] = []) {
  parseWikiManifest(raw); // Validate shape, but do not hash the parser's normalized key order.
  const base = raw as WikiManifest;
  const core = wikiManifestCore(base);
  if (base.siteSlug !== siteSlug || base.scope !== "public" || base.manifestHash !== expectedHash || await hash(core) !== expectedHash) return null;
  if (updates.some(page => !page || page.sensitive)) return null;
  // The entry itself never carries the asset version; it lives in assetVersions.
  const entries: WikiManifestPage[] = updates.map(({ assetsVersion: _version, ...page }) => page);
  const replacements = new Map(entries.map(page => [page.slug, page]));
  const removals = new Set(removed);
  if (replacements.size !== updates.length || updates.some(page => removals.has(page.slug))) return null;
  const existing = new Set(base.pages.map(page => page.slug));
  const additions = entries.filter(page => !existing.has(page.slug));
  const dropped = removed.some(slug => existing.has(slug));
  const pages = base.pages.filter(page => !removals.has(page.slug))
    .map(page => replacements.has(page.slug) ? { ...page, ...replacements.get(page.slug) } : page);
  // Convex serializes both metadata queries in the same key order. Preserve it,
  // including for additions, because the wire representation defines the hash.
  pages.push(...additions);
  if (additions.length) pages.sort((a, b) => a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  const { assets, listedChanged } = patchAssets(base.assets, assetUpdates);
  const assetVersions = patchAssetVersions(base.assetVersions, updates, removals);
  const next = wikiManifestCore({ ...core, compactTree: additions.length || dropped || listedChanged ? buildCompactTreeFromManifest(pages, assets.filter(isListedManifestAsset)) : base.compactTree, pages, assets, assetVersions });
  return JSON.stringify({ ...next, manifestHash: await hash(next), generatedAt: new Date().toISOString() });
}
