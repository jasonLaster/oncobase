import { v } from "convex/values";
import { internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { createDocumentAccessCheck } from "./access";
import { requireSite } from "./lib/site";

const slug = "about/Journal";

const pacificDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric",
});

const journalHeading = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "long", month: "long", day: "numeric",
});

// Work from the local calendar date, even on 23- and 25-hour days.
export function yesterday(now: Date) {
  const parts = pacificDate.formatToParts(now);
  const part = (name: string) => Number(parts.find(p => p.type === name)?.value);
  return new Date(Date.UTC(part("year"), part("month") - 1, part("day") - 1)).toISOString().slice(0, 10);
}

export function journalText(content: string, day: string) {
  const date = new Date(day + "T00:00:00Z");
  const label = journalHeading.format(date);
  const entries: string[] = [];
  for (const section of content.replace(/\r\n/g, "\n").split(/^##[ \t]+/m).slice(1)) {
    const [heading, ...lines] = section.split("\n");
    const title = heading.trim().replace(/(\d)(st|nd|rd|th)\b/i, "$1");
    if (![day, label, label + ", " + day.slice(0, 4)].includes(title)) continue;
    const text = lines.join("\n").replace(/^---\s*$/gm, "")
      .replace(/^#{3,6}\s+/gm, "")
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, name) => name ?? target)
      .trim();
    if (text) entries.push(text);
  }
  return entries.join("\n\n");
}

export const read = internalQuery({
  args: { day: v.string(), email: v.string() },
  handler: async (ctx, { day, email }) => {
    const site = await requireSite(ctx, "diana");
    const { siteId } = site;
    if (!siteId) throw new Error("Missing Diana site");
    // eslint-disable-next-line no-restricted-syntax -- Exact site and email index lookup.
    const user = await ctx.db.query("users")
      .withIndex("by_site_email", q => q.eq("siteId", siteId).eq("email", email)).unique();
    if (!user?.emailVerifiedAt) throw new Error("Digest needs a verified Diana account");
    // eslint-disable-next-line no-restricted-syntax -- Exact site and journal slug index lookup.
    const doc = await ctx.db.query("documents")
      .withIndex("by_site_slug", q => q.eq("siteId", siteId).eq("slug", slug)).unique();
    if (!doc || doc.deletedAt !== undefined || !(await createDocumentAccessCheck(ctx, site, user._id))(slug, doc)) {
      throw new Error("Journal unavailable to digest recipient");
    }
    // Use only the published, redacted reader copy.
    const text = journalText(doc.content, day);
    if (/<\/?redact\b/i.test(text)) throw new Error("Unresolved journal redactions");
    return text;
  },
});

export const send = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    if (process.env.JOURNAL_DIGEST_ENABLED !== "true") return "disabled";
    const key = process.env.RESEND_API_KEY;
    const to = process.env.JOURNAL_DIGEST_TO?.trim().toLowerCase();
    const from = process.env.JOURNAL_DIGEST_FROM;
    if (!key || !to || !/^[^@,;<>\s]+@[^@,;<>\s]+$/.test(to) || !from) {
      throw new Error("Incomplete journal digest settings");
    }
    const day = yesterday(new Date());
    const text = await ctx.runQuery(internal.journalDigest.read, { day, email: to });
    if (!text) return "no entry";
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        "Idempotency-Key": "diana-journal/" + day,
      },
      body: JSON.stringify({
        from, to: [to], subject: "Journal · " + day,
        text: text + "\n\nRead the journal https://diana-tnbc.com/" + slug,
      }),
    });
    if (!response.ok) throw new Error("Resend rejected journal digest (" + response.status + ")");
    return "accepted";
  },
});
