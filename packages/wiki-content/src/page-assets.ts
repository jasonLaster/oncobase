/**
 * Server-side helpers for the image versions a page body carries (P11).
 *
 * The global manifest no longer lists images. A page body instead carries
 * `assetHashes` for the public images it references, and the reader versions
 * those image URLs from it. When an image changes without its page, the
 * writer gives each owning page a new asset version (`pageAssetVersions` in
 * Convex); the manifest lists it, the page's body URL changes, and readers
 * refetch the body with the new hash.
 *
 * Kept out of the package index: the reader bundle never needs it.
 */
import { isManifestFileAssetPath } from "./index.ts";

/**
 * An image with more owners than this is never versioned by page bodies
 * (its URL stays unversioned, so always fresh), and a change to it never
 * fans out to its owners. Bounds a single asset write to this many stamp
 * writes; real images have one or two owners.
 */
export const PAGE_ASSET_OWNER_LIMIT = 64;

/** At most this many candidate paths are looked up for one page body. */
export const PAGE_ASSET_CANDIDATE_LIMIT = 96;

function normalizePosixPath(value: string) {
  const output: string[] = [];
  for (const part of value.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { output.pop(); continue; }
    output.push(part);
  }
  return output.join("/");
}

/** The reference's target path, and whether it is already a stored path
 * (`/api/file?path=…`, which the reader passes through unresolved). */
function referenceTarget(raw: string): { path: string; exact: boolean } | null {
  let reference = raw.trim().replace(/^<|>$/g, "").replace(/\s+["'].*$/, "");
  if (!reference || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(reference)) return null;
  try {
    if (reference.includes("/api/file?")) {
      const path = new URL(reference, "https://oncobase.local").searchParams.get("path");
      return path ? { path: path.replace(/^\/+/, ""), exact: true } : null;
    }
    reference = decodeURIComponent(reference.split(/[?#]/)[0] ?? "");
  } catch {
    // Keep a malformed but otherwise usable reference.
  }
  return reference.startsWith("/api/") ? null : { path: reference, exact: false };
}

/**
 * The stored paths an image reference in `content` may resolve to, the way
 * the reader resolves image sources (`resolveAssetPath` in wiki-markdown):
 * relative to the page's directory, or from the root when it starts with a
 * slash. The publisher also accepts a root-relative path without the slash,
 * so both are candidates; the asset row's `ownerSlugs` decides.
 */
export function pageImageCandidatePaths(slug: string, content: string): string[] {
  const references: string[] = [];
  for (const match of content.matchAll(/!\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) references.push(match[1]!);
  for (const match of content.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) references.push(match[1]!);
  for (const match of content.matchAll(/(?:src|href)=["']([^"']+)["']/gi)) references.push(match[1]!);
  for (const match of content.matchAll(/<img\b([^>]*)>/gi)) {
    const attributes = match[1]!;
    if (!/\sdata-theme-pair(?:\s|=|\/?$)/i.test(attributes)) continue;
    const src = attributes.match(/(?:^|\s)src\s*=\s*["']([^"']+)["']/i)?.[1];
    if (src && /-light\.[a-zA-Z0-9]+$/.test(src)) references.push(src.replace(/-light(\.[a-zA-Z0-9]+)$/, "-dark$1"));
  }
  const directory = slug.split("/").slice(0, -1).join("/");
  const candidates = new Set<string>();
  for (const raw of references) {
    const reference = referenceTarget(raw);
    if (!reference || !isManifestFileAssetPath(reference.path)) continue;
    const target = reference.path;
    if (reference.exact || target.startsWith("/")) {
      candidates.add(normalizePosixPath(target));
    } else {
      candidates.add(normalizePosixPath(directory ? `${directory}/${target}` : target));
      candidates.add(normalizePosixPath(target));
    }
    if (candidates.size >= PAGE_ASSET_CANDIDATE_LIMIT) break;
  }
  candidates.delete("");
  return [...candidates].slice(0, PAGE_ASSET_CANDIDATE_LIMIT).sort();
}
