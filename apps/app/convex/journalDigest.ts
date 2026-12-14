import { v } from "convex/values";
import { internalAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { createDocumentAccessCheck } from "./access";
import { requireSite } from "./lib/site";
import { headingAnchors, journalEmail, journalEntries, type JournalEntry } from "./lib/journalEmail";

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

export const dayLabel = (day: string) => journalHeading.format(new Date(day + "T00:00:00Z"));

const matchesDay = (heading: string, day: string) => {
  const label = dayLabel(day);
  const title = heading.trim().replace(/(\d)(st|nd|rd|th)\b/i, "$1");
  return [day, label, label + ", " + day.slice(0, 4)].includes(title);
};

/** The day's `##` sections: their markdown and their `###` reader anchors. */
function sections(content: string, day: string) {
  content = content.replace(/\r\n/g, "\n");
  const headings = headingAnchors(content);
  const days = headings.filter(h => h.level === 2);
  return days.flatMap((heading, index) => {
    if (!matchesDay(heading.text, day)) return [];
    const end = days[index + 1]?.offset ?? content.length;
    const body = content.slice(heading.offset, end).split("\n").slice(1).join("\n")
      .replace(/^---\s*$/gm, "").trim();
    const anchors = headings.filter(h => h.level === 3 && h.offset > heading.offset && h.offset < end);
    return body ? [{ body, anchors }] : [];
  });
}

export const daySections = (content: string, day: string) => sections(content, day).map(s => s.body);

export function journalText(content: string, day: string) {
  return daySections(content, day).map(body => body
    .replace(/^#{3,6}\s+/gm, "")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, name) => name ?? target))
    .join("\n\n");
}

export function dayEntries(content: string, day: string): JournalEntry[] {
  return sections(content, day).flatMap(({ body, anchors }) => {
    const queue = [...anchors];
    return journalEntries(body, title => {
      const i = queue.findIndex(a => a.text === title);
      return i < 0 ? undefined : queue.splice(i, 1)[0].id;
    });
  });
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
    if (/<\/?redact\b/i.test(daySections(doc.content, day).join("\n"))) {
      throw new Error("Unresolved journal redactions");
    }
    return dayEntries(doc.content, day);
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
    const entries: JournalEntry[] = await ctx.runQuery(internal.journalDigest.read, { day, email: to });
    if (!entries.length) return "no entry";
    const email = journalEmail(entries, dayLabel(day), slug);
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
        "Idempotency-Key": "diana-journal/" + day,
      },
      body: JSON.stringify({
        from, to: [to], subject: email.subject, html: email.html, text: email.text,
      }),
    });
    if (!response.ok) throw new Error("Resend rejected journal digest (" + response.status + ")");
    return "accepted";
  },
});
