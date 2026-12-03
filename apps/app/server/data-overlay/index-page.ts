// The browsable index at data.diana-tnbc.com/: public datasets from
// public/manifest.json, plus the private objects this viewer may read.

import { PUBLIC_PREFIX, canAccessKey } from "./prefix-roles";
import { LEGACY_PUBLIC_INPUTS, urlPathForKey } from "./paths";
import type { EarlierSource } from "./earlier-catalog";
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
  publicUnavailable: boolean;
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
  manifest: () => Promise<ManifestDataset[] | null>;
  storage: () => DataOverlayStorage | Promise<DataOverlayStorage>;
  viewer: { email: string; roles: string[] } | null;
  prefixes: readonly string[];
}): Promise<DataIndex> {
  const publicManifest = await manifest();
  const datasets = (publicManifest ?? []).map(dataset => ({ ...dataset, url: urlPathForKey(`${PUBLIC_PREFIX}${dataset.path}`)! }));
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
  return { datasets, publicUnavailable: publicManifest === null, private: privateObjects, privateTruncated, viewer };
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

const DATASET_FACTS = [
  ["source", "Source"],
  ["timepoint", "Timepoint"],
  ["license", "License"],
  ["deidentification", "De-identification"],
] as const;

type FileEntry = {
  path: string;
  url: string | null;
  bytes: number | null;
  description: string | null;
  /** SHA-256 for public files, modification time for private ones. */
  sha256: string | null;
  modified: string | null;
  facts: Partial<Record<(typeof DATASET_FACTS)[number][0], string | null>>;
};
type FileNode = { file: FileEntry; companions: FileEntry[] };
type FolderNode = { name: string; folders: Map<string, FolderNode>; files: FileNode[]; count: number; bytes: number };

function companionParent(path: string, paths: ReadonlySet<string>) {
  const suffix = COMPANION_SUFFIXES.find(candidate => path.endsWith(candidate));
  const parent = suffix ? path.slice(0, -suffix.length) : null;
  return parent && paths.has(parent) ? parent : null;
}

/** A folder tree in first-seen order; companions attach to their parent file. */
function buildTree(entries: readonly FileEntry[], name: string): FolderNode {
  const root: FolderNode = { name, folders: new Map(), files: [], count: 0, bytes: 0 };
  const paths = new Set(entries.map(entry => entry.path));
  const nodes = new Map<string, FileNode>();
  const companions: FileEntry[] = [];
  for (const entry of entries) {
    if (companionParent(entry.path, paths)) { companions.push(entry); continue; }
    const segments = entry.path.split("/");
    let folder = root;
    for (const segment of segments.slice(0, -1)) {
      let next = folder.folders.get(segment);
      if (!next) { next = { name: segment, folders: new Map(), files: [], count: 0, bytes: 0 }; folder.folders.set(segment, next); }
      folder = next;
    }
    const node = { file: entry, companions: [] };
    nodes.set(entry.path, node);
    folder.files.push(node);
  }
  for (const entry of companions) nodes.get(companionParent(entry.path, paths)!)!.companions.push(entry);
  const total = (folder: FolderNode): void => {
    for (const child of folder.folders.values()) total(child);
    const files = folder.files.flatMap(node => [node.file, ...node.companions]);
    folder.count = files.length + [...folder.folders.values()].reduce((sum, child) => sum + child.count, 0);
    folder.bytes = files.reduce((sum, file) => sum + (file.bytes ?? 0), 0) + [...folder.folders.values()].reduce((sum, child) => sum + child.bytes, 0);
  };
  total(root);
  return root;
}

function allFiles(folder: FolderNode): FileEntry[] {
  return [
    ...folder.files.flatMap(node => [node.file, ...node.companions]),
    ...[...folder.folders.values()].flatMap(allFiles),
  ];
}

function countLabel(count: number) {
  return `${count} ${count === 1 ? "file" : "files"}`;
}

const ICON_FOLDER = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 3.5a1 1 0 0 1 1-1h3.6l1.5 1.5h5.9a1 1 0 0 1 1 1v7.5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1z"/></svg>';
const ICON_FILE = '<svg class="icon" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 1.5h6l3 3v10h-9z"/></svg>';

function renderFile(file: FileEntry, { companion, perRow }: { companion: boolean; perRow: readonly (typeof DATASET_FACTS)[number][] }) {
  const name = file.path.slice(file.path.lastIndexOf("/") + 1);
  const facts = perRow
    .filter(([field]) => file.facts[field])
    .map(([field, label]) => `<span>${label}: ${escapeHtml(file.facts[field]!)}</span>`)
    .join("");
  const meta = file.sha256
    ? `<code class="hash" title="SHA-256 ${escapeHtml(file.sha256)}">${escapeHtml(file.sha256)}</code>`
    : file.modified ? `<time datetime="${escapeHtml(file.modified)}">${escapeHtml(file.modified.slice(0, 10))}</time>` : "";
  const search = [file.path, file.description ?? ""].join(" ").toLowerCase();
  const nameHtml = file.url
    ? `<a class="name" href="${escapeHtml(file.url)}">${escapeHtml(name)}</a>`
    : `<span class="name">${escapeHtml(name)}</span><span class="desc">Restore required</span>`;
  return `<li class="file${companion ? " companion" : ""}" data-search="${escapeHtml(search)}"><div class="row">`
    + `<span class="label">${companion ? '<span class="elbow" aria-hidden="true">↳</span>' : ICON_FILE}<span class="text">${nameHtml}`
    + `${file.description && !companion ? `<span class="desc">${escapeHtml(file.description)}</span>` : ""}${facts ? `<span class="facts">${facts}</span>` : ""}</span></span>`
    + `<span class="size">${formatBytes(file.bytes)}</span><span class="meta">${meta}</span></div></li>`;
}

const folderHref = (segments: string[]) => `/browse/${segments.map(encodeURIComponent).join("/")}`;

function renderFolder(folder: FolderNode, depth: number, segments: string[], id?: string, showLink = true): string {
  const files = folder.files.flatMap(node => [node.file, ...node.companions]);
  // Facts every file directly in the folder shares are stated once on the
  // folder; facts that vary stay on each file.
  const shared = files.length
    ? DATASET_FACTS.filter(([field]) => files.every(file => (file.facts[field] ?? null) === (files[0].facts[field] ?? null)))
    : [];
  const sharedFacts = shared
    .filter(([field]) => files[0].facts[field])
    .map(([field, label]) => `<div><dt>${label}</dt><dd>${escapeHtml(files[0].facts[field]!)}</dd></div>`)
    .join("");
  const perRow = DATASET_FACTS.filter(fact => !shared.includes(fact));
  const children = [
    ...[...folder.folders.values()].map(child => renderFolder(child, depth + 1, [...segments, child.name])),
    ...folder.files.map(node => [
      renderFile(node.file, { companion: false, perRow }),
      ...node.companions.map(file => renderFile(file, { companion: true, perRow })),
    ].join("")),
  ].join("\n");
  const openLink = showLink ? ` <a href="${escapeHtml(folderHref(segments))}" aria-label="Open ${escapeHtml(folder.name)}">Open</a>` : "";
  return `<li class="folder"${id ? ` id="${escapeHtml(id)}"` : ""}><details${depth < 2 ? " open" : ""}><summary class="row"><span class="label"><span class="chevron" aria-hidden="true"></span>${ICON_FOLDER}<span class="text"><span class="name">${escapeHtml(folder.name)}</span></span></span><span class="size">${formatBytes(folder.bytes)}</span><span class="meta folder-meta">${countLabel(folder.count)}${openLink}</span></summary>
${sharedFacts ? `<dl class="shared">${sharedFacts}</dl>` : ""}<ul>
${children}
</ul></details></li>`;
}

const ICON_SUN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></svg>';
const ICON_MOON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.9 13.3A9 9 0 0 1 10.7 3.1a9 9 0 1 0 10.2 10.2Z"/></svg>';
const ICON_SYSTEM = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-4 0h8"/></svg>';

const DARK_PALETTE = "color-scheme: dark; --fg: #e6e9e7; --bg: #111413; --panel: #171b19; --muted: #99a19c; --line: #2c322f; --soft: #1d2220; --accent: #6cc4a1; --folder: #d9a62e; --code-bg: #0b0e0d;";
const DATA_REQUEST_HREF = `mailto:jason.laster.11@gmail.com?subject=${encodeURIComponent("Diana TNBC private data request")}&body=${encodeURIComponent("Hi Jason,\n\nI’d like to request access to the following Diana TNBC dataset or folder:\n\n")}`;

export function renderDataIndexHtml(index: DataIndex, { signInHref, canSignOut, earlierSources = [], folder }: {
  signInHref: string;
  canSignOut: boolean;
  earlierSources?: EarlierSource[];
  folder?: string[];
}) {
  const publicEntries: FileEntry[] = index.datasets.map(dataset => ({
    path: dataset.path,
    url: dataset.url,
    bytes: dataset.bytes,
    description: dataset.description,
    sha256: dataset.sha256,
    modified: null,
    facts: { source: dataset.source, timepoint: dataset.timepoint, license: dataset.license, deidentification: dataset.deidentification },
  }));
  const privateEntries: FileEntry[] = index.private.map(object => ({
    path: object.key,
    url: object.url,
    bytes: object.bytes,
    description: null,
    sha256: null,
    modified: object.lastModified,
    facts: {},
  }));
  const slideEntries = publicEntries.filter(file => file.path.startsWith("slides/"));
  const publicTree = buildTree(publicEntries.filter(file => !file.path.startsWith("slides/")), "Whole-genome sequencing");
  const slideTree = buildTree(slideEntries.map(file => ({ ...file, path: file.path.slice("slides/".length) })), "Slides");
  const publicSources = new Map([["slides", slideTree], ["wgs", publicTree]]);
  const privateTree = buildTree(privateEntries, "private");
  // Private keys already start with private/; show that folder as the root.
  const privateRoot = privateTree.folders.get("private") ?? privateTree;
  const sources = new Map(earlierSources.map(source => [
    source.id, buildTree(source.files.map(file => ({ ...file, description: null, sha256: null, facts: {} })), source.name),
  ]));
  for (const [id, tree] of publicSources) sources.set(id, tree);
  if (index.viewer) sources.set("private", privateRoot);
  let focused = folder ? sources.get(folder[0]) : undefined;
  if (folder) {
    for (const segment of folder.slice(1)) focused = focused?.folders.get(segment);
    if (!focused?.count) return null;
  }
  const title = focused?.name ?? "Diana TNBC data";
  const crumbs = folder
    ? `<nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">All data</a>${folder.slice(0, -1).map((part, i) =>
      `<span aria-hidden="true">/</span><a href="${escapeHtml(folderHref(folder.slice(0, i + 1)))}">${escapeHtml(i === 0 ? sources.get(part)!.name : part)}</a>`,
    ).join("")}</nav>`
    : "";

  const account = index.viewer
    ? (canSignOut ? `<form method="post" action="/_auth/signout"><button type="submit">Sign out</button></form>` : "")
    : `<a class="button" href="${escapeHtml(signInHref)}">Sign in</a>`;
  const earlierCount = earlierSources.reduce((count, source) => count + source.files.length, 0);
  const archivedCount = earlierSources.reduce((count, source) => count + source.files.filter(file => file.url === null).length, 0);
  const publicCount = `${countLabel(publicEntries.length + earlierCount - archivedCount)} available${archivedCount ? ` · ${archivedCount} archived` : ""}`;
  const publicTreeHtml = index.publicUnavailable
    ? `<li><p class="note">The public file listing is temporarily unavailable.</p></li>`
    : publicEntries.length ? [...publicSources].map(([id, tree]) => tree.count ? renderFolder(tree, id === "wgs" ? 2 : 1, [id], id) : "").join("")
    : earlierCount ? "" : `<li><p class="note">No public datasets are listed yet.</p></li>`;
  const earlierTrees = focused ? "" : earlierSources.map(source => {
    const tree = source.files.length ? renderFolder(sources.get(source.id)!, source.id === "inputs" ? 1 : 2, [source.id], source.id) : "";
    const status = source.unavailable ? `<li><p class="note">${escapeHtml(source.name)} listing is incomplete or unavailable.</p></li>` : "";
    return tree + status;
  }).join("");
  const earlierInputs = Array.from(LEGACY_PUBLIC_INPUTS, ([path, name]) =>
    `<li><a href="/inputs/${path.split("/").map(encodeURIComponent).join("/")}">${escapeHtml(name)}</a></li>`,
  ).join("");
  const visible = focused ? allFiles(focused) : [...publicEntries, ...privateEntries, ...earlierSources.flatMap(source => source.files)];
  const totalBytes = visible.reduce((sum, file) => sum + (file.bytes ?? 0), 0);
  const candidates = (focused ? visible : publicEntries).filter(file => file.url && !COMPANION_SUFFIXES.some(suffix => file.path.endsWith(suffix)));
  const example = candidates.find(file => file.bytes != null && file.bytes < 10 * 1024 * 1024) ?? candidates[0];
  const exampleUrl = example?.url ? new URL(example.url, "https://data.diana-tnbc.com").href : null;
  const shellQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  let command = exampleUrl && folder?.[0] !== "private"
    ? `curl --fail --location --remote-name ${shellQuote(exampleUrl)}` : "";
  if (folder?.[0] === "inputs" && folder.length > 1 && folder[1] !== "Personalis delivery records" && example && exampleUrl) {
    const url = new URL(exampleUrl);
    const suffixLength = example.path.split("/").length - folder.length + 1;
    const prefix = decodeURIComponent(url.pathname.split("/").slice(1, -suffixLength).join("/"));
    const bucket = url.hostname.split(".")[0];
    command = ["aws s3 cp --recursive --no-sign-request", shellQuote(`s3://${bucket}/${prefix}/`), "./"].join(" \\" + "\n  ");
  }
  const guide = folder?.[0] === "glacier"
    ? "Glacier files require a restore by the bucket owner before download."
    : folder?.[0] === "private"
      ? "Select a file to download it with your account."
      : focused
        ? "Select a file to download it, or open a subfolder to browse its contents."
        : 'Select a file to download it. Open a folder for its own file list and download instructions. <a href="/index.json">Portal manifest and checksums</a>.';

  const privateTree$ = index.viewer
    ? (index.private.length ? renderFolder(privateRoot, 0, ["private"], "private") : "")
    : "";
  const privateNote = index.viewer
    ? (index.private.length
      ? (index.privateTruncated ? `<p class="note">Private listing truncated at ${PRIVATE_LIST_LIMIT} files per folder.</p>` : "")
      : `<p class="note">No private data is shared with this account.</p>`)
    : `<p class="note"><a href="${escapeHtml(signInHref)}">Sign in with your diana-tnbc.com account</a> to see private files shared with you.</p>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(focused ? title + " | Diana TNBC data" : title)}</title>
<script>
try {
  const stored = localStorage.getItem("diana-data-theme");
  if (stored === "light" || stored === "dark") document.documentElement.dataset.theme = stored;
} catch {}
</script>
<style>
:root { color-scheme: light; --fg: #1d211f; --bg: #f7f7f2; --panel: #ffffff; --muted: #5f6661; --line: #dcdcd3; --soft: #f0f0ea; --accent: #1d5c46; --folder: #d9a62e; --code-bg: #1a1f1d; --code-fg: #e8ece9; --code-muted: #7fa898; }
:root[data-theme="dark"] { ${DARK_PALETTE} }
@media (prefers-color-scheme: dark) { :root:not([data-theme]) { ${DARK_PALETTE} } }
* { box-sizing: border-box; }
body { font: 15px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); margin: 0; }
.wrap { max-width: 64rem; margin: 0 auto; padding: 0 1rem; }
.mono, code, pre, .name, .eyebrow, .count, .meta { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
a { color: var(--accent); }
header { border-bottom: 1px solid var(--line); }
header .wrap { display: grid; grid-template-columns: 1fr auto auto; align-items: center; gap: .75rem; min-height: 3.5rem; padding-block: .5rem; }
.brand { white-space: nowrap; display: flex; align-items: center; gap: .55rem; font-weight: 650; text-decoration: none; color: inherit; }
.mark { width: 1.6rem; height: 1.6rem; border-radius: 50%; background: var(--accent); color: var(--bg); display: grid; place-items: center; font-size: 12px; font-weight: 700; }
.account { display: flex; align-items: center; gap: .75rem; font-size: 14px; min-width: 0; }
.account form { margin: 0; }
.account :is(.button, button) { display: inline-flex; align-items: center; min-height: 2.75rem; }
.button, button { font: inherit; font-size: 13px; font-weight: 600; color: inherit; background: var(--panel); border: 1px solid var(--line); border-radius: 6px; padding: .3rem .75rem; cursor: pointer; text-decoration: none; white-space: nowrap; }
.button:hover, button:hover { border-color: var(--muted); }
.theme-toggle:not([hidden]) { display: grid; place-items: center; width: 2.75rem; height: 2.75rem; padding: 0; color: var(--accent); }
.theme-toggle svg { display: block; width: 1.125rem; height: 1.125rem; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round; }
.theme-toggle span { display: none; }
.theme-toggle[data-mode="system"] [data-icon="system"], .theme-toggle[data-mode="light"] [data-icon="light"], .theme-toggle[data-mode="dark"] [data-icon="dark"] { display: block; }
.request-data { display: inline-flex; align-items: center; min-height: 2.75rem; background: var(--accent); color: var(--bg); border-color: var(--accent); }
.request-data:hover { text-decoration: underline; }
.files-actions { display: flex; align-items: center; flex-wrap: wrap; gap: .5rem; }
main.wrap { padding-top: 3rem; padding-bottom: 4rem; }
.eyebrow { color: var(--accent); font-size: 11px; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; margin: 0 0 .5rem; }
h1 { font-size: clamp(2rem, 6vw, 3.25rem); line-height: 1.05; letter-spacing: -.03em; margin: 0 0 1rem; }
h2 { font-size: 1.6rem; letter-spacing: -.02em; margin: 0 0 .75rem; }
.hero { display: flex; justify-content: space-between; align-items: flex-end; gap: 2rem; flex-wrap: wrap; }
.lede { color: var(--muted); margin: 0; max-width: 36rem; }
.archive-links { margin-top: 1rem; }
.archive-links ul { display: flex; flex-wrap: wrap; gap: .25rem 1rem; list-style: none; margin: .25rem 0 0; padding: 0; font-size: 14px; }
.source-links { display: flex; flex-wrap: wrap; gap: .5rem; list-style: none; margin: 1rem 0 .75rem; padding: 0; }
.source-links a { display: inline-flex; align-items: center; gap: .5rem; min-height: 2.75rem; border: 1px solid var(--line); border-radius: 6px; background: var(--panel); padding: .25rem .65rem; font-size: 14px; }
.access-heading { padding: .85rem 1rem; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .75rem; border-top: 1px solid var(--line); }
.access-heading h3 { margin: 0; font-size: 1.1rem; }
.access-heading p { margin: .15rem 0 0; color: var(--muted); font-size: 14px; }
.stats { display: flex; margin: 0; }
.stats div { padding: 0 1.25rem; border-left: 1px solid var(--line); }
.stats dt { font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
.stats dd { margin: 0; font-weight: 650; font-size: 1.05rem; white-space: nowrap; }
section.block { margin-top: 3.5rem; }
.download-guide { margin-top: 1.5rem; padding: .85rem 1rem; border: 1px solid var(--line); border-radius: 8px; background: var(--panel); }
.download-guide h2 { font-size: 1rem; margin: 0; }
.download-guide p { color: var(--muted); margin: .25rem 0; }
.download-guide summary { color: var(--accent); cursor: pointer; font-size: 14px; }
.download-guide .panel { margin-top: .5rem; }
.breadcrumbs { display: flex; flex-wrap: wrap; gap: .5rem; margin-bottom: 1rem; font-size: 14px; overflow-wrap: anywhere; }
.hero h1 { overflow-wrap: anywhere; }
.folder-meta { display: flex; align-items: baseline; gap: .5rem; }
.folder-meta a { margin-inline-start: auto; }
.panel { background: var(--code-bg); color: var(--code-fg); border-radius: 10px; overflow: hidden; box-shadow: 0 10px 30px rgb(0 0 0 / .12); }
.panel-bar { display: flex; justify-content: space-between; align-items: center; padding: .5rem .5rem .5rem 1rem; border-bottom: 1px solid rgb(255 255 255 / .08); font-size: 11px; color: var(--code-muted); }
.panel-bar button { background: transparent; color: var(--code-fg); border-color: rgb(255 255 255 / .2); font-size: 11px; padding: .2rem .6rem; }
.panel pre { margin: 0; padding: 1rem; overflow-x: auto; font-size: 12.5px; line-height: 1.6; }
.panel .comment { color: var(--code-muted); }
.files-head { display: flex; justify-content: space-between; align-items: flex-end; gap: 1rem; flex-wrap: wrap; margin-bottom: .75rem; }
.files-head p { color: var(--muted); margin: 0; font-size: 14px; }
.tools { display: flex; gap: .5rem; }
.browser { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
.toolbar { display: flex; align-items: center; gap: .75rem; padding: .6rem .75rem; border-bottom: 1px solid var(--line); }
.toolbar input { flex: 1; min-width: 0; font: inherit; font-size: 14px; color: inherit; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: .4rem .7rem; }
.cols { display: grid; grid-template-columns: 1fr 6.5rem 10.5rem; gap: 1rem; padding: .35rem 1rem; font-size: 10px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); border-bottom: 1px solid var(--line); }
.cols span:nth-child(2) { text-align: right; }
.tree, .tree ul { list-style: none; margin: 0; padding: 0; }
.tree ul { padding-left: 1.1rem; }
.tree > li + li { border-top: 1px solid var(--line); }
.row { display: grid; grid-template-columns: 1fr 6.5rem 10.5rem; gap: 1rem; align-items: start; padding: .45rem 1rem; }
summary.row { cursor: pointer; list-style: none; }
summary.row::-webkit-details-marker { display: none; }
summary.row:hover, .file .row:hover { background: var(--soft); }
.label { display: flex; align-items: flex-start; gap: .45rem; min-width: 0; }
.text { display: flex; flex-direction: column; min-width: 0; }
.icon { width: 15px; height: 15px; flex: none; margin-top: .2rem; }
.folder > details > summary .icon { fill: var(--folder); }
.file .icon { fill: none; stroke: var(--muted); stroke-width: 1.2; }
.chevron { width: .9rem; flex: none; margin-top: .05rem; color: var(--muted); }
.chevron::before { content: "›"; display: inline-block; transition: transform .15s; }
details[open] > summary .chevron::before { transform: rotate(90deg); }
.folder > details > summary .name { font-weight: 650; font-size: 13.5px; overflow-wrap: anywhere; }
.file .name { font-size: 13px; word-break: break-all; }
.desc { color: var(--muted); font-size: 13px; }
.facts { color: var(--muted); font-size: 12px; display: flex; flex-wrap: wrap; gap: 0 1rem; }
.size { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; font-size: 13px; }
.meta { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.folder .meta { font-size: 11.5px; }
.companion .row { padding-top: 0; }
.elbow { width: 15px; flex: none; text-align: center; color: var(--muted); }
.shared { margin: .1rem 1rem .5rem 2.5rem; padding: .5rem .75rem; background: var(--soft); border: 1px solid var(--line); border-radius: 6px; font-size: 12.5px; display: grid; gap: .15rem; }
.shared div { display: flex; gap: .5rem; }
.shared dt { color: var(--muted); flex: 0 0 8.5rem; }
.shared dd { margin: 0; }
.note { color: var(--muted); font-size: 14px; padding: .75rem 1rem; margin: 0; border-top: 1px solid var(--line); }
.no-match { display: none; }
.tree [hidden] { display: none; }
footer { border-top: 1px solid var(--line); color: var(--muted); font-size: 12px; }
footer .wrap { padding: 1.25rem 1rem; display: flex; gap: 1.5rem; flex-wrap: wrap; justify-content: space-between; }
footer nav { display: flex; gap: 1.5rem; flex-wrap: wrap; }
@media (max-width: 720px) {
  header .wrap { grid-template-columns: minmax(0, 1fr) auto auto; gap: .35rem; }
  .brand { white-space: normal; }
  .mark { flex: none; }
  main.wrap { padding-top: 2rem; }
  .hero { display: block; }
  .stats { margin-top: 1.5rem; }
  .stats div:first-child { padding-left: 0; border-left: 0; }
  section.block { margin-top: 2.25rem; }
  .cols { display: none; }
  .row { grid-template-columns: 1fr auto; gap: .1rem .75rem; padding: .5rem .75rem; }
  .row .label { grid-column: 1 / -1; }
  .row .size { text-align: left; padding-left: 1.5rem; color: var(--muted); }
  .folder > details > summary .size { padding-left: 2.35rem; }
  .meta { text-align: right; max-width: 11rem; }
  .tree ul { padding-left: .6rem; }
  .shared { margin-left: .75rem; margin-right: .75rem; }
  .shared div { flex-direction: column; gap: 0; }
  .shared dt { flex: none; }
}
</style>
</head>
<body>
<header><div class="wrap">
<a class="brand" href="/"><span class="mark" aria-hidden="true">D</span>Diana TNBC data</a>
<button class="theme-toggle" type="button" hidden>
<span data-icon="system">${ICON_SYSTEM}</span>
<span data-icon="light">${ICON_SUN}</span>
<span data-icon="dark">${ICON_MOON}</span>
</button>
<div class="account">${account}</div>
</div></header>
<main class="wrap">
${crumbs}
<div class="hero">
<div>
<h1>${escapeHtml(title)}</h1>
${focused ? "" : `<p class="lede">This collection comes from Diana’s breast cancer care and follow-up research. It brings together lab sequencing deliveries, Diana Omics analysis outputs, and digital pathology slides.</p>`}
</div>
<dl class="stats"><div><dt>Files</dt><dd>${visible.length}</dd></div><div><dt>Size</dt><dd>${formatBytes(totalBytes) || "0 B"}</dd></div></dl>
</div>

<section class="download-guide" aria-labelledby="guide-title">
<h2 id="guide-title">Download guide</h2>
<p>${guide}</p>
${command ? `<details><summary>${command.startsWith("aws ") ? "Download this folder with AWS CLI" : "Download from the command line"}</summary><div class="panel"><div class="panel-bar"><span class="mono">Command</span><button type="button" data-copy="guide-code">Copy</button></div><pre id="guide-code">${escapeHtml(command)}</pre></div></details>` : ""}
</section>
<section class="block" aria-labelledby="files-title">
<div class="files-head">
<div><h2 id="files-title">Files</h2></div>
<div class="files-actions">
${folder?.[0] === "private" ? `<a class="button request-data" href="${escapeHtml(DATA_REQUEST_HREF)}">Request private data</a>` : ""}
<div class="tools"><button type="button" data-tree="open">Expand all</button><button type="button" data-tree="close">Collapse all</button></div>
</div>
</div>
${focused ? "" : `<nav aria-label="Data access"><ul class="source-links"><li><a href="#public-data">Public</a></li><li><a href="#private-data">Private</a></li></ul></nav>`}
<div class="browser">
<div class="toolbar"><input type="search" id="file-filter" placeholder="Search files and folders" aria-label="Search files and folders"></div>
<div class="cols" aria-hidden="true"><span>Name</span><span>Size</span><span>SHA-256 · modified</span></div>
<div id="file-tree">
${focused ? `<ul class="tree">${renderFolder(focused, 0, folder!, undefined, false)}</ul>` : `
<section id="public-data" aria-labelledby="public-title">
<div class="access-heading"><div><h3 id="public-title">Public</h3><p>${publicCount} · No account needed</p><p>Includes sequencing from Personalis, Natera, and single-cell research teams, processed results from Diana Omics, and reviewed H&amp;E slide copies from UCSF scans.</p></div></div>
<ul class="tree">${earlierTrees + publicTreeHtml}</ul>
</section>
<section id="private-data" aria-labelledby="private-title">
<div class="access-heading"><div><h3 id="private-title">Private</h3><p>Original scans and other restricted materials are shared with approved accounts.${privateEntries.length ? ` ${countLabel(privateEntries.length)} available to you.` : ""}</p></div>
<a class="button request-data" href="${escapeHtml(DATA_REQUEST_HREF)}">Request private data</a></div>
${privateTree$ ? `<ul class="tree">${privateTree$}</ul>` : ""}
${privateNote}
</section>`}
</div>
<p class="note no-match" id="no-match">No files match.</p>
</div>
${focused ? "" : `<nav class="archive-links" aria-label="Earlier downloads"><a href="/archive">Browse the earlier data catalog</a><ul>${earlierInputs}</ul></nav>`}
</section>
</main>
<footer><div class="wrap"><span class="mono">DIANA TNBC DATA</span><nav><a href="/index.json">index.json</a><a href="https://diana-tnbc.com">diana-tnbc.com</a></nav></div></footer>
<script>
(() => {
  const theme = document.querySelector(".theme-toggle");
  const root = document.documentElement;
  const modes = ["system", "light", "dark"];
  const names = { system: "System", light: "Light", dark: "Dark" };
  const nextMode = () => modes[(modes.indexOf(root.dataset.theme || "system") + 1) % modes.length];
  const syncTheme = () => {
    const active = root.dataset.theme || "system";
    theme.dataset.mode = active;
    const label = "Theme: " + names[active] + ". Switch to " + names[nextMode()];
    theme.setAttribute("aria-label", label);
    theme.title = label;
  };
  theme.addEventListener("click", () => {
    const selected = nextMode();
    if (selected === "system") delete root.dataset.theme;
    else root.dataset.theme = selected;
    try {
      if (selected === "system") localStorage.removeItem("diana-data-theme");
      else localStorage.setItem("diana-data-theme", selected);
    } catch {}
    syncTheme();
  });
  syncTheme();
  theme.hidden = false;
  const tree = document.getElementById("file-tree");
  const all = () => tree.querySelectorAll("details");
  const input = document.getElementById("file-filter");
  document.querySelectorAll("[data-tree]").forEach(button => button.addEventListener("click", () => {
    const open = button.dataset.tree === "open";
    all().forEach(details => { details.open = open; });
  }));
  document.querySelectorAll("[data-copy]").forEach(button => button.addEventListener("click", async () => {
    const text = document.getElementById(button.dataset.copy).textContent;
    try { await navigator.clipboard.writeText(text); button.textContent = "Copied"; }
    catch { button.textContent = "Select and copy"; }
    setTimeout(() => { button.textContent = "Copy"; }, 1500);
  }));
  const noMatch = document.getElementById("no-match");
  let priorOpen = null;
  input.addEventListener("input", () => {
    const query = input.value.trim().toLowerCase();
    const terms = query.split(/\\s+/).filter(Boolean);
    if (terms.length && !priorOpen) priorOpen = Array.from(all(), details => details.open);
    tree.querySelectorAll("li.file").forEach(item => {
      const group = item.closest(".tree > li.folder");
      const source = group?.querySelector(":scope > details > summary .name")?.textContent ?? "";
      const haystack = item.dataset.search + " " + source.toLowerCase();
      item.hidden = !terms.every(term => haystack.includes(term));
    });
    [...tree.querySelectorAll("li.folder")].reverse().forEach(folder => {
      const visibleFile = folder.querySelector("li.file:not([hidden])");
      folder.hidden = Boolean(query) && !visibleFile;
      if (query && !folder.hidden) folder.querySelector(":scope > details").open = true;
    });
    if (!query && priorOpen) {
      all().forEach((details, i) => { details.open = priorOpen[i]; });
      priorOpen = null;
    }
    noMatch.style.display = query && !tree.querySelector("li.file:not([hidden])") ? "block" : "none";
  });
})();
</script>
</body>
</html>
`;
}
