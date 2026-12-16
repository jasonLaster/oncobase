import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";

/** Manifest build events, kept for the weekly publish review. Vercel runtime
 * logs keep the relayed copy for about a day; this keeps a week. Rows hold
 * timings and counts only: no slugs beyond the site, no URLs or bodies. */
export const RETENTION_MS = 7 * 86400_000;
const PURGE_BATCH_SIZE = 200;
const MAX_CHAINED_BATCHES = 50;

export const manifestBuildEventValidator = v.object({
  version: v.literal(1), startedAt: v.number(), queuedAt: v.optional(v.number()), revision: v.number(), clientTraceId: v.optional(v.string()),
  durationMs: v.number(), incremental: v.boolean(), attempt: v.optional(v.number()), changedDocuments: v.optional(v.number()), changedAssets: v.optional(v.number()),
  strategyReason: v.optional(v.string()), outcome: v.string(), failureStage: v.string(), phases: v.record(v.string(), v.number()),
  // W1 format v3 builds and shadow comparisons (counts and enums only).
  format: v.optional(v.number()), strategy: v.optional(v.string()), counts: v.optional(v.record(v.string(), v.number())),
  shadowMatch: v.optional(v.boolean()), shadowSection: v.optional(v.string()),
});

export const record = internalMutation({
  args: { siteSlug: v.string(), event: manifestBuildEventValidator },
  handler: async (ctx, { siteSlug, event: { version: _version, ...event } }) => {
    await ctx.db.insert("manifestBuildEvents", { siteSlug, ...event });
    return null;
  },
});

/** `npx convex run manifestBuildEvents:list '{"sinceMs": 604800000}'` */
export const list = internalQuery({
  args: { sinceMs: v.optional(v.number()), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { sinceMs = RETENTION_MS, siteSlug }) => {
    // eslint-disable-next-line no-restricted-syntax -- Operator review across sites; filtered by site below when given.
    const rows = await ctx.db.query("manifestBuildEvents").withIndex("by_started", q => q.gte("startedAt", Date.now() - sinceMs)).take(5000);
    return rows.filter(row => !siteSlug || row.siteSlug === siteSlug).map(({ _id, _creationTime, ...row }) => row);
  },
});

export const purgeExpired = internalMutation({
  args: { batches: v.optional(v.number()) },
  handler: async (ctx, { batches = 0 }): Promise<{ deleted: number }> => {
    // eslint-disable-next-line no-restricted-syntax -- Cross-tenant maintenance by design: age, not tenant, selects rows.
    const expired = await ctx.db.query("manifestBuildEvents").withIndex("by_started", q => q.lt("startedAt", Date.now() - RETENTION_MS)).take(PURGE_BATCH_SIZE);
    await Promise.all(expired.map(row => ctx.db.delete(row._id)));
    if (expired.length === PURGE_BATCH_SIZE && batches + 1 < MAX_CHAINED_BATCHES) {
      await ctx.scheduler.runAfter(0, internal.manifestBuildEvents.purgeExpired, { batches: batches + 1 });
    }
    return { deleted: expired.length };
  },
});
