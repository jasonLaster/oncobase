import { readerContentVersion, type WikiManifest, type WikiPageRecord } from "@oncobase/wiki-content";
import { byteSize } from "../wiki-utils";
import { events } from "./schema";

// Store-side only. The paint-critical graph imports wiki-utils for slug
// helpers; keeping these builders here keeps the LiveStore schema (and Effect)
// out of that graph.
export function manifestToEvent(manifest: WikiManifest, receivedAt: number) {
  return events.manifestApplied({
    siteSlug: manifest.siteSlug,
    scope: manifest.scope,
    manifestHash: manifest.manifestHash,
    generatedAt: manifest.generatedAt,
    receivedAt,
    manifestSize: byteSize(JSON.stringify(manifest)),
    compactTreeJson: JSON.stringify(manifest.compactTree),
    // The reader keys bodies by content hash plus asset version (W2): an
    // image-only change moves the page's version, so its body refreshes.
    pagesJson: JSON.stringify(manifest.assetVersions?.length ? withAssetVersions(manifest) : manifest.pages),
    assetsJson: JSON.stringify(manifest.assets),
  });
}

function withAssetVersions(manifest: WikiManifest) {
  const versions = new Map(manifest.assetVersions);
  return manifest.pages.map(page => versions.has(page.slug)
    ? { ...page, contentHash: readerContentVersion(page.contentHash, versions.get(page.slug)) } : page);
}

export function pageToEvent(page: WikiPageRecord) {
  return events.pageContentFetched({
    slug: page.slug,
    title: page.title,
    content: page.content,
    tags: page.tags,
    contentHash: readerContentVersion(page.contentHash, page.assetsVersion),
    ...(page.assetHashes ? { assetHashes: page.assetHashes } : {}),
    sensitive: page.sensitive,
    size: byteSize(page.content),
    fetchedAt: Date.now(),
  });
}
