import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { v } from "convex/values";
import { manifestFormat, queueManifestRootBuild } from "./manifestRoot";

// 2: assets carry content hashes and include image files (P11). A bump makes
// every installed snapshot stale; readers then request a rebuild.
// 3: redact titles and descriptions before hashing. Never reuse a raw base.
export const MANIFEST_SNAPSHOT_VERSION = 3;
const BUILD_LEASE_MS = 120_000;
/** `assets` holds `kind:path` keys of upserted assets; the delta builder re-reads
 * each row, so a key whose row is unchanged patches to the same entry. */
export type ManifestDelta = { baseRevision: number; slugs: string[]; assets?: string[] };
/** v2 only: the v2 delta builder patches at most this many keys per kind. */
export const MANIFEST_DELTA_LIMIT = 128;
export const manifestDeltaValidator = v.object({ baseRevision: v.number(), slugs: v.array(v.string()), assets: v.optional(v.array(v.string())) });

/** A scoped publisher's live lease. Builds assembled under it are discarded at
 * install, and its finish/fail/expiry path owns queueing the next build. */
export function hasActiveScopedWriter(site: { publishRunId?: string; publishLockUntil?: number }, now = Date.now()) {
  return Boolean(site.publishRunId?.startsWith("scoped:")) && (site.publishLockUntil ?? 0) > now;
}

/** Queue the builds a site's manifest format needs: v2 (format 2 and
 * "shadow"), v3 (format 3 and "shadow"). See `lib/manifestRoot.ts`. */
export async function queueManifestBuild(ctx: MutationCtx, siteId: Id<"sites">, delayMs = 1000, delta?: ManifestDelta, clientTraceId?: string, attempt = 0) {
  const site = await ctx.db.get(siteId);
  if (!site || site.status !== "active") return;
  const format = manifestFormat(site);
  if (format !== 3) await queueSnapshotBuild(ctx, siteId, delayMs, delta, clientTraceId, attempt);
  if (format !== 2) await queueManifestRootBuild(ctx, siteId, delayMs, delta, clientTraceId, attempt);
}

/** The v2 snapshot build only (retries and stale v2 installs). Never on a format-3 site. */
export async function queueSnapshotBuild(ctx: MutationCtx, siteId: Id<"sites">, delayMs = 1000, delta?: ManifestDelta, clientTraceId?: string, attempt = 0) {
  const site = await ctx.db.get(siteId);
  if (!site || site.status !== "active" || manifestFormat(site) === 3) return;
  if (site.manifestBuildQueuedAt && Date.now() - site.manifestBuildQueuedAt < BUILD_LEASE_MS) return;
  const queuedAt = Date.now();
  const generation = (site.manifestBuildGeneration ?? 0) + 1;
  await ctx.db.patch(siteId, { manifestBuildQueuedAt: queuedAt, manifestBuildGeneration: generation });
  // Deltas run in the default runtime; they hand off to the Node full builder
  // themselves when the snapshot cannot be patched. The v2 delta builder takes
  // at most MANIFEST_DELTA_LIMIT keys per kind; a larger (v3-sized) delta
  // falls back to its full build there.
  await ctx.scheduler.runAfter(delayMs, delta ? internal.manifestDeltaBuilder.build : internal.manifestBuilder.build, { siteSlug: site.slug, queuedAt, generation, attempt, ...(clientTraceId ? { clientTraceId } : {}), ...(delta ? { delta } : {}) });
}

// Called in the same transaction as every manifest-affecting write. This also
// invalidates a previously installed snapshot immediately, before rebuilding.
export async function invalidateManifest(ctx: MutationCtx, siteId: Id<"sites"> | null, delayMs = 1000, delta?: ManifestDelta, clientTraceId?: string) {
  if (!siteId) return;
  const site = await ctx.db.get(siteId);
  if (!site) return;
  await ctx.db.patch(siteId, { manifestRevision: (site.manifestRevision ?? 0) + 1 });
  await queueManifestBuild(ctx, siteId, delayMs, delta, clientTraceId);
}
