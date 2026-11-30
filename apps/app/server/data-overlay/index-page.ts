// The browsable index at data.diana-tnbc.com/: public datasets from
// public/manifest.json, plus the private objects this viewer may read.

import { PUBLIC_PREFIX, canAccessKey } from "./prefix-roles";
import { urlPathForKey } from "./paths";
import type { DataOverlayStorage } from "./storage";

export const MANIFEST_KEY = `${PUBLIC_PREFIX}manifest.json`;
export const MANIFEST_CACHE_TTL_MS = 60_000;
/** A failed (not missing) manifest read is retried sooner. */
export const MANIFEST_ERROR_TTL_MS = 10_000;
export const PRIVATE_LIST_LIMIT = 1000;

export type ManifestDataset = {
  path: string;
  bytes: number | null;
  sha256: string | null;
  description: string | null;
  source: string | null;
  timepoint: string | null;
  deidentification: string | null;
  license: string | null;
};

export type IndexDataset = ManifestDataset & { url: string };
export type IndexPrivateObject = { key: string; url: string; bytes: number; lastModified: string | null };
export type DataIndex = {
  datasets: IndexDataset[];
  private: IndexPrivateObject[];
  privateTruncated: boolean;
  viewer: { email: string; roles: string[] } | null;
};

const TEXT_METADATA = ["sha256", "description", "source", "timepoint", "deidentification", "license"];
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);

/** A malformed manifest authorizes nothing, even if it contains some valid paths. */
export function parseManifest(raw: string | null): ManifestDataset[] {
  if (!raw) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch { return []; }
  const datasets = (parsed as { datasets?: unknown } | null)?.datasets;
  if (!Array.isArray(datasets)) return [];
  const output: ManifestDataset[] = [];
  for (const entry of datasets) {
    if (!entry || typeof entry !== "object") return [];
    const item = entry as Record<string, unknown>;
    if (typeof item.path !== "string" || !urlPathForKey(`${PUBLIC_PREFIX}${item.path}`)) return [];
    const { bytes } = item;
    if (bytes != null && (typeof bytes !== "number" || !Number.isSafeInteger(bytes) || bytes < 0)) return [];
    if (TEXT_METADATA.some(field => item[field] != null && typeof item[field] !== "string")) return [];
    output.push({
      path: item.path,
      bytes: bytes ?? null,
      sha256: text(item.sha256),
      description: text(item.description),
      source: text(item.source),
      timepoint: text(item.timepoint),
      deidentification: text(item.deidentification),
      license: text(item.license),
    });
  }
  return output;
}

/** The parsed manifest, shared in-process for MANIFEST_CACHE_TTL_MS. */
export function createManifestCache(storage: () => DataOverlayStorage | Promise<DataOverlayStorage>, now = () => Date.now()) {
  type Entry = { value: Promise<ManifestDataset[]>; expires: number };
  let entry: Entry | null = null;
  return function manifest() {
    const at = now();
    if (entry && entry.expires > at) return entry.value;
    const current: Entry = {
      // Share the in-flight read, including with callers arriving after a slow
      // refresh. An expired successful entry never serves during a refresh.
      expires: Infinity,
      value: Promise.resolve()
        .then(storage)
        .then(store => store.readText(MANIFEST_KEY))
        .then(parseManifest)
        .then(datasets => {
          current.expires = now() + MANIFEST_CACHE_TTL_MS;
          return datasets;
        }, error => {
          current.expires = now() + MANIFEST_ERROR_TTL_MS;
          throw error;
        }),
    };
    entry = current;
    return current.value;
  };
}

export async function buildDataIndex({
  manifest,
  storage,
  viewer,
  prefixes,
}: {
  manifest: () => Promise<ManifestDataset[]>;
  storage: () => DataOverlayStorage | Promise<DataOverlayStorage>;
  viewer: { email: string; roles: string[] } | null;
  prefixes: readonly string[];
}): Promise<DataIndex> {
  const datasets = (await manifest()).map(dataset => ({ ...dataset, url: urlPathForKey(`${PUBLIC_PREFIX}${dataset.path}`)! }));
  const privateObjects: IndexPrivateObject[] = [];
  let privateTruncated = false;
  if (viewer && prefixes.length > 0) {
    const store = await storage();
    const listings = await Promise.all(prefixes.map(prefix => store.list(prefix, PRIVATE_LIST_LIMIT)));
    const seen = new Set<string>();
    for (const listing of listings) {
      privateTruncated ||= listing.truncated;
      for (const object of listing.objects) {
        if (seen.has(object.key) || object.key.endsWith("/")) continue;
        // ListObjectsV2 was scoped to the viewer's prefixes; check each key
        // against the policy again anyway.
        if (!canAccessKey(object.key, viewer.roles)) continue;
        const url = urlPathForKey(object.key);
        if (!url) continue;
        seen.add(object.key);
        privateObjects.push({ key: object.key, url, bytes: object.bytes, lastModified: object.lastModified });
      }
    }
    privateObjects.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  }
  return { datasets, private: privateObjects, privateTruncated, viewer };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);
}

function formatBytes(bytes: number | null) {
  if (bytes == null) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}

/** Index files sit under the file they index (`x.bam.bai` under `x.bam`). */
const COMPANION_SUFFIXES = [".bai", ".crai", ".csi", ".tbi", ".fai", ".md5", ".sha256"];

function splitPath(path: string) {
  const slash = path.lastIndexOf("/");
  return { folder: path.slice(0, slash + 1), name: path.slice(slash + 1) };
}

function companionParent(path: string, paths: ReadonlySet<string>) {
  const suffix = COMPANION_SUFFIXES.find(candidate => path.endsWith(candidate));
  const parent = suffix ? path.slice(0, -suffix.length) : null;
  return parent && paths.has(parent) ? parent : null;
}

/** Folders in first-seen order; companions move right after their parent. */
function groupByFolder<T>(items: readonly T[], pathOf: (item: T) => string) {
  const paths = new Set(items.map(pathOf));
  const companions = new Map<string, T[]>();
  const primaries: T[] = [];
  for (const item of items) {
    const parent = companionParent(pathOf(item), paths);
    if (parent) companions.set(parent, [...(companions.get(parent) ?? []), item]);
    else primaries.push(item);
  }
  const groups = new Map<string, { item: T; companion: boolean }[]>();
  for (const item of primaries) {
    const { folder } = splitPath(pathOf(item));
    const rows = groups.get(folder) ?? [];
    rows.push({ item, companion: false });
    for (const companion of companions.get(pathOf(item)) ?? []) rows.push({ item: companion, companion: true });
    groups.set(folder, rows);
  }
  return [...groups].map(([folder, rows]) => ({ folder, rows }));
}

const DATASET_FACTS = [
  ["source", "Source"],
  ["timepoint", "Timepoint"],
  ["license", "License"],
  ["deidentification", "De-identification"],
] as const;

function totalBytes(items: readonly { bytes: number | null }[]) {
  return items.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
}

function countLabel(count: number) {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

export function renderDataIndexHtml(index: DataIndex, { signInHref, canSignOut }: { signInHref: string; canSignOut: boolean }) {
  const hash = (value: string | null) => (value
    ? `<code class="hash" title="SHA-256 ${escapeHtml(value)}">${escapeHtml(value)}</code>`
    : "");
  const fileLink = (url: string, path: string) => `<a class="name" href="${escapeHtml(url)}">${escapeHtml(splitPath(path).name)}</a>`;
  const folderHeading = (folder: string, items: readonly { bytes: number | null }[]) =>
    `<h3><span class="folder">${escapeHtml(folder || "/")}</span><span class="count">${countLabel(items.length)} · ${formatBytes(totalBytes(items))}</span></h3>`;

  const datasetGroups = groupByFolder(index.datasets, dataset => dataset.path).map(({ folder, rows }) => {
    const datasets = rows.map(row => row.item);
    // A fact every file in the folder shares is stated once above the table;
    // one that varies stays on each row.
    const shared = DATASET_FACTS.filter(([field]) => datasets.every(dataset => dataset[field] === datasets[0][field]));
    const sharedFacts = shared
      .filter(([field]) => datasets[0][field])
      .map(([field, label]) => `<div><dt>${label}</dt><dd>${escapeHtml(datasets[0][field]!)}</dd></div>`)
      .join("");
    const perRow = DATASET_FACTS.filter(fact => !shared.includes(fact));
    const body = rows.map(({ item: dataset, companion }) => {
      const facts = perRow
        .filter(([field]) => dataset[field])
        .map(([field, label]) => `<span>${label}: ${escapeHtml(dataset[field]!)}</span>`)
        .join("");
      const description = dataset.description ? `<div class="desc">${escapeHtml(dataset.description)}</div>` : "";
      return `<tr${companion ? ' class="companion"' : ""}><td class="file">${fileLink(dataset.url, dataset.path)}${description}${facts ? `<div class="facts">${facts}</div>` : ""}</td><td class="size">${formatBytes(dataset.bytes)}</td><td class="sum">${hash(dataset.sha256)}</td></tr>`;
    }).join("\n");
    return `<section class="group">
${folderHeading(folder, datasets)}
${sharedFacts ? `<dl class="shared">${sharedFacts}</dl>` : ""}
<table class="files"><thead><tr><th>File</th><th class="size">Size</th><th class="sum">SHA-256</th></tr></thead><tbody>
${body}
</tbody></table>
</section>`;
  }).join("\n");

  const privateGroups = groupByFolder(index.private, object => object.key).map(({ folder, rows }) => {
    const body = rows.map(({ item: object, companion }) =>
      `<tr${companion ? ' class="companion"' : ""}><td class="file">${fileLink(object.url, object.key)}</td><td class="size">${formatBytes(object.bytes)}</td><td class="sum">${object.lastModified ? `<time datetime="${escapeHtml(object.lastModified)}">${escapeHtml(object.lastModified.slice(0, 10))}</time>` : ""}</td></tr>`,
    ).join("\n");
    return `<section class="group">
${folderHeading(folder, rows.map(row => row.item))}
<table class="files"><thead><tr><th>File</th><th class="size">Size</th><th class="sum">Modified</th></tr></thead><tbody>
${body}
</tbody></table>
</section>`;
  }).join("\n");

  const account = index.viewer
    ? `<span class="who">${escapeHtml(index.viewer.email)}</span>${canSignOut ? `<form method="post" action="/_auth/signout"><button type="submit">Sign out</button></form>` : ""}`
    : `<a class="button" href="${escapeHtml(signInHref)}">Sign in</a>`;
  const summary = (items: readonly { bytes: number | null }[]) =>
    items.length ? `<span class="count">${countLabel(items.length)} · ${formatBytes(totalBytes(items))}</span>` : "";
  const privateSection = index.viewer
    ? `<section class="tier">
<h2>Private ${summary(index.private)}</h2>
${index.private.length ? privateGroups : `<p class="empty">No private data is shared with ${escapeHtml(index.viewer.email)}.</p>`}
${index.privateTruncated ? `<p class="note">Listing truncated at ${PRIVATE_LIST_LIMIT} files per folder.</p>` : ""}
</section>`
    : `<section class="tier"><h2>Private</h2><p class="empty"><a href="${escapeHtml(signInHref)}">Sign in with your diana-tnbc.com account</a> to see private data shared with you.</p></section>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Diana TNBC data</title>
<style>
:root { color-scheme: light dark; --fg: #1f2328; --bg: #ffffff; --muted: #59636e; --line: #d1d9e0; --soft: #f6f8fa; --accent: #0969da; }
@media (prefers-color-scheme: dark) { :root { --fg: #e6edf3; --bg: #0d1117; --muted: #9198a1; --line: #3d444d; --soft: #151b23; --accent: #4493f8; } }
* { box-sizing: border-box; }
body { font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); margin: 0; }
.wrap { max-width: 60rem; margin: 0 auto; padding: 0 1rem; }
header { border-bottom: 1px solid var(--line); }
header .wrap { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 3.5rem; }
.brand { font-weight: 650; text-decoration: none; color: inherit; }
.account { display: flex; align-items: center; gap: .75rem; font-size: 14px; min-width: 0; }
.who { color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.account form { margin: 0; }
.button, button { font: inherit; font-size: 14px; color: inherit; background: var(--soft); border: 1px solid var(--line); border-radius: 6px; padding: .3rem .75rem; cursor: pointer; text-decoration: none; white-space: nowrap; }
.button:hover, button:hover { border-color: var(--muted); }
main.wrap { padding-top: 2rem; padding-bottom: 3rem; }
h1 { font-size: 1.75rem; line-height: 1.2; margin: 0 0 .5rem; }
.lede { color: var(--muted); margin: 0 0 2rem; max-width: 42rem; }
a { color: var(--accent); }
.tier { margin-top: 2.5rem; }
h2 { font-size: 1.25rem; margin: 0 0 1rem; display: flex; align-items: baseline; gap: .75rem; flex-wrap: wrap; }
h3 { font-size: 1rem; margin: 0 0 .5rem; display: flex; align-items: baseline; gap: .75rem; flex-wrap: wrap; }
.folder { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; }
.count { color: var(--muted); font-size: 13px; font-weight: 400; }
.group { margin-bottom: 2rem; }
.shared { margin: 0 0 .75rem; padding: .6rem .8rem; background: var(--soft); border: 1px solid var(--line); border-radius: 6px; font-size: 13px; display: grid; gap: .2rem; }
.shared div { display: flex; gap: .5rem; }
.shared dt { color: var(--muted); flex: 0 0 9.5rem; }
.shared dd { margin: 0; }
.files { border-collapse: collapse; width: 100%; }
.files th { color: var(--muted); font-size: 12px; font-weight: 600; text-align: left; padding: .4rem .6rem; border-bottom: 1px solid var(--line); }
.files td { padding: .55rem .6rem; border-bottom: 1px solid var(--line); vertical-align: top; }
.files .size { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; width: 6rem; }
.files .sum { width: 10.5rem; white-space: nowrap; color: var(--muted); }
.name { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13.5px; word-break: break-all; }
.desc { color: var(--muted); font-size: 13.5px; }
.facts { color: var(--muted); font-size: 12.5px; display: flex; flex-wrap: wrap; gap: 0 1rem; }
.companion td { border-top: 0; padding-top: 0; }
.companion .file { padding-left: 1.6rem; position: relative; }
.companion .file::before { content: "↳"; position: absolute; left: .6rem; color: var(--muted); }
.companion .name { font-size: 12.5px; }
.companion .desc { display: none; }
tr:has(+ .companion) td { border-bottom: 0; }
.hash { display: inline-block; max-width: 9.5rem; overflow: hidden; text-overflow: ellipsis; vertical-align: bottom; font-size: 12px; }
.empty, .note { color: var(--muted); }
footer { border-top: 1px solid var(--line); color: var(--muted); font-size: 13px; }
footer .wrap { padding: 1rem; display: flex; gap: 1.5rem; flex-wrap: wrap; }
@media (max-width: 640px) {
  .files thead { display: none; }
  .files, .files tbody { display: block; }
  .files tr { display: grid; grid-template-columns: 1fr auto; gap: .15rem .75rem; padding: .6rem 0; border-bottom: 1px solid var(--line); }
  .files td { display: block; border: 0; padding: 0; width: auto; }
  .files td.file { grid-column: 1 / -1; }
  .files .size { text-align: left; color: var(--muted); font-size: 13px; }
  .files .sum { text-align: right; }
  tr:has(+ .companion) { border-bottom: 0; }
  .companion { padding-top: 0; }
  .companion .size { padding-left: 1.6rem; }
  .shared div { flex-direction: column; gap: 0; }
  .shared dt { flex: none; }
}
</style>
</head>
<body>
<header><div class="wrap"><a class="brand" href="/">Diana TNBC data</a><div class="account">${account}</div></div></header>
<main class="wrap">
<h1>Data files</h1>
<p class="lede">Sequencing, analysis and case files shared from Diana's case. Each link redirects to a short-lived download URL; large files are best fetched with <code>curl -L</code>.</p>
<section class="tier">
<h2>Public ${summary(index.datasets)}</h2>
${index.datasets.length ? datasetGroups : `<p class="empty">No public datasets are listed yet.</p>`}
</section>
${privateSection}
</main>
<footer><div class="wrap"><a href="/index.json">Machine-readable index (JSON)</a><a href="/archive">Earlier public catalog</a></div></footer>
</body>
</html>
`;
}
