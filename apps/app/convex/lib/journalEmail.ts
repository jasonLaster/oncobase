import GithubSlugger from "github-slugger";

// Renders one day of the journal as a short email: each entry becomes its
// headline, the first two sentences and its related links, with a link to the
// full entry on the site.

const SITE = "https://diana-tnbc.com";
const SUMMARY_SENTENCES = 2;
const SUMMARY_CHARS = 320;

export type JournalEntry = {
  title: string;
  anchor?: string;
  summary: string;
  truncated: boolean;
  links: { label: string; href: string }[];
};

export type JournalEmail = { subject: string; preheader: string; html: string; text: string };

const escapeHtml = (value: string) => value
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function siteUrl(target: string) {
  if (/^https?:\/\//i.test(target)) return target;
  const [path, hash] = target.replace(/^\/+/, "").split("#");
  return SITE + "/" + encodeURI(path) + (hash ? "#" + new GithubSlugger().slug(hash) : "");
}

/** Wikilinks and markdown links in a line, in order. */
function links(line: string) {
  const found: { label: string; href: string }[] = [];
  const pattern = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|\[([^\]]+)\]\(([^)\s]+)\)/g;
  for (const match of line.matchAll(pattern)) {
    const [, target, name, label, href] = match;
    found.push(target
      ? { label: (name ?? target.split("/").pop() ?? target).trim(), href: siteUrl(target.trim()) }
      : { label: label.trim(), href: siteUrl(href) });
  }
  return found;
}

/** Markdown to reading text: link labels, no emphasis or code marks. */
export function plain(markdown: string) {
  return markdown
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, name?: string) => name ?? target)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const ABBREVIATION = /(?:\b(?:Dr|Drs|Mr|Mrs|Ms|Prof|St|vs|al|approx|Fig|No|Inc|Jr|Sr)|\b[A-Z]|\be\.g|\bi\.e)\.$/;

export function sentences(text: string) {
  const parts: string[] = [];
  let start = 0;
  for (const match of text.matchAll(/[.!?]["”’)]?\s+(?=["“‘(]?[A-Z0-9])/g)) {
    const end = match.index + match[0].trimEnd().length;
    if (ABBREVIATION.test(text.slice(start, end))) continue;
    parts.push(text.slice(start, end).trim());
    start = match.index + match[0].length;
  }
  const rest = text.slice(start).trim();
  if (rest) parts.push(rest);
  return parts;
}

/** Split one day's markdown into entries at its `###` headings. */
export function journalEntries(section: string, anchor: (title: string) => string | undefined = () => undefined): JournalEntry[] {
  const entries: JournalEntry[] = [];
  const chunks = section.split(/^###[ \t]+/m);
  chunks.forEach((chunk, index) => {
    const lines = chunk.split("\n");
    const title = index === 0 ? "" : plain(lines.shift() ?? "");
    const prose: string[] = [];
    const related: JournalEntry["links"] = [];
    for (const line of lines) {
      if (/^\s*(→|->)/.test(line)) related.push(...links(line));
      else if (!/^\s*(---|#{1,6}\s)/.test(line)) prose.push(line);
    }
    const paragraphs = prose.join("\n").split(/\n\s*\n/).map(plain).filter(Boolean);
    if (!title && !paragraphs.length) return;
    const all = paragraphs.flatMap(sentences);
    let taken = Math.min(all.length, 1);
    while (taken < Math.min(all.length, SUMMARY_SENTENCES)
      && all.slice(0, taken + 1).join(" ").length <= SUMMARY_CHARS) taken++;
    const summary = all.slice(0, taken).join(" ");
    entries.push({
      title, anchor: title ? anchor(title) : undefined, summary,
      truncated: all.length > taken, links: related,
    });
  });
  return entries;
}

/** Every heading's reader id in document order, as rehype-slug assigns them. */
export function headingAnchors(content: string) {
  const slugger = new GithubSlugger();
  return [...content.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t#]*$/gm)].map(match => ({
    level: match[1].length, text: plain(match[2]), id: slugger.slug(plain(match[2])), offset: match.index,
  }));
}

// Light by default; dark tokens apply where the client honours prefers-color-scheme.
const C = {
  page: "#f6f5f9", card: "#ffffff", line: "#e7e5ee", ink: "#15162a", body: "#3d4054",
  muted: "#6b6f85", accent: "#4f46e5", accentInk: "#ffffff",
};
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

function entryHtml(entry: JournalEntry, journalUrl: string) {
  const href = journalUrl + (entry.anchor ? "#" + entry.anchor : "");
  const title = entry.title
    ? `<h2 class="ink" style="margin:0 0 10px;font-family:${FONT};font-size:20px;line-height:27px;font-weight:600;letter-spacing:-0.3px;color:${C.ink};"><a href="${escapeHtml(href)}" class="ink" style="color:${C.ink};text-decoration:none;">${escapeHtml(entry.title)}</a></h2>`
    : "";
  const more = entry.truncated
    ? `<p style="margin:14px 0 0;font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;"><a href="${escapeHtml(href)}" class="accent" style="color:${C.accent};text-decoration:none;">Continue reading&nbsp;&rarr;</a></p>`
    : "";
  const related = entry.links.length
    ? `<p class="muted rule" style="margin:16px 0 0;padding-top:14px;border-top:1px solid ${C.line};font-family:${FONT};font-size:13px;line-height:20px;color:${C.muted};">${entry.links
      .map(l => `<a href="${escapeHtml(l.href)}" class="body" style="color:${C.body};text-decoration:underline;text-decoration-color:${C.line};text-underline-offset:3px;">${escapeHtml(l.label)}</a>`)
      .join(` <span class="muted" style="color:${C.muted};">&nbsp;&middot;&nbsp;</span> `)}</p>`
    : "";
  return `<tr><td style="padding:0 0 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="card" style="background:${C.card};border:1px solid ${C.line};border-radius:14px;">
<tr><td class="pad" style="padding:24px 26px;">
${title}<p class="body" style="margin:0;font-family:${FONT};font-size:16px;line-height:25px;color:${C.body};">${escapeHtml(entry.summary)}</p>${more}${related}
</td></tr></table>
</td></tr>`;
}

export function journalEmail(entries: JournalEntry[], dayLabel: string, journalPath: string): JournalEmail {
  const journalUrl = SITE + "/" + journalPath;
  const titled = entries.filter(e => e.title);
  const subject = titled.length
    ? titled[0].title + (titled.length > 1 ? ` · +${titled.length - 1} more` : "")
    : "Journal · " + dayLabel;
  const preheader = titled.length > 1 ? titled.slice(1).map(e => e.title).join(" · ") : entries[0]?.summary ?? "";
  const count = entries.length === 1 ? "1 entry" : entries.length + " entries";

  const html = `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(subject)}</title>
<style>
body{margin:0;padding:0;-webkit-text-size-adjust:100%;}
a{text-decoration:none;}
@media (max-width:480px){.pad{padding:20px 20px !important;}.outer{padding:20px 12px 32px !important;}.hero{font-size:24px !important;line-height:30px !important;}}
@media (prefers-color-scheme:dark){
body,.page{background:#0c0d14 !important;}
.card{background:#181a28 !important;border-color:#2a2d42 !important;}
.rule{border-color:#2a2d42 !important;}
.ink{color:#f1f5f9 !important;}
.body{color:#cbd5e1 !important;}
.muted{color:#94a3b8 !important;}
.accent{color:#a5b4fc !important;}
.button{background:#6366f1 !important;}
}
</style></head>
<body class="page" style="margin:0;padding:0;background:${C.page};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${escapeHtml(preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="page" style="background:${C.page};">
<tr><td align="center" class="outer" style="padding:32px 16px 40px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">
<tr><td style="padding:0 4px 22px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;"><a href="${SITE}" class="ink" style="color:${C.ink};text-decoration:none;"><span class="button" style="display:inline-block;width:22px;height:22px;line-height:22px;border-radius:6px;background:${C.accent};color:${C.accentInk};text-align:center;font-size:13px;margin-right:8px;">D</span>Diana</a></td>
<td align="right" class="muted" style="font-family:${FONT};font-size:13px;line-height:20px;color:${C.muted};">${escapeHtml(count)}</td>
</tr></table>
</td></tr>
<tr><td style="padding:0 4px 22px;">
<p class="accent" style="margin:0 0 6px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${C.accent};">Journal</p>
<h1 class="ink hero" style="margin:0;font-family:${FONT};font-size:28px;line-height:34px;font-weight:600;letter-spacing:-0.6px;color:${C.ink};">${escapeHtml(dayLabel)}</h1>
</td></tr>
${entries.map(e => entryHtml(e, journalUrl)).join("\n")}
<tr><td align="center" style="padding:12px 0 8px;">
<a href="${journalUrl}" class="button" style="display:inline-block;padding:12px 26px;border-radius:999px;background:${C.accent};color:${C.accentInk};font-family:${FONT};font-size:15px;line-height:20px;font-weight:600;text-decoration:none;">Read the journal</a>
</td></tr>
<tr><td align="center" class="muted" style="padding:18px 4px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.muted};">
You get this the morning after each journal entry. <a href="${SITE}" class="muted" style="color:${C.muted};text-decoration:underline;white-space:nowrap;">diana-tnbc.com</a>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    dayLabel,
    ...entries.map(e => [
      e.title && e.title.toUpperCase(),
      e.summary,
      e.truncated ? "Continue reading: " + journalUrl + (e.anchor ? "#" + e.anchor : "") : "",
      ...e.links.map(l => "→ " + l.label + ": " + l.href),
    ].filter(Boolean).join("\n")),
    "Read the journal " + journalUrl,
  ].join("\n\n");

  return { subject, preheader, html, text };
}
