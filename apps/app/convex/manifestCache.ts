import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { serviceOrSecretMutation, serviceOrSecretQuery } from "./lib/serviceFunctions";
import { requireSite } from "./lib/site";
import { hasActiveScopedWriter, MANIFEST_SNAPSHOT_VERSION, manifestDeltaValidator, queueSnapshotBuild } from "./lib/manifestRevision";
import { currentRootPointer, manifestFormat, queueManifestRootBuild } from "./lib/manifestRoot";
import { manifestFence } from "./lib/accessRevision";
import { query } from "./lib/serviceFunctions";

// Generations survive lease release, so a delayed failure cannot erase a successor.
// Legacy jobs only own legacy leases; manual builds can install when no job owns it.
function ownsBuild(site: { manifestBuildGeneration?: number; manifestBuildQueuedAt?: number }, generation?: number) {
  return generation === undefined ? site.manifestBuildGeneration === undefined || site.manifestBuildQueuedAt === undefined : generation === site.manifestBuildGeneration && site.manifestBuildQueuedAt !== undefined;
}

// `serverSecret` is the legacy credential, accepted for one deploy alongside
// the service JWT (see serviceOrSecretQuery).
const serviceArgs = { siteSlug: v.string(), serverSecret: v.optional(v.string()) };

// Admin-only inventory for warming and verifying snapshots. Never return site
// configuration, credentials or document contents in operational output.
export const status = internalQuery({
  args: { siteSlug: v.optional(v.string()) },
  handler: async (ctx, { siteSlug }) => {
    const sites = siteSlug
      ? [(await requireSite(ctx, siteSlug)).site].filter(site => site !== null)
      // eslint-disable-next-line no-restricted-syntax -- Internal admin inventory intentionally enumerates active sites.
      : (await ctx.db.query("sites").collect()).filter(site => site.status === "active");
    return Promise.all(sites.map(async site => {
      const revision = site.manifestRevision ?? 0;
      const snapshot = site.manifestSnapshot;
      const matches = snapshot?.revision === revision && snapshot.formatVersion === MANIFEST_SNAPSHOT_VERSION;
      return {
        siteSlug: site.slug,
        revision,
        hash: matches ? snapshot.hash : null,
        // Storage URLs stay in the authorized operator process, never its logs.
        url: matches ? await ctx.storage.getUrl(snapshot.storageId) : null,
      };
    }));
  },
});

// Snapshot URLs are service-only. The reader receives the JSON through its
// authenticated application endpoint, never an anonymous storage URL.
export const current = serviceOrSecretQuery({
  args: serviceArgs,
  handler: async (ctx, { siteSlug }) => {
    const { site } = await requireSite(ctx, siteSlug);
    const snapshot = site?.manifestSnapshot;
    if (site?.publishRunId && (site.publishLockUntil ?? 0) > Date.now()) return null;
    if (!snapshot || snapshot.revision !== (site?.manifestRevision ?? 0) || snapshot.formatVersion !== MANIFEST_SNAPSHOT_VERSION) return null;
    const url = await ctx.storage.getUrl(snapshot.storageId);
    return url ? { hash: snapshot.hash, revision: snapshot.revision, url } : null;
  },
});

// The cheap "has anything changed" read behind `/api/wiki/manifest?known=`.
// One site row, no storage URL, no configuration or credentials.
export const knownState = query({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }) => {
    const { site } = await requireSite(ctx, siteSlug);
    return site ? manifestFence(site) : null;
  },
});

export const requestBuild = serviceOrSecretMutation({
  args: serviceArgs,
  handler: async (ctx, { siteSlug }): Promise<null> => {
    const { site, siteId } = await requireSite(ctx, siteSlug);
    // Readers request builds while `current` is null, which includes the whole
    // scoped publish window. A build started now would only be discarded as
    // `active-writer`, so defer: the writer's finish/fail/expiry queues one.
    // A reader that saw `current` null just before a build installed must not
    // queue a full rebuild of the revision that is now current.
    if (!site || !siteId || hasActiveScopedWriter(site)) return null;
    // Queue only the builds the site's format needs and lacks (W1).
    const format = manifestFormat(site);
    const snapshot = site.manifestSnapshot;
    const snapshotCurrent = snapshot && snapshot.revision === (site.manifestRevision ?? 0) && snapshot.formatVersion === MANIFEST_SNAPSHOT_VERSION;
    if (format !== 3 && !snapshotCurrent) await queueSnapshotBuild(ctx, siteId);
    if (format !== 2 && !currentRootPointer(site)) await queueManifestRootBuild(ctx, siteId);
    return null;
  },
});

export const revision = internalQuery({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }): Promise<number | null> => {
    const { site } = await requireSite(ctx, siteSlug);
    return site ? site.manifestRevision ?? 0 : null;
  },
});

// A delta may reuse only the immediately preceding, complete public snapshot.
export const deltaBase = internalQuery({
  args: { siteSlug: v.string(), baseRevision: v.number() },
  handler: async (ctx, { siteSlug, baseRevision }) => {
    const { site } = await requireSite(ctx, siteSlug);
    const snapshot = site?.manifestSnapshot;
    if (!snapshot || site?.manifestRevision !== baseRevision + 1 || snapshot.revision !== baseRevision || snapshot.formatVersion !== MANIFEST_SNAPSHOT_VERSION) return null;
    return { storageId: snapshot.storageId, hash: snapshot.hash };
  },
});

// The scope a readiness receipt still waits for: the last scoped run's keys,
// once this revision covers its finish and before any build has answered it.
export const receiptScope = internalQuery({
  args: { siteSlug: v.string(), revision: v.number() },
  handler: async (ctx, { siteSlug, revision }) => {
    const { siteId } = await requireSite(ctx, siteSlug);
    if (!siteId) return null;
    // eslint-disable-next-line no-restricted-syntax -- requireSite resolved the tenant; the receipt index is keyed by its id.
    const row = await ctx.db.query("manifestReceipts").withIndex("by_site", q => q.eq("siteId", siteId)).first();
    if (!row || row.receipt || row.minimumRevision > revision) return null;
    return { runId: row.runId, documents: row.documents, assets: row.assets };
  },
});

const receiptEntries = v.array(v.union(v.string(), v.null()));
export const install = internalMutation({
  args: { siteSlug: v.string(), revision: v.number(), hash: v.string(), storageId: v.id("_storage"), formatVersion: v.number(), generation: v.optional(v.number()),
    receipt: v.optional(v.object({ runId: v.string(), documents: receiptEntries, assets: receiptEntries })) },
  handler: async (ctx, args): Promise<"installed" | "missing-site" | "active-writer" | "stale-revision"> => {
    const { site, siteId } = await requireSite(ctx, args.siteSlug);
    if (!site || !siteId) { await ctx.storage.delete(args.storageId); return "missing-site"; }
    if (!ownsBuild(site, args.generation)) {
      await ctx.storage.delete(args.storageId);
      return "stale-revision";
    }
    // Never install a projection assembled across an active writer's mutations.
    // Finish/abort/expiry will invalidate and schedule after ownership ends.
    if (hasActiveScopedWriter(site)) {
      await ctx.storage.delete(args.storageId);
      await ctx.db.patch(siteId, { manifestBuildQueuedAt: undefined });
      return "active-writer";
    }
    if ((site.manifestRevision ?? 0) !== args.revision || args.formatVersion !== MANIFEST_SNAPSHOT_VERSION) {
      await ctx.storage.delete(args.storageId);
      await ctx.db.patch(siteId, { manifestBuildQueuedAt: undefined });
      await queueSnapshotBuild(ctx, siteId);
      return "stale-revision";
    }
    await ctx.db.patch(siteId, {
      manifestSnapshot: { revision: args.revision, hash: args.hash, storageId: args.storageId, formatVersion: MANIFEST_SNAPSHOT_VERSION },
      manifestBuildQueuedAt: undefined,
    });
    if (site.manifestSnapshot) await ctx.storage.delete(site.manifestSnapshot.storageId);
    // Same transaction as the snapshot: a reader of an installed revision
    // sees its receipt or knows none is coming.
    if (args.receipt) {
      // eslint-disable-next-line no-restricted-syntax -- requireSite resolved the tenant; the receipt index is keyed by its id.
      const row = await ctx.db.query("manifestReceipts").withIndex("by_site", q => q.eq("siteId", siteId)).first();
      if (row && !row.receipt && row.runId === args.receipt.runId && row.minimumRevision <= args.revision &&
          row.documents.length === args.receipt.documents.length && row.assets.length === args.receipt.assets.length) {
        await ctx.db.patch(row._id, { receipt: { revision: args.revision, hash: args.hash, documents: args.receipt.documents, assets: args.receipt.assets } });
      }
    }
    return "installed";
  },
});

export const failed = internalMutation({
  args: { siteSlug: v.string(), generation: v.optional(v.number()), attempt: v.optional(v.number()), clientTraceId: v.optional(v.string()), delta: v.optional(manifestDeltaValidator) },
  handler: async (ctx, { siteSlug, generation, attempt = 0, clientTraceId, delta }): Promise<null> => {
    const { site, siteId } = await requireSite(ctx, siteSlug);
    if (!site || !siteId || !ownsBuild(site, generation)) return null;
    await ctx.db.patch(siteId, { manifestBuildQueuedAt: undefined });
    // Two durable retries for transient read/storage failures. Bounded backoff
    // prevents an unavailable dependency from creating an unbounded job loop.
    // A live writer's finish owns scheduling after its mutations are complete.
    if (attempt < 2 && !hasActiveScopedWriter(site)) {
      await queueSnapshotBuild(ctx, siteId, attempt === 0 ? 250 : 1000, delta, clientTraceId, attempt + 1);
    }
    return null;
  },
});
