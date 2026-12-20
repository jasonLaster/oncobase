/**
 * Migrations for the chat performance plan + multi-tenant backfill.
 *
 * Every function here is internal: operators run them with `bunx convex run`
 * (or the wrapper scripts, which shell out to it). None is reachable through
 * the public API.
 *
 * 0007_native_parts: convert `messages.parts` and `conversations.streamingParts`
 * from JSON-encoded strings to native arrays. Forward-compatible: the schema
 * accepts either form, so this can run online without downtime.
 *
 *   bunx convex run migrations:nativePartsDryRun
 *   bun scripts/migrate-native-parts.ts --apply   # loops the *Batch mutations
 *
 * 0008_backfill_site_id: stamp `siteId` onto every legacy row that pre-dates
 * the multi-tenant migration. Rows without `siteId` are currently treated
 * as Diana via `rowBelongsToSite`. That fallback is safe only as long as
 * Diana is the sole publisher: as soon as a second site publishes a row
 * with a colliding key (e.g. a slug, email, roomId, or path that already
 * exists for Diana), the legacy `by_*` index lookup can return the wrong
 * site's row. Backfill closes that hole. Run BEFORE onboarding any second
 * site.
 *
 *   bunx convex run migrations:backfillSiteIdDryRun
 *   bun scripts/admin/backfill-site-ids.ts        # loops backfillSiteIdsBatch
 */

import {
  internalAction,
  internalMutation,
  internalQuery,
  type MutationCtx,
  type QueryCtx,
} from "./_generated/server";
import { v } from "convex/values";
import { invalidateManifest } from "./lib/manifestRevision";
import { bumpAccessRevision } from "./lib/accessRevision";
import { DEFAULT_SITE_SLUG, requireSite } from "./lib/site";
import { hasLiveRedactions } from "./lib/documentVersions";
import { syncDocumentMeta } from "./lib/documentMeta";
import { internal } from "./_generated/api";
import { applyPiiRedactions, normalizeMarkdownWhitespace, sitePiiPatterns } from "@oncobase/wiki-content/pii";
import type { Doc, Id } from "./_generated/dataModel";

const BATCH_SIZE = 200;

const BACKFILL_TABLES = [
  "documents",
  "meta",
  "pdfAssets",
  "fileAssets",
  "conversations",
  "messages",
  "users",
  "guestNames",
  "commentRooms",
  "userSessions",
] as const;

type BackfillTable = (typeof BACKFILL_TABLES)[number];

interface DryRunResult {
  totalMessages: number;
  messagesNeedingMigration: number;
  malformedMessages: number;
  totalConversations: number;
  conversationsNeedingMigration: number;
  malformedConversations: number;
}

function tryParseParts(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  if (value.length === 0) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export const nativePartsDryRun = internalQuery({
  args: {},
  handler: async (ctx): Promise<DryRunResult> => {
    let totalMessages = 0;
    let messagesNeedingMigration = 0;
    let malformedMessages = 0;
    for await (const m of ctx.db.query("messages")) {
      totalMessages++;
      if (m.parts === undefined) continue;
      if (Array.isArray(m.parts)) continue;
      if (typeof m.parts === "string") {
        const parsed = tryParseParts(m.parts);
        if (parsed === null) {
          malformedMessages++;
        } else {
          messagesNeedingMigration++;
        }
      }
    }

    let totalConversations = 0;
    let conversationsNeedingMigration = 0;
    let malformedConversations = 0;
    for await (const c of ctx.db.query("conversations")) {
      totalConversations++;
      if (c.streamingParts === undefined) continue;
      if (Array.isArray(c.streamingParts)) continue;
      if (typeof c.streamingParts === "string") {
        const parsed = tryParseParts(c.streamingParts);
        if (parsed === null) {
          malformedConversations++;
        } else {
          conversationsNeedingMigration++;
        }
      }
    }

    return {
      totalMessages,
      messagesNeedingMigration,
      malformedMessages,
      totalConversations,
      conversationsNeedingMigration,
      malformedConversations,
    };
  },
});

interface BatchResult {
  scanned: number;
  migrated: number;
  malformed: number;
  hasMore: boolean;
  cursor: string | null;
}

export const nativePartsMessagesBatch = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }): Promise<BatchResult> => {
    const page = await ctx.db
      .query("messages")
      .paginate({ cursor: cursor ?? null, numItems: BATCH_SIZE });
    let migrated = 0;
    let malformed = 0;
    for (const m of page.page) {
      if (m.parts === undefined) continue;
      if (Array.isArray(m.parts)) continue;
      if (typeof m.parts !== "string") continue;
      const parsed = tryParseParts(m.parts);
      if (parsed === null) {
        malformed++;
        continue;
      }
      await ctx.db.patch(m._id, { parts: parsed });
      migrated++;
    }
    return {
      scanned: page.page.length,
      migrated,
      malformed,
      hasMore: !page.isDone,
      cursor: page.continueCursor,
    };
  },
});

export const nativePartsConversationsBatch = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }): Promise<BatchResult> => {
    const page = await ctx.db
      .query("conversations")
      .paginate({ cursor: cursor ?? null, numItems: BATCH_SIZE });
    let migrated = 0;
    let malformed = 0;
    for (const c of page.page) {
      if (c.streamingParts === undefined) continue;
      if (Array.isArray(c.streamingParts)) continue;
      if (typeof c.streamingParts !== "string") continue;
      const parsed = tryParseParts(c.streamingParts);
      if (parsed === null) {
        malformed++;
        continue;
      }
      await ctx.db.patch(c._id, { streamingParts: parsed });
      migrated++;
    }
    return {
      scanned: page.page.length,
      migrated,
      malformed,
      hasMore: !page.isDone,
      cursor: page.continueCursor,
    };
  },
});

// ── 0008_backfill_site_id ────────────────────────────────────────

export interface BackfillDryRunResult {
  table: BackfillTable;
  total: number;
  needsBackfill: number;
}

async function resolveDefaultSiteId(ctx: QueryCtx | MutationCtx) {
  const site = await ctx.db
    .query("sites")
    .withIndex("by_slug", (q) => q.eq("slug", DEFAULT_SITE_SLUG))
    .first();
  if (!site) {
    throw new Error(
      `Default site '${DEFAULT_SITE_SLUG}' not found. Run sites:ensureDiana first.`,
    );
  }
  return site._id;
}

async function countTable(
  ctx: QueryCtx,
  table: BackfillTable,
): Promise<{ total: number; needsBackfill: number }> {
  let total = 0;
  let needsBackfill = 0;
  for await (const row of ctx.db.query(table)) {
    total++;
    if ((row as { siteId?: unknown }).siteId === undefined) needsBackfill++;
  }
  return { total, needsBackfill };
}

export const backfillSiteIdDryRun = internalQuery({
  args: {},
  handler: async (ctx): Promise<BackfillDryRunResult[]> => {
    const results: BackfillDryRunResult[] = [];
    for (const table of BACKFILL_TABLES) {
      const { total, needsBackfill } = await countTable(ctx, table);
      results.push({ table, total, needsBackfill });
    }
    return results;
  },
});

export interface BackfillBatchResult {
  table: BackfillTable;
  scanned: number;
  patched: number;
  hasMore: boolean;
  cursor: string | null;
}

/**
 * Patch one batch of rows in a single table. The caller loops until
 * `hasMore` is false. Each table has its own cursor space; the wrapper
 * script `scripts/admin/backfill-site-ids.ts` drives all tables to
 * completion.
 */
export const backfillSiteIdsBatch = internalMutation({
  args: {
    table: v.union(
      v.literal("documents"),
      v.literal("meta"),
      v.literal("pdfAssets"),
      v.literal("fileAssets"),
      v.literal("conversations"),
      v.literal("messages"),
      v.literal("users"),
      v.literal("guestNames"),
      v.literal("commentRooms"),
      v.literal("userSessions"),
    ),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, { table, cursor }): Promise<BackfillBatchResult> => {
    const siteId = await resolveDefaultSiteId(ctx);
    const page = await ctx.db
      .query(table)
      .paginate({ cursor: cursor ?? null, numItems: BATCH_SIZE });
    let patched = 0;
    for (const row of page.page) {
      if ((row as { siteId?: unknown }).siteId !== undefined) continue;
      await ctx.db.patch(row._id, { siteId });
      // Keep the documentMeta projection in step with the newly scoped row.
      if (table === "documents") await syncDocumentMeta(ctx, (row as Doc<"documents">)._id, { ...(row as Doc<"documents">), siteId });
      patched++;
    }
    if (patched && (table === "documents" || table === "pdfAssets" || table === "fileAssets")) await invalidateManifest(ctx, siteId);
    // A user row that gains its siteId starts matching email-pattern roles.
    if (patched && table === "users") await bumpAccessRevision(ctx, siteId);
    return {
      table,
      scanned: page.page.length,
      patched,
      hasMore: !page.isDone,
      cursor: page.continueCursor,
    };
  },
});

// History remediation is deliberately separate from live document publishing.
// Never print a slug, text fragment or pattern. Keep the original bodies and
// hashes for custody and deduplication. Existing version visibility checks
// suppress sensitive snapshots of public documents, even by direct ID.
type Finding = { id: Id<"documentVersions">; reasons: string[] };
type Scan = { scanned: number; findings: Finding[]; cursor: string | null };
const HISTORY_BATCH = 4; // metadata + live doc + body per row, each <= 1 MiB
const HISTORY_SCAN_BATCH = 2; // keep huge monthly-log versions well under Convex's 1s query limit

async function classifyHistory(ctx: QueryCtx, rows: Doc<"documentVersions">[]): Promise<Finding[]> {
  const { site, siteId } = await requireSite(ctx, DEFAULT_SITE_SLUG);
  if (!site || !siteId) throw new Error("Diana site missing");
  const patterns = sitePiiPatterns(DEFAULT_SITE_SLUG, site.config.piiPatterns);
  // Keep index order stable for the review digest regardless of read order.
  const findings = await Promise.all(rows.map(async (row): Promise<Finding | null> => {
    if (row.siteId !== siteId || row.sensitive) return null;
    const live = await ctx.db.get(row.documentId);
    if (!live || live.siteId !== siteId || live.deletedAt || live.sensitive) return null;
    const reasons: string[] = [];
    // A later explicit span may hide arbitrary private prose. Conservatively
    // quarantine the page's history even when the old wording has changed.
    if (hasLiveRedactions(live)) {
      reasons.push("live-redactions");
      return { id: row._id, reasons };
    }
    const body = await ctx.db.get(row.bodyId);
    if (!body || body.siteId !== siteId) reasons.push("invalid-body");
    const fields = { title: row.title, tags: row.tags.join("\n"), commitMessage: row.commitMessage,
      content: body?.siteId === siteId ? body.content : undefined };
    for (const [field, value] of Object.entries(fields)) {
      if (!value) continue;
      if (/<redact\b|:::redact|[\w.+-]@[\w.-]{1,253}\.[a-z]{2,}/i.test(value) ||
          applyPiiRedactions(value, { patterns }) !== normalizeMarkdownWhitespace(value)) reasons.push(field);
    }
    return reasons.length ? { id: row._id, reasons } : null;
  }));
  return findings.filter(finding => finding !== null);
}

export const historyPrivacyPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }): Promise<Scan> => {
    const siteId = await resolveDefaultSiteId(ctx);
    const page = await ctx.db.query("documentVersions")
      .withIndex("by_site_document_time", q => q.eq("siteId", siteId))
      .paginate({ cursor, numItems: HISTORY_SCAN_BATCH });
    return { scanned: page.page.length, findings: await classifyHistory(ctx, page.page),
      cursor: page.isDone ? null : page.continueCursor };
  },
});

// Amortize CLI startup without expanding the per-transaction read budget.
export const historyPrivacyScan = internalAction({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }): Promise<Scan> => {
    const result: Scan = { scanned: 0, findings: [], cursor };
    for (let i = 0; i < 25; i++) {
      // Each query needs the opaque continuation cursor from the preceding page.
      const page: Scan = await ctx.runQuery(internal.migrations.historyPrivacyPage, { cursor: result.cursor });
      result.scanned += page.scanned;
      result.findings.push(...page.findings);
      result.cursor = page.cursor;
      if (result.cursor === null) break;
    }
    return result;
  },
});

export const restrictHistory = internalMutation({
  args: { ids: v.array(v.id("documentVersions")) },
  handler: async (ctx, { ids }) => {
    if (ids.length > HISTORY_BATCH) throw new Error("History batch too large");
    const rows = await Promise.all([...new Set(ids)].map(id => ctx.db.get(id)));
    const findings = await classifyHistory(ctx, rows.filter(row => row !== null));
    await Promise.all(findings.map(({ id }) => ctx.db.patch(id, { sensitive: true })));
    return findings.length;
  },
});
