export { wikiChatCopy } from "./chat-copy.ts";
// Types only: a value import would pull the chunk library (and SHA-256) into
// every consumer of this module, the reader's first-paint graph included.
import type { ChunkEntry, PageRow, Section as ManifestChunkSection } from "./manifest-chunks.ts";
export interface FileNode {
  name: string;
  slug: string;
  type: "file" | "directory" | "pdf";
  badge?: string;
  truncated?: boolean;
  pdfPath?: string;
  children?: FileNode[];
}

export { formatFileLabel } from "./file-labels.ts";

export type CompactFileNode =
  | ["d", string, CompactFileNode[], (string | null)?, string?]
  | ["f", string, string?]
  | ["p", string, string?];

export type WikiScope = "public" | "session";

export const WIKI_SESSION_CACHE_VERSION = "v1";
export const WIKI_MANIFEST_SCHEMA_VERSION = 1 as const;

/**
 * Content-addressed reads (P11). A page or file request may carry
 * `?v=<contentHash>` (for a page batch, one hash per slug, comma separated
 * and in the same order). When the server finds that `v` is exactly what the
 * requester may read right now, it answers with the long private cache and
 * marks the response with `X-Wiki-Version: match`; any other answer is the
 * unversioned one. The URL changes whenever the content does, so a cached
 * response is never stale, and sign-out clears the HTTP cache.
 */
export const WIKI_VERSION_PARAM = "v";
export const WIKI_VERSION_HEADER = "X-Wiki-Version";
export const VERSIONED_PRIVATE_CACHE_CONTROL = "private, max-age=31536000, immutable";

/** `url` with `v` set, or unchanged when there is no usable hash. */
export function withContentVersion(url: string, contentHash: string | null | undefined) {
  if (!contentHash) return url;
  const hashIndex = url.indexOf("#");
  const base = hashIndex === -1 ? url : url.slice(0, hashIndex);
  const fragment = hashIndex === -1 ? "" : url.slice(hashIndex);
  if (/[?&]v=/.test(base)) return url;
  return `${base}${base.includes("?") ? "&" : "?"}${WIKI_VERSION_PARAM}=${encodeURIComponent(contentHash)}${fragment}`;
}

// Keep the current and N-1 reader generations together. A schema bump must
// advance both the reader namespace and schema version, and carry the former
// current generation into `previous`. The Vite build validates this contract
// before injecting the same versions into the synchronous first-frame boot.
// reader-v5 (W1): chunked manifest sync. New tables (manifestChunk, treeDir),
// an origin column on pageIndex/assetIndex, siteState.overlayHash, and the
// v2.ManifestChunksApplied event; v1.ManifestApplied also clears the chunk
// tables. Every reader resyncs once, cold, when this bundle first loads.
export const WIKI_READER_CACHE_GENERATIONS = {
  current: {
    cacheVersion: "reader-v5",
    schemaVersion: 5,
  },
  previous: {
    cacheVersion: "reader-v4",
    schemaVersion: 4,
  },
} as const;

export const WIKI_READER_CACHE_VERSION =
  WIKI_READER_CACHE_GENERATIONS.current.cacheVersion;
export const WIKI_READER_SCHEMA_VERSION =
  WIKI_READER_CACHE_GENERATIONS.current.schemaVersion;
export const WIKI_PREVIOUS_READER_CACHE_VERSION =
  WIKI_READER_CACHE_GENERATIONS.previous.cacheVersion;

export function assertWikiReaderCacheGenerations() {
  const versionNumber = (value: string) => {
    const match = /^reader-v(\d+)$/.exec(value);
    if (!match) {
      throw new Error(`Invalid wiki reader cache version: ${value}`);
    }
    return Number(match[1]);
  };
  const currentReader = versionNumber(
    WIKI_READER_CACHE_GENERATIONS.current.cacheVersion,
  );
  const previousReader = versionNumber(
    WIKI_READER_CACHE_GENERATIONS.previous.cacheVersion,
  );
  if (
    currentReader !== WIKI_READER_CACHE_GENERATIONS.current.schemaVersion ||
    previousReader !== WIKI_READER_CACHE_GENERATIONS.previous.schemaVersion ||
    previousReader !== currentReader - 1
  ) {
    throw new Error(
      "Wiki reader current/previous cache and schema generations must advance together",
    );
  }
}

export interface WikiManifestPage {
  slug: string;
  title: string;
  tags: string[];
  description: string | null;
  contentHash: string | null;
  sensitive: boolean;
  size: number;
}

export interface WikiManifestAsset {
  kind: "pdf" | "file";
  path: string;
  contentHash: string | null;
  size: number | null;
}

/**
 * Manifests list every readable asset so markdown images and PDF links can use
 * content-addressed URLs (P11), but only PDFs are browsable: file assets
 * (images, data files) stay out of the file tree, the command palette and a
 * page's related attachments, as they did before they were listed.
 */
export function isListedManifestAsset(asset: Pick<WikiManifestAsset, "kind" | "path">) {
  return asset.kind === "pdf";
}

/**
 * Which assets the global (public snapshot) manifest lists: listed assets
 * only, so PDFs. Images used to be listed for their content hashes (P11);
 * those now travel with each page body (`WikiPageRecord.assetHashes`), and an
 * image-only publish no longer changes the manifest. The builder, the delta
 * patcher and publish readiness all use this one predicate.
 */
export function isGlobalManifestAsset(asset: Pick<WikiManifestAsset, "kind" | "path">) {
  return asset.kind === "pdf";
}

/**
 * The version a reader keys a page body by: its content hash, plus the page's
 * asset version when the page's images have changed since it was published
 * (`WikiManifest.assetVersions`, `WikiPageRecord.assetsVersion`). A body URL
 * names it (`?v=`), so an image change moves that URL as a content change does.
 */
export function readerContentVersion(contentHash: string | null | undefined, assetsVersion?: string | null) {
  if (!contentHash) return contentHash ?? null;
  return assetsVersion ? `${contentHash}.${assetsVersion}` : contentHash;
}

const VERSIONED_FILE_EXTENSION = /\.(?:avif|gif|jpe?g|png|svg|webp)$/i;

/**
 * Which file assets get content-addressed URLs: images, the files markdown
 * renders inline. Public images' hashes travel with page bodies; a signed-in
 * manifest lists the reader's restricted images. Data files stay unversioned.
 */
export { isPrivateAssetStorageUrl } from "./private-assets.ts";

export function isManifestFileAssetPath(path: string) {
  return VERSIONED_FILE_EXTENSION.test(path);
}

export interface WikiManifest {
  schemaVersion: typeof WIKI_MANIFEST_SCHEMA_VERSION;
  siteSlug: string;
  manifestHash: string;
  generatedAt: string;
  scope: WikiScope;
  compactTree: CompactFileNode[];
  pages: WikiManifestPage[];
  assets: WikiManifestAsset[];
  /**
   * `[slug, assetsVersion]` for listed pages whose images changed after the
   * page itself was published, sorted by slug. Absent when empty, so a
   * manifest without image changes hashes as it did before this field.
   */
  assetVersions?: Array<[string, string]>;
}

/** The hashed part of a manifest. `assetVersions` joins only when present. */
export function wikiManifestCore(manifest: Pick<WikiManifest, "schemaVersion" | "siteSlug" | "scope" | "compactTree" | "pages" | "assets" | "assetVersions">) {
  const { schemaVersion, siteSlug, scope, compactTree, pages, assets, assetVersions } = manifest;
  return { schemaVersion, siteSlug, scope, compactTree, pages, assets, ...(assetVersions?.length ? { assetVersions } : {}) };
}

export type WikiManifestValidation =
  | { status: "unchanged"; partial: boolean }
  | { status: "modified"; manifest: WikiManifest; partial: boolean };

/**
 * W1 chunked manifest (`wireFormat: "root-v1"`): a small root that lists, per
 * section, the content-addressed chunks holding its rows. Types only here:
 * the chunk library (`./manifest-chunks.ts`) stays out of the reader's eager
 * graph, and only `fetchManifestChunks` loads it (to verify bodies, D9).
 */
export type WikiManifestRootSection = { depth: 1; entries: ChunkEntry[] };
/** A session root's per-user overlay: rows inline, or `unchanged` when `overlayHave` matched. */
export type WikiManifestRootOverlay =
  | { hash: string; unchanged: true }
  | { hash: string; unchanged?: false; pages: PageRow[]; assets: WikiManifestOverlayAssetRow[] };
/** Overlay assets: listed PDFs plus the reader's restricted images (`file`). */
export type WikiManifestOverlayAssetRow = [kind: "pdf" | "file", path: string, contentHash: string | null, size: number | null];
export interface WikiManifestRoot {
  wireFormat: "root-v1";
  schemaVersion: number;
  siteSlug: string;
  scope: WikiScope;
  /** Public: the root hash. Session: a hash of the root hash and the overlay hash. */
  manifestHash: string;
  generatedAt: string;
  rootVersion: 1;
  ruleId: number;
  sections: Record<ManifestChunkSection, WikiManifestRootSection>;
  /** Session scope only; null for a public root. */
  overlay: WikiManifestRootOverlay | null;
}

/** `validateManifestRoot`: a legacy answer (older server, site not on v3, publish in progress) or a root. */
export type WikiManifestRootValidation =
  | WikiManifestValidation
  | { status: "root"; root: WikiManifestRoot; partial: boolean; bytes: number };

/** One fetched chunk, after hash verification (D9). */
export type WikiManifestChunkResult =
  | { hash: string; status: "ok"; body: string; bytes: number }
  | { hash: string; status: "missing" }
  | { hash: string; status: "mismatch" };

export type FetchManifestChunksResult = {
  chunks: WikiManifestChunkResult[];
  /** HTTP requests made and response bytes received (decoded), for telemetry. */
  requests: number;
  bytes: number;
};

/** Single-chunk requests run this many at a time; more chunks use the batch endpoint. */
export const MANIFEST_CHUNK_PARALLEL = 8;
/** The batch endpoint's limit (`?ids=`), and the cold-start commit batch size. */
export const MANIFEST_CHUNK_BATCH = 32;

export interface WikiSessionIdentity {
  siteSlug: string;
  scope: WikiScope;
  authenticated: boolean;
  cacheKey: string;
  cacheVersion: string;
  userHash: string | null;
}

export function makePublicWikiSessionIdentity(
  siteSlug: string,
  partition?: string,
): WikiSessionIdentity {
  return {
    siteSlug,
    scope: "public",
    authenticated: false,
    cacheVersion: WIKI_SESSION_CACHE_VERSION,
    cacheKey: `${siteSlug}:public:${WIKI_SESSION_CACHE_VERSION}${partition ? `:${partition}` : ""}`,
    userHash: null,
  };
}

export interface WikiPageRecord {
  slug: string;
  title: string;
  description?: string | null;
  content: string;
  tags: string[];
  contentHash: string | null;
  sensitive: boolean;
  size: number;
  /** Content hashes of the public images this page references, by stored
   * path, for content-addressed image URLs (P11). Absent from older servers. */
  assetHashes?: Record<string, string>;
  /** The page's current asset version (see `WikiManifest.assetVersions`). */
  assetsVersion?: string | null;
}

export interface WikiUnavailablePage {
  slug: string;
  title: string;
  tags: string[];
  description: string | null;
  contentHash: string | null;
  sensitive: true;
  size: number;
  reason: "sensitive-unavailable";
}

export interface WikiPageBatch {
  siteSlug: string;
  generatedAt: string;
  scope: WikiScope;
  pages: WikiPageRecord[];
  unavailable?: WikiUnavailablePage[];
  isDone: boolean;
  continueCursor: string | null;
}

export type ContentReconciliation =
  | { status: "missing" }
  | { status: "fresh"; contentHash: string | null }
  | { status: "stale"; localHash: string | null; remoteHash: string | null };

export type WikiContentClientOptions = {
  baseUrl?: string;
  credentials?: RequestCredentials;
  scope?: WikiScope;
  fetch?: typeof fetch;
  cache?: RequestCache;
  requestTimeoutMs?: number;
};

export type FetchPagesOptions = {
  signal?: AbortSignal;
  onProgress?: (receivedBytes: number) => void;
  cursor?: string | null;
  limit?: number;
  slugs?: string[];
  /**
   * The content hash the caller expects for each slug, in order. Sent as
   * `?v=` only when every slug has one, and the request may then be answered
   * from the HTTP cache (the URL is content-addressed).
   */
  versions?: (string | null | undefined)[];
};

function childSlug(parentSlug: string, name: string) {
  return parentSlug ? `${parentSlug}/${name}` : name;
}

function defaultPdfPath(parentSlug: string, name: string) {
  return `${childSlug(parentSlug, name)}.pdf`;
}

function splitSlug(slug: string) {
  return slug.split("/").filter(Boolean);
}

const HIDDEN_FILE_TREE_ROOT_DIRECTORIES = new Set(["diagnostics"]);
const HIDDEN_FILE_TREE_DIRECTORIES = new Set(["images"]);
const HIDDEN_FILE_TREE_FILENAMES = new Set(["package.json"]);
const NAVIGABLE_FILE_TREE_ASSET_EXTENSIONS = new Set([".pdf"]);

export function isHiddenFileTreePath(path: string): boolean {
  const segments = splitSlug(path);
  if (HIDDEN_FILE_TREE_ROOT_DIRECTORIES.has((segments[0] ?? "").toLowerCase())) {
    return true;
  }

  return segments.some((segment) => {
    const lower = segment.toLowerCase();
    return (
      HIDDEN_FILE_TREE_DIRECTORIES.has(lower) ||
      HIDDEN_FILE_TREE_FILENAMES.has(lower) ||
      lower === "tsconfig" ||
      lower.startsWith("tsconfig.")
    );
  });
}

export function isHiddenFileTreeAssetPath(path: string): boolean {
  // A PDF is a reader document even inside an otherwise hidden asset or
  // diagnostics folder. The manifest already applies its access rules.
  const lower = path.toLowerCase();
  return !Array.from(NAVIGABLE_FILE_TREE_ASSET_EXTENSIONS).some((extension) =>
    lower.endsWith(extension),
  );
}

function relativeSlug(fromSlug: string, toSlug: string) {
  const from = splitSlug(fromSlug);
  const to = splitSlug(toSlug);
  let common = 0;

  while (common < from.length && common < to.length && from[common] === to[common]) {
    common += 1;
  }

  const up = Array.from({ length: from.length - common }, () => "..");
  const down = to.slice(common);
  return [...up, ...down].join("/") || ".";
}

function resolveRelativeSlug(fromSlug: string, override: string) {
  const segments = splitSlug(fromSlug);
  for (const part of override.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      segments.pop();
    } else {
      segments.push(part);
    }
  }
  return segments.join("/");
}

function compactPathOverride(
  parentSlug: string,
  name: string,
  slug: string,
  expectedSlug = childSlug(parentSlug, name),
) {
  if (slug === expectedSlug) return undefined;

  const relative = relativeSlug(parentSlug, slug);
  const safeRelative =
    relative.includes("/") && !relative.startsWith("../") ? `./${relative}` : relative;

  return safeRelative.length < slug.length ? safeRelative : slug;
}

function expandPathOverride(
  parentSlug: string,
  name: string,
  override?: string,
  defaultSlug = childSlug(parentSlug, name),
) {
  if (!override) return defaultSlug;
  if (
    override === "." ||
    override === ".." ||
    override.startsWith("../") ||
    override.startsWith("./")
  ) {
    return resolveRelativeSlug(parentSlug, override);
  }
  return override.includes("/") ? override : childSlug(parentSlug, override);
}

export function compactFileTree(nodes: FileNode[], parentSlug = ""): CompactFileNode[] {
  return nodes.map((node) => {
    if (node.type === "directory") {
      const compactChildren = compactFileTree(node.children ?? [], node.slug);
      const badge = node.badge ?? null;
      const slugOverride = compactPathOverride(parentSlug, node.name, node.slug);

      if (slugOverride) return ["d", node.name, compactChildren, badge, slugOverride];
      if (badge) return ["d", node.name, compactChildren, badge];
      return ["d", node.name, compactChildren];
    }

    if (node.type === "pdf") {
      const pdfPath = node.pdfPath ?? node.slug;
      const expectedPdfPath = defaultPdfPath(parentSlug, node.name);
      const pdfPathOverride = compactPathOverride(
        parentSlug,
        node.name,
        pdfPath,
        expectedPdfPath,
      );
      return pdfPath === expectedPdfPath
        ? ["p", node.name]
        : ["p", node.name, pdfPathOverride];
    }

    const expectedSlug = childSlug(parentSlug, node.name);
    const slugOverride = compactPathOverride(parentSlug, node.name, node.slug);
    return node.slug === expectedSlug ? ["f", node.name] : ["f", node.name, slugOverride];
  });
}

export function expandCompactFileTree(nodes: CompactFileNode[], parentSlug = ""): FileNode[] {
  return nodes.map((node) => {
    const [type, name] = node;

    if (type === "d") {
      const children = node[2];
      const badge = node[3] ?? undefined;
      const slug = expandPathOverride(parentSlug, name, node[4]);
      return {
        name,
        slug,
        type: "directory",
        ...(badge ? { badge } : {}),
        children: expandCompactFileTree(children, slug),
      };
    }

    if (type === "p") {
      const pdfPath = expandPathOverride(
        parentSlug,
        name,
        node[2],
        defaultPdfPath(parentSlug, name),
      );
      return { name, slug: pdfPath, type: "pdf", pdfPath };
    }

    const slug = expandPathOverride(parentSlug, name, node[2]);
    return { name, slug, type: "file" };
  });
}

export function flattenFileTree(nodes: FileNode[]): FileNode[] {
  const out: FileNode[] = [];
  const visit = (node: FileNode) => {
    out.push(node);
    for (const child of node.children ?? []) visit(child);
  };
  for (const node of nodes) visit(node);
  return out;
}

export function buildFileTreeFromManifest(
  pages: Array<Pick<WikiManifestPage, "slug">>,
  assets: Array<Pick<WikiManifestAsset, "kind" | "path">> = [],
): FileNode[] {
  const root: FileNode[] = [];

  for (const page of pages) {
    if (isHiddenFileTreePath(page.slug)) continue;
    insertFileNode(root, splitSlug(page.slug), "file");
  }
  for (const asset of assets) {
    if (isHiddenFileTreeAssetPath(asset.path)) continue;
    const segments = splitSlug(asset.path);
    if (segments.length === 0) continue;

    if (asset.kind === "pdf" || asset.path.toLowerCase().endsWith(".pdf")) {
      const name = segments[segments.length - 1]!.replace(/\.pdf$/i, "");
      insertFileNode(
        root,
        [...segments.slice(0, -1), name],
        "pdf",
        asset.path,
      );
    } else {
      insertFileNode(root, segments, "file");
    }
  }

  sortFileTree(root);
  return root;
}

export function buildCompactTreeFromManifest(
  pages: Array<Pick<WikiManifestPage, "slug">>,
  assets: Array<Pick<WikiManifestAsset, "kind" | "path">> = [],
): CompactFileNode[] {
  return compactFileTree(buildFileTreeFromManifest(pages, assets));
}

function weekNumberFromName(name: string) {
  return /^week-(\d+)(?:\b|-)/i.exec(name)?.[1];
}

export function compareFileTreeNodes(
  a: Pick<FileNode, "name" | "type">,
  b: Pick<FileNode, "name" | "type">,
) {
  if (a.type === "directory" && b.type !== "directory") return -1;
  if (a.type !== "directory" && b.type === "directory") return 1;

  const aWeek = weekNumberFromName(a.name);
  const bWeek = weekNumberFromName(b.name);
  if (aWeek && bWeek) return Number(bWeek) - Number(aWeek);
  if (aWeek) return -1;
  if (bWeek) return 1;

  return a.name.localeCompare(b.name);
}

function isArchivedDirectory(node: Pick<FileNode, "name" | "type">) {
  return node.type === "directory" && node.name === "archived";
}

function isUpdatesDirectory(slug: string) {
  return slug === "wiki/updates";
}

function compareFileTreeNodesForParent(
  a: Pick<FileNode, "name" | "type">,
  b: Pick<FileNode, "name" | "type">,
  parentSlug: string,
) {
  if (isUpdatesDirectory(parentSlug)) {
    return compareFileTreeNodes(a, b);
  }
  if (a.name === "index" && b.name !== "index") return -1;
  if (b.name === "index" && a.name !== "index") return 1;
  if (isArchivedDirectory(a) && !isArchivedDirectory(b)) return 1;
  if (isArchivedDirectory(b) && !isArchivedDirectory(a)) return -1;
  return a.name.localeCompare(b.name);
}

function insertFileNode(
  nodes: FileNode[],
  segments: string[],
  type: "file" | "pdf",
  pdfPath?: string,
  parentSlug = "",
) {
  if (segments.length === 0) return;
  const [name, ...rest] = segments;
  const slug = parentSlug ? `${parentSlug}/${name}` : name;

  if (rest.length === 0) {
    const existing = nodes.find((node) => node.name === name && node.type === type)
      ?? nodes.find((node) => node.name === name && node.type === "directory");
    const nextNode: FileNode =
      type === "pdf"
        ? { name, slug: pdfPath ?? slug, type: "pdf", pdfPath: pdfPath ?? slug }
        : { name, slug, type: "file" };

    if (!existing) {
      nodes.push(nextNode);
      return;
    }

    if (existing.type === "directory") {
      existing.children = existing.children ?? [];
      existing.children.unshift(nextNode);
      return;
    }

    Object.assign(existing, nextNode);
    return;
  }

  let directory = nodes.find(
    (node) => node.name === name && node.type === "directory",
  );
  if (!directory) {
    directory = { name, slug, type: "directory", children: [] };
    nodes.push(directory);
  }
  directory.children = directory.children ?? [];
  insertFileNode(directory.children, rest, type, pdfPath, slug);
}

function sortFileTree(nodes: FileNode[], parentSlug = "") {
  nodes.sort((a, b) => compareFileTreeNodesForParent(a, b, parentSlug));
  for (const node of nodes) sortFileTree(node.children ?? [], node.slug);
}

type CollectionPart = "markdown" | "analysis" | "pdf";

function getCollectionPart(
  node: FileNode,
): { baseName: string; part: CollectionPart } | null {
  if (node.type === "pdf") return { baseName: node.name, part: "pdf" };
  if (node.type !== "file") return null;
  if (node.name.endsWith("-analysis")) {
    return { baseName: node.name.replace(/-analysis$/, ""), part: "analysis" };
  }
  if (node.name.endsWith("-overview")) {
    return { baseName: node.name.replace(/-overview$/, ""), part: "analysis" };
  }
  return { baseName: node.name, part: "markdown" };
}

function getCollectionChildName(node: FileNode, part: CollectionPart): string {
  if (part === "pdf") return "PDF";
  if (part === "markdown") return "Markdown";
  if (node.name.endsWith("-overview")) return "Overview";
  return "Analysis";
}

function groupPaperCollections(nodes: FileNode[]): FileNode[] {
  const groups = new Map<string, Partial<Record<CollectionPart, FileNode[]>>>();

  for (const node of nodes) {
    const collectionPart = getCollectionPart(node);
    if (!collectionPart) continue;

    const group = groups.get(collectionPart.baseName) ?? {};
    const partNodes = group[collectionPart.part] ?? [];
    partNodes.push(node);
    group[collectionPart.part] = partNodes;
    groups.set(collectionPart.baseName, group);
  }

  const groupedNodes = new Set<FileNode>();
  const collectionNodes: FileNode[] = [];

  for (const [baseName, group] of groups) {
    if (!group.markdown?.length || !group.analysis?.length || !group.pdf?.length) {
      continue;
    }

    const children = [
      ...group.pdf.map((node) => ({ node, part: "pdf" as const })),
      ...group.analysis.map((node) => ({ node, part: "analysis" as const })),
      ...group.markdown.map((node) => ({ node, part: "markdown" as const })),
    ].map(({ node, part }) => {
      groupedNodes.add(node);
      return {
        ...node,
        name: getCollectionChildName(node, part),
      };
    });
    const firstChild = children[0];
    const parentSlug = firstChild.slug.includes("/")
      ? firstChild.slug.split("/").slice(0, -1).join("/")
      : "";

    collectionNodes.push({
      name: baseName,
      slug: parentSlug
        ? `${parentSlug}/${baseName}__paper-set`
        : `${baseName}__paper-set`,
      type: "directory",
      badge: "PDF set",
      children,
    });
  }

  if (collectionNodes.length === 0) return nodes;
  return [...nodes.filter((node) => !groupedNodes.has(node)), ...collectionNodes];
}

function groupPaperCollectionsDeep(nodes: FileNode[]): FileNode[] {
  const withGroupedChildren = nodes.map((node) => {
    if (!node.children) return node;
    return {
      ...node,
      children: groupPaperCollectionsDeep(node.children),
    };
  });

  return groupPaperCollections(withGroupedChildren);
}

type MeetingNotePart = "overview" | "formatted" | "raw";

function getMeetingNotePart(
  node: FileNode,
): { baseName: string; part: MeetingNotePart } | null {
  if (node.type !== "file") return null;

  if (node.name.endsWith("-transcript-formatted")) {
    return {
      baseName: node.name.replace(/-transcript-formatted$/, ""),
      part: "formatted",
    };
  }
  if (node.name.endsWith("-overview")) {
    return { baseName: node.name.replace(/-overview$/, ""), part: "overview" };
  }
  if (node.name.endsWith("-formatted")) {
    return { baseName: node.name.replace(/-formatted$/, ""), part: "formatted" };
  }
  if (node.name.endsWith("-raw")) {
    return { baseName: node.name.replace(/-raw$/, ""), part: "raw" };
  }

  return null;
}

function getMeetingNoteChildName(part: MeetingNotePart): string {
  if (part === "overview") return "Overview";
  if (part === "formatted") return "Formatted";
  return "Raw";
}

function groupMeetingNoteSets(nodes: FileNode[]): FileNode[] {
  const groups = new Map<string, Partial<Record<MeetingNotePart, FileNode[]>>>();

  for (const node of nodes) {
    const meetingNotePart = getMeetingNotePart(node);
    if (!meetingNotePart) continue;

    const group = groups.get(meetingNotePart.baseName) ?? {};
    const partNodes = group[meetingNotePart.part] ?? [];
    partNodes.push(node);
    group[meetingNotePart.part] = partNodes;
    groups.set(meetingNotePart.baseName, group);
  }

  const groupedNodes = new Set<FileNode>();
  const collectionNodes: FileNode[] = [];

  for (const [baseName, group] of groups) {
    if (!group.overview?.length || !group.formatted?.length || !group.raw?.length) {
      continue;
    }

    const children = [
      ...group.overview.map((node) => ({ node, part: "overview" as const })),
      ...group.formatted.map((node) => ({ node, part: "formatted" as const })),
      ...group.raw.map((node) => ({ node, part: "raw" as const })),
    ].map(({ node, part }) => {
      groupedNodes.add(node);
      return {
        ...node,
        name: getMeetingNoteChildName(part),
      };
    });
    const firstChild = children[0];
    const parentSlug = firstChild.slug.includes("/")
      ? firstChild.slug.split("/").slice(0, -1).join("/")
      : "";

    collectionNodes.push({
      name: baseName,
      slug: parentSlug
        ? `${parentSlug}/${baseName}__meeting-set`
        : `${baseName}__meeting-set`,
      type: "directory",
      badge: "Notes set",
      children,
    });
  }

  if (collectionNodes.length === 0) return nodes;
  return [...nodes.filter((node) => !groupedNodes.has(node)), ...collectionNodes];
}

function groupMeetingNoteSetsDeep(nodes: FileNode[]): FileNode[] {
  const withGroupedChildren = nodes.map((node) => {
    if (!node.children) return node;
    return {
      ...node,
      children: groupMeetingNoteSetsDeep(node.children),
    };
  });

  return groupMeetingNoteSets(withGroupedChildren);
}

export function groupFileTreeCollectionsDeep(nodes: FileNode[]): FileNode[] {
  return groupPaperCollectionsDeep(groupMeetingNoteSetsDeep(nodes));
}

export function sortTree(nodes: FileNode[], parentSlug = "") {
  nodes.sort((a, b) => {
    if (isUpdatesDirectory(parentSlug)) {
      return compareFileTreeNodes(a, b);
    }
    if (a.name === "index" && b.name !== "index") return -1;
    if (b.name === "index" && a.name !== "index") return 1;
    if (isArchivedDirectory(a) && !isArchivedDirectory(b)) return 1;
    if (isArchivedDirectory(b) && !isArchivedDirectory(a)) return -1;
    return a.name.localeCompare(b.name);
  });
  for (const node of nodes) {
    if (node.children) sortTree(node.children, node.slug);
  }
}

export function transformFileTreeForSidebar(nodes: FileNode[]): FileNode[] {
  const transformed = groupFileTreeCollectionsDeep(nodes);
  sortTree(transformed);
  return transformed;
}

export function reconcilePageContent(
  local: { contentHash?: string | null } | null | undefined,
  remote: { contentHash?: string | null } | null | undefined,
): ContentReconciliation {
  if (!local) return { status: "missing" };
  const localHash = local.contentHash ?? null;
  const remoteHash = remote?.contentHash ?? null;
  return localHash === remoteHash
    ? { status: "fresh", contentHash: remoteHash }
    : { status: "stale", localHash, remoteHash };
}

export function makeWikiStoreId({
  siteSlug,
  scope,
  origin,
  cacheKey = "anonymous",
  readerCacheVersion = WIKI_READER_CACHE_VERSION,
}: {
  siteSlug: string;
  scope: WikiScope;
  origin: string;
  cacheKey?: string;
  readerCacheVersion?: string;
}) {
  const safeReaderCacheVersion = readerCacheVersion.replace(/[^A-Za-z0-9_-]/g, "_");
  const safeSiteSlug = siteSlug.replace(/[^A-Za-z0-9_-]/g, "_");
  const safeOrigin = origin.replace(/[^A-Za-z0-9_-]/g, "_");
  const safeCacheKey = cacheKey.replace(/[^A-Za-z0-9_-]/g, "_");
  return `wiki-vite-${safeReaderCacheVersion}-${safeSiteSlug}-${scope}-${safeOrigin}-${safeCacheKey}`;
}

function assertObject(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  return value;
}

function asNullableString(value: unknown, label: string): string | null {
  if (value == null) return null;
  return asString(value, label);
}

function asBoolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${label} must be a boolean`);
  return value;
}

function asNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label} must be a finite number`);
  }
  return value;
}

function asStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new Error(`${label} must be a string array`);
  }
  return value;
}

function asScope(value: unknown): WikiScope {
  if (value === "public" || value === "session") return value;
  throw new Error("scope must be public or session");
}

function parseManifestPage(value: unknown): WikiManifestPage {
  const object = assertObject(value, "manifest page");
  return {
    slug: asString(object.slug, "page.slug"),
    title: asString(object.title, "page.title"),
    tags: asStringArray(object.tags, "page.tags"),
    description: asNullableString(object.description, "page.description"),
    contentHash: asNullableString(object.contentHash, "page.contentHash"),
    sensitive: asBoolean(object.sensitive, "page.sensitive"),
    size: asNumber(object.size, "page.size"),
  };
}

function parseManifestAsset(value: unknown): WikiManifestAsset {
  const object = assertObject(value, "manifest asset");
  const kind = object.kind;
  if (kind !== "pdf" && kind !== "file") {
    throw new Error("asset.kind must be pdf or file");
  }
  return {
    kind,
    path: asString(object.path, "asset.path"),
    contentHash: asNullableString(object.contentHash, "asset.contentHash"),
    size: object.size == null ? null : asNumber(object.size, "asset.size"),
  };
}

function isCompactFileNode(value: unknown): value is CompactFileNode {
  if (!Array.isArray(value)) return false;
  const type = value[0];
  if (type === "d") {
    return (
      typeof value[1] === "string" &&
      Array.isArray(value[2]) &&
      value[2].every(isCompactFileNode)
    );
  }
  return (
    (type === "f" || type === "p") &&
    typeof value[1] === "string" &&
    (value[2] == null || typeof value[2] === "string")
  );
}

type WikiManifestWireObject = Record<string, unknown>;
type WikiManifestMigration = (
  manifest: WikiManifestWireObject,
) => WikiManifestWireObject;

const WIKI_MANIFEST_MIGRATIONS: Record<number, WikiManifestMigration> = {
  0: (manifest) => ({
    ...manifest,
    schemaVersion: 1,
  }),
};

function migrateWikiManifestWireObject(
  value: WikiManifestWireObject,
): WikiManifestWireObject {
  let manifest = value;
  let version =
    manifest.schemaVersion == null
      ? 0
      : asNumber(manifest.schemaVersion, "manifest.schemaVersion");

  if (!Number.isInteger(version) || version < 0) {
    throw new Error("manifest.schemaVersion must be a non-negative integer");
  }
  if (version > WIKI_MANIFEST_SCHEMA_VERSION) {
    throw new Error(`Unsupported manifest.schemaVersion: ${version}`);
  }

  while (version < WIKI_MANIFEST_SCHEMA_VERSION) {
    const migrate = WIKI_MANIFEST_MIGRATIONS[version];
    if (!migrate) {
      throw new Error(
        `No manifest migration registered for schemaVersion ${version}`,
      );
    }
    manifest = migrate(manifest);
    const nextVersion = asNumber(
      manifest.schemaVersion,
      "manifest.schemaVersion",
    );
    if (!Number.isInteger(nextVersion) || nextVersion <= version) {
      throw new Error(`Invalid manifest migration from schemaVersion ${version}`);
    }
    version = nextVersion;
  }

  return manifest;
}

export function parseWikiManifest(value: unknown): WikiManifest {
  const object = migrateWikiManifestWireObject(
    assertObject(value, "manifest"),
  );
  if (object.wireFormat != null && object.wireFormat !== "compact-v1") {
    throw new Error(`Unsupported manifest.wireFormat: ${object.wireFormat}`);
  }
  const schemaVersion = asNumber(
    object.schemaVersion,
    "manifest.schemaVersion",
  );
  if (schemaVersion !== WIKI_MANIFEST_SCHEMA_VERSION) {
    throw new Error(`Unsupported manifest.schemaVersion: ${schemaVersion}`);
  }
  const compactTree = object.compactTree;
  if (!Array.isArray(compactTree) || !compactTree.every(isCompactFileNode)) {
    throw new Error("manifest.compactTree must be a compact file tree");
  }
  const pages = object.pages;
  const assets = object.assets;
  if (!Array.isArray(pages)) throw new Error("manifest.pages must be an array");
  if (!Array.isArray(assets)) throw new Error("manifest.assets must be an array");

  const assetVersions = object.assetVersions;
  if (assetVersions != null && !(Array.isArray(assetVersions) && assetVersions.every(entry =>
    Array.isArray(entry) && entry.length === 2 && typeof entry[0] === "string" && typeof entry[1] === "string"))) {
    throw new Error("manifest.assetVersions must be [slug, version] pairs");
  }

  return {
    schemaVersion,
    siteSlug: asString(object.siteSlug, "manifest.siteSlug"),
    manifestHash: asString(object.manifestHash, "manifest.manifestHash"),
    generatedAt: asString(object.generatedAt, "manifest.generatedAt"),
    scope: asScope(object.scope),
    compactTree,
    pages: pages.map(page => parseManifestPage(object.wireFormat === "compact-v1" ? expandManifestRow(page, "page") : page)),
    assets: assets.map(asset => parseManifestAsset(object.wireFormat === "compact-v1" ? expandManifestRow(asset, "asset") : asset)),
    ...(assetVersions?.length ? { assetVersions: assetVersions as Array<[string, string]> } : {}),
  };
}

// Only the HTTP representation changes. The durable schema, tree and content
// validator stay identical, so old clients and saved manifests remain usable.
export function compactWikiManifest(manifest: WikiManifest) {
  return {
    ...manifest,
    wireFormat: "compact-v1" as const,
    pages: manifest.pages.map(p => [p.slug, p.title, p.tags, p.description, p.contentHash, p.sensitive, p.size]),
    assets: manifest.assets.map(a => [a.kind, a.path, a.contentHash, a.size]),
  };
}

function expandManifestRow(value: unknown, kind: "page" | "asset") {
  if (!Array.isArray(value) || value.length !== (kind === "page" ? 7 : 4)) {
    throw new Error(`Invalid compact manifest ${kind}`);
  }
  return kind === "page"
    ? { slug: value[0], title: value[1], tags: value[2], description: value[3], contentHash: value[4], sensitive: value[5], size: value[6] }
    : { kind: value[0], path: value[1], contentHash: value[2], size: value[3] };
}

/** The root wire version this client reads (= `MANIFEST_ROOT_VERSION` in manifest-chunks.ts; a test pins them together). */
export const WIKI_MANIFEST_ROOT_VERSION = 1 as const;
const MANIFEST_ROOT_SECTIONS = ["pages", "assets", "dirs"] as const;

function parseChunkEntries(value: unknown, label: string): ChunkEntry[] {
  if (!Array.isArray(value)) throw new Error(`${label} must be an array`);
  return value.map((entry) => {
    if (!Array.isArray(entry) || entry.length !== 4 || typeof entry[0] !== "string" || typeof entry[1] !== "string" || !entry[1] ||
        !Number.isInteger(entry[2]) || entry[2] < 0 || !Number.isInteger(entry[3]) || entry[3] < 0) {
      throw new Error(`${label} has an invalid chunk entry`);
    }
    return [entry[0], entry[1], entry[2], entry[3]] as ChunkEntry;
  });
}

function parseOverlayPageRow(value: unknown): PageRow {
  if (!Array.isArray(value) || (value.length !== 7 && value.length !== 8)) throw new Error("Invalid overlay page row");
  parseManifestPage(expandManifestRow(value.slice(0, 7), "page"));
  if (value.length === 8 && (typeof value[7] !== "string" || !value[7])) throw new Error("Invalid overlay page row");
  return value as PageRow;
}

function parseOverlayAssetRow(value: unknown): WikiManifestOverlayAssetRow {
  const asset = parseManifestAsset(expandManifestRow(value, "asset"));
  return [asset.kind, asset.path, asset.contentHash, asset.size];
}

/**
 * Parse a `wireFormat: "root-v1"` manifest root. Throws on anything this
 * client cannot apply, including a depth-2 section (decision D1: reserved in
 * the format, not built yet), so the caller falls back to the legacy manifest.
 * Entry order and chunk bodies are checked by the sync, against the library.
 */
export function parseManifestRoot(value: unknown): WikiManifestRoot {
  const object = assertObject(value, "manifest root");
  if (object.wireFormat !== "root-v1") throw new Error(`Unsupported manifest root wireFormat: ${String(object.wireFormat)}`);
  if (object.rootVersion !== WIKI_MANIFEST_ROOT_VERSION) throw new Error(`Unsupported manifest rootVersion: ${String(object.rootVersion)}`);
  const sectionsObject = assertObject(object.sections, "manifest root sections");
  const sections = {} as Record<ManifestChunkSection, WikiManifestRootSection>;
  for (const section of MANIFEST_ROOT_SECTIONS) {
    const value = assertObject(sectionsObject[section], `manifest root section ${section}`);
    if (value.depth !== 1) throw new Error(`Unsupported manifest root depth for ${section}: ${String(value.depth)}`);
    sections[section] = { depth: 1, entries: parseChunkEntries(value.entries, `manifest root ${section}`) };
  }
  const scope = asScope(object.scope);
  let overlay: WikiManifestRootOverlay | null = null;
  if (object.overlay != null) {
    const raw = assertObject(object.overlay, "manifest root overlay");
    const hash = asString(raw.hash, "overlay.hash");
    if (raw.unchanged === true) {
      overlay = { hash, unchanged: true };
    } else {
      if (!Array.isArray(raw.pages) || !Array.isArray(raw.assets)) throw new Error("manifest root overlay must list pages and assets");
      overlay = { hash, pages: raw.pages.map(parseOverlayPageRow), assets: raw.assets.map(parseOverlayAssetRow) };
    }
  }
  if (scope === "public" && overlay) throw new Error("A public manifest root has no overlay");
  const ruleId = asNumber(object.ruleId, "manifest root ruleId");
  return {
    wireFormat: "root-v1",
    schemaVersion: asNumber(object.schemaVersion, "manifest root schemaVersion"),
    siteSlug: asString(object.siteSlug, "manifest root siteSlug"),
    scope,
    manifestHash: asString(object.manifestHash, "manifest root manifestHash"),
    generatedAt: asString(object.generatedAt, "manifest root generatedAt"),
    rootVersion: WIKI_MANIFEST_ROOT_VERSION,
    ruleId,
    sections,
    overlay,
  };
}

export function parseWikiSessionIdentity(value: unknown): WikiSessionIdentity {
  const object = assertObject(value, "session identity");
  return {
    siteSlug: asString(object.siteSlug, "session.siteSlug"),
    scope: asScope(object.scope),
    authenticated: asBoolean(object.authenticated, "session.authenticated"),
    cacheKey: asString(object.cacheKey, "session.cacheKey"),
    cacheVersion: asString(object.cacheVersion, "session.cacheVersion"),
    userHash: asNullableString(object.userHash, "session.userHash"),
  };
}

function parsePageRecord(value: unknown): WikiPageRecord {
  const object = assertObject(value, "page record");
  return {
    slug: asString(object.slug, "page.slug"),
    title: asString(object.title, "page.title"),
    content: asString(object.content, "page.content"),
    ...(object.description === undefined ? {} : { description: asNullableString(object.description, "page.description") }),
    tags: asStringArray(object.tags, "page.tags"),
    contentHash: asNullableString(object.contentHash, "page.contentHash"),
    sensitive: asBoolean(object.sensitive, "page.sensitive"),
    size: asNumber(object.size, "page.size"),
    ...(object.assetHashes == null ? {} : { assetHashes: asStringRecord(object.assetHashes, "page.assetHashes") }),
    ...(object.assetsVersion == null ? {} : { assetsVersion: asString(object.assetsVersion, "page.assetsVersion") }),
  };
}

function asStringRecord(value: unknown, label: string): Record<string, string> {
  const object = assertObject(value, label);
  for (const entry of Object.values(object)) if (typeof entry !== "string") throw new Error(`${label} values must be strings`);
  return object as Record<string, string>;
}

function parseUnavailablePage(value: unknown): WikiUnavailablePage {
  const object = assertObject(value, "unavailable page");
  const reason = object.reason;
  if (reason !== "sensitive-unavailable") {
    throw new Error("unavailable.reason must be sensitive-unavailable");
  }
  return {
    slug: asString(object.slug, "unavailable.slug"),
    title: asString(object.title, "unavailable.title"),
    tags: asStringArray(object.tags, "unavailable.tags"),
    description: asNullableString(object.description, "unavailable.description"),
    contentHash: asNullableString(object.contentHash, "unavailable.contentHash"),
    sensitive: true,
    size: asNumber(object.size, "unavailable.size"),
    reason,
  };
}

export function parseWikiPageBatch(value: unknown): WikiPageBatch {
  const object = assertObject(value, "page batch");
  const pages = object.pages;
  const unavailable = object.unavailable;
  if (!Array.isArray(pages)) throw new Error("page batch pages must be an array");
  if (unavailable != null && !Array.isArray(unavailable)) {
    throw new Error("page batch unavailable must be an array");
  }
  return {
    siteSlug: asString(object.siteSlug, "pageBatch.siteSlug"),
    generatedAt: asString(object.generatedAt, "pageBatch.generatedAt"),
    scope: asScope(object.scope),
    pages: pages.map(parsePageRecord),
    ...(unavailable ? { unavailable: unavailable.map(parseUnavailablePage) } : {}),
    isDone: asBoolean(object.isDone, "pageBatch.isDone"),
    continueCursor: asNullableString(object.continueCursor, "pageBatch.continueCursor"),
  };
}

function urlWithParams(baseUrl: string, pathname: string, params: Record<string, string>) {
  const url =
    baseUrl.length > 0
      ? new URL(pathname, baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`)
      : new URL(pathname, "http://local.invalid");
  for (const [key, value] of Object.entries(params)) {
    if (value) url.searchParams.set(key, value);
  }
  return baseUrl.length > 0 ? url.toString() : `${url.pathname}${url.search}`;
}

async function fetchJson(
  fetchFn: typeof fetch,
  url: string,
  credentials: RequestCredentials,
  cache: RequestCache,
  requestTimeoutMs: number,
  signal?: AbortSignal,
  readBody: (response: Response) => Promise<unknown> = response => response.json(),
) {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    const response = await fetchFn(url, {
      cache,
      credentials,
      headers: { Accept: "application/json" },
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Wiki request failed: ${response.status} ${response.statusText}`);
    }
    // fetch resolves at the response headers. Keep the deadline and abort
    // handling active until the body finishes too, or startup can wait forever.
    return await readBody(response);
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`Wiki request timed out after ${requestTimeoutMs}ms`);
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

async function readWikiJson(response: Response, onProgress?: (receivedBytes: number) => void): Promise<unknown> {
  if (!onProgress || !response.body) return response.json();
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let received = 0;
  let lastReport = Number.NEGATIVE_INFINITY;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(decoder.decode(value, { stream: true }));
      received += value.byteLength;
      // A compressed response's Content-Length counts different bytes than
      // this decoded stream. Report bytes received, never a false percentage.
      if (performance.now() - lastReport >= 250) {
        onProgress(received);
        lastReport = performance.now();
      }
    }
    chunks.push(decoder.decode());
    onProgress(received);
    return JSON.parse(chunks.join(""));
  } finally {
    reader.releaseLock();
  }
}

/**
 * `?known=` tokens, by the manifest they were issued with. A manifest response
 * may carry `X-Wiki-Known: <token>`; sending it back as `?known=<token>` lets
 * the server answer 204 ("nothing this manifest depends on has changed")
 * without reading or deriving anything. Tokens are opaque, bound to one user,
 * scope and deployment, and only ever sent with the manifest hash they came
 * with. Memory only: a reload starts with one full check.
 */
const knownTokens = new Map<string, string>();
const KNOWN_TOKEN_LIMIT = 16;
const knownTokenKey = (url: string, manifestHash: string) => `${url}#${manifestHash}`;
export function rememberWikiManifestToken(url: string, manifestHash: string, token: string | null) {
  const key = knownTokenKey(url, manifestHash);
  knownTokens.delete(key);
  if (!token) return;
  knownTokens.set(key, token);
  while (knownTokens.size > KNOWN_TOKEN_LIMIT) knownTokens.delete(knownTokens.keys().next().value!);
}
export function knownWikiManifestToken(url: string, manifestHash: string | undefined) {
  return manifestHash ? knownTokens.get(knownTokenKey(url, manifestHash)) ?? null : null;
}

type ManifestValidationRequest = {
  fetchFn: typeof fetch;
  baseRequestUrl: string;
  credentials: RequestCredentials;
  cache: RequestCache;
  requestTimeoutMs: number;
  manifestHash?: string;
  onProgress?: (receivedBytes: number) => void;
  signal?: AbortSignal;
  /** Extra query parameters sent with this check only (`overlayHave`); never part of the `known` token key. */
  extraParams?: Record<string, string | undefined>;
};

async function fetchManifestValidation(request: ManifestValidationRequest & { acceptRoot: true }): Promise<WikiManifestRootValidation>;
async function fetchManifestValidation(request: ManifestValidationRequest & { acceptRoot?: false }): Promise<WikiManifestValidation>;
async function fetchManifestValidation({
  fetchFn, baseRequestUrl, credentials, cache, requestTimeoutMs, manifestHash, onProgress, signal, extraParams = {}, acceptRoot = false,
}: ManifestValidationRequest & { acceptRoot?: boolean }): Promise<WikiManifestRootValidation> {
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), requestTimeoutMs);
  const known = knownWikiManifestToken(baseRequestUrl, manifestHash);
  const params = [
    ...(known ? [`known=${encodeURIComponent(known)}`] : []),
    ...(manifestHash ? [`have=${encodeURIComponent(manifestHash)}`] : []),
    ...Object.entries(extraParams).flatMap(([key, value]) => value ? [`${key}=${encodeURIComponent(value)}`] : []),
  ].join("&");
  const url = params ? `${baseRequestUrl}${baseRequestUrl.includes("?") ? "&" : "?"}${params}` : baseRequestUrl;
  try {
    const response = await fetchFn(url, {
      cache,
      credentials,
      headers: {
        Accept: "application/json",
        ...(manifestHash ? { "If-None-Match": `W/"${manifestHash}"` } : {}),
      },
      signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
    });
    const partial = response.headers.get("x-wiki-manifest-partial") === "true";
    // 204 answers `known` or `have`: the held manifest is still exactly
    // current. It carries the token for the next check.
    if (response.status === 204 && manifestHash) {
      rememberWikiManifestToken(baseRequestUrl, manifestHash, response.headers.get("x-wiki-known"));
      return { status: "unchanged", partial: false };
    }
    if (response.status === 304) return { status: "unchanged", partial };
    if (!response.ok || response.status === 204) {
      throw new Error(`Wiki request failed: ${response.status} ${response.statusText}`);
    }
    let bytes = 0;
    const value = await readWikiJson(response, acceptRoot ? receivedBytes => { bytes = receivedBytes; onProgress?.(receivedBytes); } : onProgress);
    // A root-capable server answers `root-v1` only when the site has a current
    // root; anything else (an older server, a site on v2, a publish holding
    // the lease) is the legacy manifest, exactly as without `root=1`.
    const isRoot = acceptRoot && typeof value === "object" && value !== null && (value as { wireFormat?: unknown }).wireFormat === "root-v1";
    const parsed = isRoot ? parseManifestRoot(value) : parseWikiManifest(value);
    if (manifestHash) rememberWikiManifestToken(baseRequestUrl, manifestHash, null);
    rememberWikiManifestToken(baseRequestUrl, parsed.manifestHash, partial ? null : response.headers.get("x-wiki-known"));
    return "wireFormat" in parsed && parsed.wireFormat === "root-v1"
      ? { status: "root", root: parsed, partial, bytes }
      : { status: "modified", manifest: parsed as WikiManifest, partial };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`Wiki request timed out after ${requestTimeoutMs}ms`);
    }
    throw error;
  } finally {
    globalThis.clearTimeout(timeout);
  }
}

/** Run `tasks` with at most `limit` in flight; results in input order. */
async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** A chunk body as its exact bytes: a string, or rows a server re-serialized (JSON.stringify round-trips the canonical body). */
function chunkBodyText(body: unknown) {
  return typeof body === "string" ? body : JSON.stringify(body);
}

export function createWikiSessionClient({
  baseUrl = "", credentials = "same-origin", scope = "public",
  fetch: fetchFn = globalThis.fetch, cache = "no-cache", requestTimeoutMs = 15_000,
}: WikiContentClientOptions = {}) {
  return {
    async fetchSessionIdentity({ fallbackToPublic = false, profileStartup = false }: { fallbackToPublic?: boolean; profileStartup?: boolean } = {}) {
      const url = urlWithParams(baseUrl, "/api/wiki/session", {
        scope,
        ...(scope === "session" && fallbackToPublic ? { fallback: "public" } : {}),
        ...(profileStartup ? { profile: "1" } : {}),
      });
      return parseWikiSessionIdentity(
        await fetchJson(fetchFn, url, credentials, cache, requestTimeoutMs),
      );
    },
  };
}

export function createWikiContentClient({
  baseUrl = "",
  credentials = "same-origin",
  scope = "public",
  fetch: fetchFn = globalThis.fetch,
  cache = "no-cache",
  requestTimeoutMs = 15_000,
}: WikiContentClientOptions = {}) {
  return {
    ...createWikiSessionClient({ baseUrl, credentials, scope, fetch: fetchFn, cache, requestTimeoutMs }),
    async fetchManifest() {
      const url = urlWithParams(baseUrl, "/api/wiki/manifest", { scope, format: "compact-v1" });
      return parseWikiManifest(await fetchJson(fetchFn, url, credentials, cache, requestTimeoutMs));
    },
    async validateManifest(manifestHash?: string, onProgress?: (receivedBytes: number) => void, signal?: AbortSignal): Promise<WikiManifestValidation> {
      const url = urlWithParams(baseUrl, "/api/wiki/manifest", { scope, format: "compact-v1" });
      return fetchManifestValidation({ fetchFn, baseRequestUrl: url, credentials, cache, requestTimeoutMs, manifestHash, onProgress, signal });
    },
    /**
     * W1: the manifest check with `root=1`. A v3 site answers a small root
     * (`status: "root"`); anything else answers exactly as `validateManifest`
     * (204/304, or a legacy manifest). `overlayHave` lets a session root
     * elide an unchanged per-user overlay.
     */
    async validateManifestRoot(manifestHash?: string, { overlayHave, onProgress, signal }: { overlayHave?: string; onProgress?: (receivedBytes: number) => void; signal?: AbortSignal } = {}): Promise<WikiManifestRootValidation> {
      const url = urlWithParams(baseUrl, "/api/wiki/manifest", { scope, format: "compact-v1", root: "1" });
      return fetchManifestValidation({ fetchFn, baseRequestUrl: url, credentials, cache, requestTimeoutMs, manifestHash, onProgress, signal,
        extraParams: { overlayHave }, acceptRoot: true });
    },
    /**
     * Fetch chunk bodies by hash and verify each (D9). Up to
     * `MANIFEST_CHUNK_PARALLEL` hashes use the immutable per-chunk URL, all in
     * parallel, so the HTTP cache answers repeats; more use the NDJSON batch
     * endpoint, `MANIFEST_CHUNK_BATCH` per request. A 404 or a `missing` line
     * is `missing`; a body whose hash differs is `mismatch`. Other HTTP
     * failures throw.
     */
    async fetchManifestChunks(hashes: readonly string[], { signal }: { signal?: AbortSignal } = {}): Promise<FetchManifestChunksResult> {
      const unique = [...new Set(hashes)];
      // Loaded on first use, never in the reader's first-paint graph.
      const { verifyChunkBody } = await import("./manifest-chunks.ts");
      let requests = 0;
      let bytes = 0;
      const verified = async (hash: string, body: string): Promise<WikiManifestChunkResult> =>
        await verifyChunkBody(hash, body) ? { hash, status: "ok", body, bytes: body.length } : { hash, status: "mismatch" };
      const request = async (url: string, accept: string, requestCache: RequestCache) => {
        const controller = new AbortController();
        const timeout = globalThis.setTimeout(() => controller.abort(), requestTimeoutMs);
        try {
          requests++;
          const response = await fetchFn(url, { cache: requestCache, credentials, headers: { Accept: accept },
            signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal });
          if (response.status === 404) return null;
          if (!response.ok) throw new Error(`Wiki request failed: ${response.status} ${response.statusText}`);
          const text = await response.text();
          bytes += text.length;
          return text;
        } catch (error) {
          if (controller.signal.aborted) throw new Error(`Wiki request timed out after ${requestTimeoutMs}ms`);
          throw error;
        } finally {
          globalThis.clearTimeout(timeout);
        }
      };
      let results: WikiManifestChunkResult[];
      if (unique.length <= MANIFEST_CHUNK_PARALLEL) {
        // The URL names one immutable body: let the HTTP cache answer it.
        results = await mapLimited(unique, MANIFEST_CHUNK_PARALLEL, async hash => {
          const text = await request(urlWithParams(baseUrl, `/api/wiki/manifest/chunk/${encodeURIComponent(hash)}`, {}), "application/json", "default");
          return text === null ? { hash, status: "missing" as const } : verified(hash, text);
        });
      } else {
        const groups: string[][] = [];
        for (let start = 0; start < unique.length; start += MANIFEST_CHUNK_BATCH) groups.push(unique.slice(start, start + MANIFEST_CHUNK_BATCH));
        const answered = new Map<string, string | null>();
        await mapLimited(groups, 4, async group => {
          const text = await request(urlWithParams(baseUrl, "/api/wiki/manifest/chunks", { ids: group.join(",") }), "application/x-ndjson, application/json", "default");
          for (const line of (text ?? "").split("\n")) {
            if (!line.trim()) continue;
            const item = assertObject(JSON.parse(line), "manifest chunk line");
            const hash = asString(item.hash, "manifest chunk hash");
            if (!group.includes(hash)) continue;
            answered.set(hash, item.missing === true || item.body == null ? null : chunkBodyText(item.body));
          }
        });
        results = await Promise.all(unique.map(async hash => {
          const body = answered.get(hash);
          return body == null ? { hash, status: "missing" as const } : verified(hash, body);
        }));
      }
      return { chunks: results, requests, bytes };
    },
    async fetchPages({ cursor, limit, slugs, versions, signal, onProgress }: FetchPagesOptions = {}) {
      const params: Record<string, string> = { scope };
      if (cursor) params.cursor = cursor;
      if (limit) params.limit = String(limit);
      if (slugs?.length) params.slugs = slugs.join(",");
      const versioned = Boolean(slugs?.length && !cursor && versions?.length === slugs.length &&
        versions.every(version => typeof version === "string" && version.length > 0 && !version.includes(",")));
      if (versioned) params[WIKI_VERSION_PARAM] = versions!.join(",");
      const url = urlWithParams(baseUrl, "/api/wiki/pages", params);
      // A versioned URL names one immutable body: let the HTTP cache answer it.
      return parseWikiPageBatch(await fetchJson(fetchFn, url, credentials, versioned ? "default" : cache, requestTimeoutMs, signal, response => readWikiJson(response, onProgress)));
    },
  };
}
