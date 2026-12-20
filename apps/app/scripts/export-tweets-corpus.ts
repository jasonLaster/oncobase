import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { DRUG_DEFS, extractFacets, TARGET_DEFS, TOPIC_DEFS } from "./parse-onco-facets";

const VAULT_DIR = resolve(
  process.env.VAULT_DIR ||
    process.argv[2] ||
    "/Users/jasonlaster/.t3/worktrees/obsidian/t3-8c4f3946-1a9685122ce9a52c/obsidian",
);
const MEDIA_INDEX = resolve(
  process.env.MEDIA_INDEX || join(homedir(), "Diana-X-Media/x-media.jsonl"),
);
const OUT_FILE = resolve(import.meta.dir, "../public/tweets/corpus.json.gz");

type AuthorConfig = {
  handle: string;
  name: string;
  slug: string;
  hub: string;
  newsletter?: { url: string; platform: string } | null;
};

type RawMediaRef = {
  role: "p" | "q" | "n";
  kind: "p" | "v" | "g" | "poster";
  stem: string;
  url: string;
};

function parseFrontmatter(md: string): { meta: Record<string, string>; body: string } {
  if (!md.startsWith("---\n")) return { meta: {}, body: md };
  const end = md.indexOf("\n---", 4);
  if (end === -1) return { meta: {}, body: md };
  const meta: Record<string, string> = {};
  for (const line of md.slice(4, end).split("\n")) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.+)$/);
    if (m) meta[m[1]!] = m[2]!.trim().replace(/^["']|["']$/g, "");
  }
  return { meta, body: md.slice(end + 4).trim() };
}

function stripMarkdown(md: string): string {
  return md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^#+\s+/gm, "")
    .replace(/[*_`>~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const configPath = join(VAULT_DIR, ".agents/skills/x-author-watch/authors.json");
const configs: AuthorConfig[] = JSON.parse(readFileSync(configPath, "utf8"));

// Map handle:postId -> public X CDN media URLs from x-media.jsonl
const mediaByPost = new Map<string, RawMediaRef[]>();
if (existsSync(MEDIA_INDEX)) {
  for (const line of readFileSync(MEDIA_INDEX, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const [relPath, info] = JSON.parse(line) as [
      string,
      { url?: string; refs?: Array<[string, string, string, string]> },
    ];
    if (!info.url || !info.url.startsWith("https://")) continue;
    const rawKind = relPath.split("/")[0]!;
    const kind: RawMediaRef["kind"] =
      rawKind === "photo" ? "p" : rawKind === "video" ? "v" : rawKind === "gif" ? "g" : "poster";
    const stem = basename(relPath).split(".")[0]!;
    for (const [handle, postId, rawRole] of info.refs ?? []) {
      const role: RawMediaRef["role"] = rawRole === "post" ? "p" : rawRole === "quote" ? "q" : "n";
      const key = `${handle}:${postId}`;
      const list = mediaByPost.get(key) ?? [];
      list.push({ role, kind, stem, url: info.url });
      mediaByPost.set(key, list);
    }
  }
}

type CompactItem = {
  id: string;
  k: "p" | "n" | "e";
  h: string;
  d: string;
  ts: number;
  t?: string;
  x: string;
  qa?: string;
  qx?: string;
  u: string;
  du?: string;
  a?: 1;
  l?: number;
  rt?: number;
  v?: number;
  m?: Array<[role: "p" | "q" | "n", kind: "p" | "v" | "g", url: string, posterUrl?: string]>;
  tp?: number[];
  dr?: number[];
  tr?: number[];
  tg?: number[];
};

const items: CompactItem[] = [];
const authors: Array<{
  handle: string;
  name: string;
  slug: string;
  dianaHubUrl: string;
  totalItems: number;
  posts: number;
  newsletters: number;
  essays: number;
  analyzed: number;
  withMedia: number;
}> = [];

for (const cfg of configs) {
  const hubDir = join(VAULT_DIR, cfg.hub);
  const seenMap = new Map<string, { decision?: string; bundle?: string }>();
  const seenPath = join(hubDir, "seen.jsonl");
  if (existsSync(seenPath)) {
    for (const line of readFileSync(seenPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      seenMap.set(String(row.id), { decision: row.decision, bundle: row.bundle });
    }
  }

  let postCount = 0;
  let newsletterCount = 0;
  let essayCount = 0;
  let analyzedCount = 0;
  let withMediaCount = 0;

  const fxPath = join(hubDir, "fx-all.jsonl");
  if (existsSync(fxPath)) {
    const seenIds = new Set<string>();
    for (const line of readFileSync(fxPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      const row = JSON.parse(line);
      if (row.error) continue;
      const tw = row.fx?.tweet;
      if (!tw || !tw.id) continue;
      const postId = String(tw.id);
      if (seenIds.has(postId)) continue;
      seenIds.add(postId);

      const seen = seenMap.get(postId);
      const ts = Number(tw.created_timestamp || 0);
      const date = ts
        ? new Date(ts * 1000).toISOString().slice(0, 10)
        : String(row.date || "").slice(0, 10) || "1970-01-01";

      const rawMedia = mediaByPost.get(`${cfg.handle}:${postId}`) ?? [];
      const posters = new Map<string, string>();
      for (const m of rawMedia) {
        if (m.kind === "poster") posters.set(m.stem, m.url);
      }
      const media: CompactItem["m"] = [];
      for (const m of rawMedia) {
        if (m.kind === "poster") continue;
        const poster = posters.get(m.stem);
        media.push(poster ? [m.role, m.kind, m.url, poster] : [m.role, m.kind, m.url]);
      }

      const bundle = seen?.bundle;
      const analyzed = seen?.decision === "ingested" || Boolean(bundle);
      const dianaUrl = bundle
        ? `https://diana-tnbc.com/${bundle.replace(/\.md$/, "")}${bundle.endsWith("/index") || bundle.endsWith(".md") ? "" : "/index"}`
        : undefined;

      const entry: CompactItem = {
        id: `x:${cfg.handle}:${postId}`,
        k: "p",
        h: cfg.handle,
        d: date,
        ts: ts || Math.floor(Date.parse(date + "T00:00:00Z") / 1000) || 0,
        x: String(tw.text || tw.raw_text?.text || "").trim(),
        u: `https://x.com/${cfg.handle}/status/${postId}`,
      };
      if (tw.article?.title) entry.t = String(tw.article.title).trim();
      if (tw.quote?.author?.screen_name) entry.qa = `@${tw.quote.author.screen_name}`;
      if (tw.quote?.text) entry.qx = String(tw.quote.text).trim();
      if (dianaUrl) entry.du = dianaUrl;
      if (analyzed) entry.a = 1;
      if (Number(tw.likes || 0) > 0) entry.l = Number(tw.likes);
      if (Number(tw.retweets || 0) > 0) entry.rt = Number(tw.retweets);
      if (Number(tw.views || 0) > 0) entry.v = Number(tw.views);
      if (media.length > 0) entry.m = media;

      items.push(entry);
      postCount++;
      if (analyzed) analyzedCount++;
      if (media.length > 0) withMediaCount++;
    }
  }

  // Samuel Hume's Breakthrough newsletter summaries (public summaries from diana-tnbc.com)
  if (cfg.slug === "hume") {
    const parentDir = join(VAULT_DIR, "sources/resources/essays-and-podcasts");
    if (existsSync(parentDir)) {
      for (const entry of readdirSync(parentDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        if (!entry.name.includes("-hume-")) continue;
        if (entry.name.endsWith("-tweet") || entry.name.endsWith("-diana-posts")) continue;
        const idxPath = join(parentDir, entry.name, "index.md");
        if (!existsSync(idxPath)) continue;
        const { meta, body } = parseFrontmatter(readFileSync(idxPath, "utf8"));
        if (meta.sensitive === "true") continue;
        const date = (meta.date || entry.name.slice(0, 10)).slice(0, 10);
        const relBundle = `sources/resources/essays-and-podcasts/${entry.name}`;
        items.push({
          id: `nl:${entry.name}`,
          k: "n",
          h: cfg.handle,
          d: date,
          ts: Math.floor(Date.parse(date + "T12:00:00Z") / 1000) || 0,
          t: meta.title || entry.name,
          x: stripMarkdown(body).slice(0, 700),
          u: meta.source || cfg.newsletter?.url || "https://breakthrough.elabela.co",
          du: `https://diana-tnbc.com/${relBundle}/index`,
          a: 1,
        });
        newsletterCount++;
        analyzedCount++;
      }
    }
  }

  // Elliot Hershberg's Century of Biology essays (public Substack essays)
  if (cfg.slug === "hershberg" && existsSync(hubDir)) {
    for (const entry of readdirSync(hubDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
      if (entry.name === "index.md" || entry.name.startsWith("archive-")) continue;
      const { meta, body } = parseFrontmatter(readFileSync(join(hubDir, entry.name), "utf8"));
      if (meta.sensitive === "true") continue;
      const date = (meta.published || meta.date || meta.created || "2024-01-01").slice(0, 10);
      const relBundle = `${cfg.hub}/${entry.name}`;
      const summary = meta.description
        ? `${meta.description} — ${stripMarkdown(body).slice(0, 500)}`
        : stripMarkdown(body).slice(0, 650);
      items.push({
        id: `essay:${entry.name}`,
        k: "e",
        h: cfg.handle,
        d: date,
        ts: Math.floor(Date.parse(date + "T12:00:00Z") / 1000) || 0,
        t: meta.title || entry.name.replace(/\.md$/, ""),
        x: summary,
        u: meta.source || cfg.newsletter?.url || "https://centuryofbio.com",
        du: `https://diana-tnbc.com/${relBundle.replace(/\.md$/, "")}`,
        a: 1,
      });
      essayCount++;
      analyzedCount++;
    }
  }

  authors.push({
    handle: cfg.handle,
    name: cfg.name,
    slug: cfg.slug,
    dianaHubUrl: `https://diana-tnbc.com/${cfg.hub}/index`,
    totalItems: postCount + newsletterCount + essayCount,
    posts: postCount,
    newsletters: newsletterCount,
    essays: essayCount,
    analyzed: analyzedCount,
    withMedia: withMediaCount,
  });
}

items.sort((a, b) => b.ts - a.ts || b.id.localeCompare(a.id));

// Extract deterministic oncology facets across all items
const topicLabels = new Map(TOPIC_DEFS.map((d) => [d.id, d.label]));
const drugLabels = new Map(DRUG_DEFS.map((d) => [d.id, d.label]));
const targetLabels = new Map(TARGET_DEFS.map((d) => [d.id, d.label]));
const trialLabels = new Map<string, string>();

const topicCounts = new Map<string, number>();
const drugCounts = new Map<string, number>();
const targetCounts = new Map<string, number>();
const trialCounts = new Map<string, number>();

const perItemRaw = items.map((it) => {
  const fullText = `${it.t ?? ""} ${it.x} ${it.qx ?? ""}`;
  const f = extractFacets(fullText);
  for (const id of f.topics) topicCounts.set(id, (topicCounts.get(id) ?? 0) + 1);
  for (const id of f.drugs) drugCounts.set(id, (drugCounts.get(id) ?? 0) + 1);
  for (const id of f.targets) targetCounts.set(id, (targetCounts.get(id) ?? 0) + 1);
  for (const tr of f.trials) {
    trialLabels.set(tr.id, tr.label);
    trialCounts.set(tr.id, (trialCounts.get(tr.id) ?? 0) + 1);
  }
  return f;
});

const buildFacetTable = (counts: Map<string, number>, labels: Map<string, string>, minCount = 1) => {
  const rows = [...counts.entries()]
    .filter(([, c]) => c >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, count]) => ({ id, label: labels.get(id) ?? id, count }));
  const index = new Map(rows.map((r, i) => [r.id, i]));
  return { rows, index };
};

const topicsTable = buildFacetTable(topicCounts, topicLabels, 1);
const drugsTable = buildFacetTable(drugCounts, drugLabels, 2);
const trialsTable = buildFacetTable(trialCounts, trialLabels, 2);
const targetsTable = buildFacetTable(targetCounts, targetLabels, 2);

let taggedItems = 0;
for (let i = 0; i < items.length; i++) {
  const it = items[i]!;
  const f = perItemRaw[i]!;
  const tp = f.topics.map((id) => topicsTable.index.get(id)).filter((n): n is number => n !== undefined);
  const dr = f.drugs.map((id) => drugsTable.index.get(id)).filter((n): n is number => n !== undefined);
  const tr = f.trials.map((t) => trialsTable.index.get(t.id)).filter((n): n is number => n !== undefined);
  const tg = f.targets.map((id) => targetsTable.index.get(id)).filter((n): n is number => n !== undefined);
  if (tp.length) it.tp = tp;
  if (dr.length) it.dr = dr;
  if (tr.length) it.tr = tr;
  if (tg.length) it.tg = tg;
  if (tp.length || dr.length || tr.length || tg.length) taggedItems++;
}

const payload = JSON.stringify({
  generatedAt: new Date().toISOString(),
  authors,
  facets: {
    topics: topicsTable.rows,
    drugs: drugsTable.rows,
    trials: trialsTable.rows,
    targets: targetsTable.rows,
  },
  items,
});
const gz = gzipSync(payload, { level: 9 });
mkdirSync(dirname(OUT_FILE), { recursive: true });
writeFileSync(OUT_FILE, gz);

console.log(
  `Wrote ${OUT_FILE}: ${items.length} items (${taggedItems} tagged · ${topicsTable.rows.length} topics, ${drugsTable.rows.length} drugs, ${trialsTable.rows.length} trials, ${targetsTable.rows.length} targets), raw ${(payload.length / 1e6).toFixed(2)} MB, gzip ${(gz.length / 1e6).toFixed(2)} MB`,
);
