/**
 * Page asset versions (W2, publish scale).
 *
 * The global manifest does not list images. A public page body carries the
 * hashes of the public images it references and owns (`documents.pageAssets`,
 * `@oncobase/wiki-content/page-assets`). When an image changes without its
 * page, each owning page whose body would now differ gets a new version here,
 * and the write journals those pages as document changes: the manifest delta
 * re-reads their entries, the page's body URL moves, and readers fetch the
 * body again with the new hashes.
 *
 * Restricted images are different: the signed-in manifest overlay still lists
 * them (per user, never in the public snapshot), so a change to one journals
 * its asset key and bumps the manifest revision, as before, for the session
 * reader's known token. The public snapshot's bytes do not change.
 *
 * Fan-out is bounded: a body versions an image only while it has at most
 * PAGE_ASSET_OWNER_LIMIT owners, so one write stamps at most twice that many
 * pages; more than DELTA_JOURNAL_LIMIT pages journal one full build instead.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { isManifestFileAssetPath } from "@oncobase/wiki-content";
import { PAGE_ASSET_OWNER_LIMIT } from "@oncobase/wiki-content/page-assets";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { hasCompleteAssetVisibility } from "./assetVisibility";
import { recordPublishChange } from "./publishRun";
import type { SiteCtx } from "./site";

/** Owner pages journaled one by one per asset write; beyond, a full build. */
export const DELTA_JOURNAL_LIMIT = 32;

/** What a file asset row contributes to page bodies. */
export type ImageRowState = {
  contentHash?: string;
  ownerSlugs?: string[];
  sensitive?: boolean;
  deletedAt?: number;
} | null;

/** The hash a body of `slug` shows for this image, or null when it shows
 * none (missing, deleted, restricted, unhashed, not owned, or too shared).
 * `documents.pageAssets` applies exactly this rule. */
export function bodyImageHash(row: ImageRowState, slug: string): string | null {
  if (!row || row.deletedAt || !row.contentHash) return null;
  if (!hasCompleteAssetVisibility(row) || row.sensitive === true) return null;
  const owners = row.ownerSlugs!;
  return owners.length <= PAGE_ASSET_OWNER_LIMIT && owners.includes(slug) ? row.contentHash : null;
}

/** Pages whose body image hashes differ between the two states of `path`. */
export function changedImageOwners(path: string, before: ImageRowState, after: ImageRowState): string[] {
  if (!isManifestFileAssetPath(path)) return [];
  const candidates = new Set<string>();
  // A side with too many owners shows nothing to any of them.
  for (const row of [before, after]) {
    const owners = row?.ownerSlugs ?? [];
    if (owners.length <= PAGE_ASSET_OWNER_LIMIT) for (const slug of owners) candidates.add(slug);
  }
  return [...candidates].filter(slug => bodyImageHash(before, slug) !== bodyImageHash(after, slug)).sort();
}

/** Live, but not publicly readable: the session overlay lists these images. */
function isRestricted(row: ImageRowState) {
  return Boolean(row && !row.deletedAt && (!hasCompleteAssetVisibility(row) || row.sensitive === true));
}

function sameImageState(a: ImageRowState, b: ImageRowState) {
  const live = (row: ImageRowState) => row && !row.deletedAt ? row : null;
  const x = live(a), y = live(b);
  if (!x || !y) return x === y;
  return x.contentHash === y.contentHash && x.sensitive === y.sensitive && JSON.stringify(x.ownerSlugs ?? null) === JSON.stringify(y.ownerSlugs ?? null);
}

/** Whether the write changes what a signed-in manifest lists for `path`. */
export function restrictedImageChanged(path: string, before: ImageRowState, after: ImageRowState) {
  return isManifestFileAssetPath(path) && (isRestricted(before) || isRestricted(after)) && !sameImageState(before, after);
}

function nextVersion(previous: string | undefined, path: string, hash: string | null) {
  return bytesToHex(sha256(new TextEncoder().encode(`${previous ?? ""}\0${path}\0${hash ?? "-"}`))).slice(0, 12);
}

export async function pageAssetVersion(ctx: QueryCtx | MutationCtx, siteId: Id<"sites">, slug: string) {
  // eslint-disable-next-line no-restricted-syntax -- Caller resolved the site; the index starts with its id.
  return ctx.db.query("pageAssetVersions").withIndex("by_site_slug", q => q.eq("siteId", siteId).eq("slug", slug)).first();
}

/**
 * Call in the transaction that writes a file (non-manifest) asset, with the
 * row's live state before and after the write. Stamps each page whose public
 * body changes and journals it (owned runs), journals a restricted image by
 * key, or invalidates the manifest once (legacy runs). A write that changes
 * neither journals nothing: an unchanged image, a data file, an image no
 * page owns. Returns the stamped pages.
 */
export async function recordFileAssetChange(ctx: MutationCtx, site: SiteCtx, owned: boolean, path: string, before: ImageRowState, after: ImageRowState) {
  const siteId = site.siteId;
  const owners = siteId ? changedImageOwners(path, before, after) : [];
  const restricted = restrictedImageChanged(path, before, after);
  const now = Date.now();
  for (const slug of owners) {
    const existing = await pageAssetVersion(ctx, siteId!, slug);
    const version = nextVersion(existing?.version, path, bodyImageHash(after, slug));
    if (existing) await ctx.db.patch(existing._id, { version, updatedAt: now });
    else await ctx.db.insert("pageAssetVersions", { siteId: siteId!, slug, version, updatedAt: now });
  }
  if (!owners.length && !restricted) return owners;
  if (!owned) await recordPublishChange(ctx, site.site, false);
  else if (owners.length > DELTA_JOURNAL_LIMIT) await recordPublishChange(ctx, site.site, true);
  else {
    for (const slug of owners) await recordPublishChange(ctx, site.site, true, slug);
    if (restricted) await recordPublishChange(ctx, site.site, true, undefined, `file:${path}`);
  }
  return owners;
}
