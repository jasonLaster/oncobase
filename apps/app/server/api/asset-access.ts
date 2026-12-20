import type { ConvexHttpClient } from "convex/browser";
import type { SessionUser } from "../reader-access";
import { fetchAccessibleSlugs, fetchSlugSensitivity } from "../slug-batch";

type Asset = { path: string; sensitive?: boolean; ownerSlugs?: string[] };

// Both a folder note (a/b.md) and its index (a/b/index.md) can own
// a/b/attachments/file.pdf, even when publication recorded no backlink.
function possibleOwners(asset: Asset) {
  const slugs = new Set(asset.ownerSlugs);
  slugs.add(asset.path.replace(/\.[^/.]+$/, ""));
  for (let i = asset.path.indexOf("/"); i > 0; i = asset.path.indexOf("/", i + 1)) {
    const folder = asset.path.slice(0, i);
    slugs.add(folder);
    slugs.add(folder + "/index");
  }
  return [...slugs];
}

/** Missing entries are denied. Check current page restrictions before
 * fetching bytes or returning validators, including for stale public assets. */
export async function readableAssets(
  client: ConvexHttpClient, siteSlug: string, user: SessionUser | null, assets: Asset[],
) {
  const readable = new Map<string, "public" | "session">();
  const candidates = assets.map(asset => ({ asset, slugs: possibleOwners(asset) }));
  const sensitivity = await fetchSlugSensitivity(client, siteSlug, candidates.flatMap(row => row.slugs));
  const restricted = new Map<string, string[]>();
  for (const { asset, slugs } of candidates) {
    if (typeof asset.sensitive !== "boolean" || !Array.isArray(asset.ownerSlugs)) continue;
    const owners = slugs.filter(slug => sensitivity.get(slug) === true);
    if (!asset.sensitive && !owners.length) {
      readable.set(asset.path, "public");
      continue;
    }
    const required = [...new Set([...asset.ownerSlugs, ...owners])];
    if (required.length) restricted.set(asset.path, required);
  }
  const allowed = await fetchAccessibleSlugs(client, siteSlug, user, [...restricted.values()].flat());
  for (const [path, required] of restricted) {
    if (required.every(slug => allowed.has(slug))) readable.set(path, "session");
  }
  return readable;
}
