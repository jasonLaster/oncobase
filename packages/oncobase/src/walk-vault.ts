import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import type { DependencyCacheMode } from "./dependency-cache";
import { publishProfile } from "./publish-profile";
import { isSensitiveFrontmatter, normalizeFrontmatterTags } from "./sensitive-pages";
import { scanVaultIndex, type IndexedDocument, type VaultIndexMode } from "./vault-index";

// Walks a local Obsidian vault and yields the publish-ready
// document and asset entries. Used by the publisher CLI in
// scripts/publish/* and re-usable by the operator-side
// scripts/admin/publish-from-vault.ts (Phase 6).

const EXCLUDED_DIRS = new Set([
  ".obsidian",
  ".claude",
  "Google Drive",
  "Clippings",
  "Precision medicine",
  "node_modules",
]);
const EXCLUDED_FILES = new Set(["CLAUDE.md"]);

const PDF_EXTENSIONS = new Set([".pdf"]);
const FILE_ASSET_EXTENSIONS = new Set([
  ".avif",
  ".dcm",
  ".dicom",
  ".doc",
  ".docx",
  ".gz",
  ".jpg",
  ".jpeg",
  ".json",
  ".png",
  ".gif",
  ".ppt",
  ".pptx",
  ".rtf",
  ".webp",
  ".svg",
  ".csv",
  ".tar",
  ".tif",
  ".tiff",
  ".tsv",
  ".txt",
  ".xls",
  ".xlsx",
  ".xml",
  ".zip",
]);
const DOCUMENT_EXTENSIONS = new Set([".md", ".mdx"]);

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".dcm": "application/dicom",
  ".dicom": "application/dicom",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".gz": "application/gzip",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".json": "application/json",
  ".png": "image/png",
  ".gif": "image/gif",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".rtf": "application/rtf",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".csv": "text/csv",
  ".tar": "application/x-tar",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".tsv": "text/tab-separated-values",
  ".txt": "text/plain",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xml": "application/xml",
  ".zip": "application/zip",
};

export type PublishDocument = {
  slug: string;
  title: string;
  content: string;
  tags: string[];
  sensitiveInclude: string[];
  hash: string;
  sensitive: boolean;
};

export type PublishAsset = {
  filePath: string;
  relativePath: string;
  kind: "pdf" | "file";
  contentType: string;
  sizeBytes: number;
  hash: string;
  ownerSlugs: string[];
  sensitive: boolean;
  sensitiveInclude: string[];
  visibilityHash: string;
};

// Bumped when the hash recipe changes (fields hashed, JSON shape,
// whitespace handling, redaction stage, etc.). Stored alongside each
// doc's contentHash so /begin can distinguish "content edited" from
// "hash format upgraded" — the difference matters because a format
// upgrade doesn't need to regenerate embeddings.
//
// History:
//   1 — JSON.stringify({title, content, tags}) over RAW vault content
//   2 — includes the sensitive flag in the hashed document payload
//   3 — includes sensitiveInclude and migrates legacy *-sensitive tags
export const HASH_FUNCTION_VERSION = 3;

export function hashBytes(content: string | Buffer) {
  return crypto.createHash("sha256").update(content).digest("hex").slice(0, 16);
}

export function hashFile(filePath: string) {
  const buf = fs.readFileSync(filePath);
  return hashBytes(buf);
}

function isGitLfsPointer(filePath: string) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.alloc(128);
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
    const head = buffer.subarray(0, bytesRead).toString("utf8");
    return head.startsWith("version https://git-lfs.github.com/spec/v1\n");
  } finally {
    fs.closeSync(fd);
  }
}

export function hashDocument(
  doc: Pick<PublishDocument, "title" | "content" | "tags"> & {
    sensitive?: boolean;
    sensitiveInclude?: string[];
  },
) {
  return hashBytes(
    JSON.stringify({
      title: doc.title,
      content: doc.content,
      tags: doc.tags,
      sensitive: doc.sensitive === true,
      sensitiveInclude: doc.sensitiveInclude ?? [],
    }),
  );
}

const LEGACY_SENSITIVE_INCLUDE_TAGS = new Map([
  ["echo-sensitive", "echo"],
  ["serova-sensitive", "serova"],
]);

function normalizeSensitiveInclude(
  frontmatter: Record<string, unknown>,
  tags: string[],
) {
  const explicit = normalizeFrontmatterTags(
    frontmatter["sensitive-include"] ?? frontmatter.sensitiveInclude,
  );
  const migrated = tags
    .map((tag) => LEGACY_SENSITIVE_INCLUDE_TAGS.get(tag.trim().toLowerCase()))
    .filter((tag): tag is string => Boolean(tag));
  return Array.from(
    new Set([...explicit, ...migrated].map((tag) => tag.toLowerCase())),
  );
}

function removeLegacySensitiveIncludeTags(tags: string[]) {
  return tags.filter(
    (tag) => !LEGACY_SENSITIVE_INCLUDE_TAGS.has(tag.trim().toLowerCase()),
  );
}

type Entry = { filePath: string; relativePath: string };

type DocumentEntry = {
  document: PublishDocument;
  relativePath: string;
  raw: string;
};

function walkFilesystem(dir: string, basePath = ""): Entry[] {
  const out: Entry[] = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    if (EXCLUDED_DIRS.has(entry.name)) continue;
    if (EXCLUDED_FILES.has(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    const relativePath = basePath ? `${basePath}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      out.push(...walkFilesystem(fullPath, relativePath));
    } else {
      out.push({ filePath: fullPath, relativePath });
    }
  }
  return out;
}

function gitVisibleFiles(vaultPath: string): Entry[] | null {
  try {
    const resolvedVaultPath = fs.realpathSync(vaultPath);
    const gitRoot = fs.realpathSync(execFileSync(
      "git",
      ["-C", resolvedVaultPath, "rev-parse", "--show-toplevel"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim());
    const vaultRelative = path.relative(gitRoot, resolvedVaultPath) || ".";
    const raw = execFileSync(
      "git",
      [
        "-C",
        gitRoot,
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        vaultRelative,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 },
    );
    const prefix = vaultRelative === "." ? "" : `${vaultRelative.split(path.sep).join("/")}/`;
    return raw
      .split("\0")
      .filter(Boolean)
      .map((gitPath) => {
        const normalizedGitPath = gitPath.split(path.sep).join("/");
        const relativePath = prefix
          ? normalizedGitPath.slice(prefix.length)
          : normalizedGitPath;
        return {
          filePath: path.join(resolvedVaultPath, ...relativePath.split("/")),
          relativePath,
        };
      })
      .filter(({ filePath }) => fs.existsSync(filePath));
  } catch {
    return null;
  }
}

function globPattern(pattern: string) {
  let source = "";
  for (let index = 0; index < pattern.length; index++) {
    const char = pattern[index];
    if (char === "*" && pattern[index + 1] === "*") {
      source += ".*";
      index++;
    } else if (char === "*") {
      source += "[^/]*";
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += char.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    }
  }
  return new RegExp(`^${source}$`);
}

function oncobaseIgnoreMatchers(vaultPath: string) {
  const ignorePath = path.join(vaultPath, ".oncobaseignore");
  if (!fs.existsSync(ignorePath)) return [] as RegExp[];
  return fs
    .readFileSync(ignorePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const normalized = line.replace(/^\/+/, "");
      return globPattern(normalized.endsWith("/") ? `${normalized}**` : normalized);
    });
}

/** Publish exclusions applied on top of the git (or filesystem) listing. */
function vaultFilter(vaultPath: string) {
  const ignoreMatchers = oncobaseIgnoreMatchers(vaultPath);
  return (relativePath: string) => {
    const segments = relativePath.split("/");
    if (segments.some((segment) => segment.startsWith("."))) return false;
    if (segments.some((segment) => EXCLUDED_DIRS.has(segment))) return false;
    if (EXCLUDED_FILES.has(path.posix.basename(relativePath))) return false;
    return !ignoreMatchers.some((matcher) => matcher.test(relativePath));
  };
}

function vaultFiles(vaultPath: string): Entry[] {
  const files = gitVisibleFiles(vaultPath) ?? walkFilesystem(vaultPath);
  const accept = vaultFilter(vaultPath);
  return files.filter(({ relativePath }) => accept(relativePath));
}

function parseDocumentEntry({ filePath, relativePath }: Entry, raw = fs.readFileSync(filePath, "utf8")): DocumentEntry {
  const slug = relativePath.replace(/\.(?:md|mdx)$/i, "");
  let data: Record<string, unknown> = {};
  let content = raw;
  try {
    ({ data, content } = matter(raw));
  } catch {
    // Resilient to malformed frontmatter — fall back to raw body.
  }
  const h1Match = content.match(/^#\s+(.+)$/m);
  const title =
    (data.title as string) ||
    h1Match?.[1] ||
    slug.split("/").pop() ||
    slug;
  const body = h1Match
    ? content.replace(/^#\s+.+$/m, "").replace(/^\n+/, "")
    : content;
  const rawTags = normalizeFrontmatterTags(data.tags);
  const tags = removeLegacySensitiveIncludeTags(rawTags);
  const sensitiveInclude = normalizeSensitiveInclude(data, rawTags);
  const sensitive = isSensitiveFrontmatter(data as Record<string, unknown>);
  return {
    relativePath,
    raw,
    document: {
      slug,
      title,
      content: body,
      tags,
      sensitiveInclude,
      sensitive,
      hash: hashDocument({
        title,
        content: body,
        tags,
        sensitiveInclude,
        sensitive,
      }),
    },
  };
}

/** Parse one vault markdown source (any revision of it) exactly as publish does. */
export function parseVaultDocumentSource(relativePath: string, raw: string): PublishDocument {
  return parseDocumentEntry({ filePath: relativePath, relativePath }, raw).document;
}

function documentEntries(vaultPath: string, entries = vaultFiles(vaultPath)) {
  return entries
    .filter(({ relativePath }) => DOCUMENT_EXTENSIONS.has(path.extname(relativePath)))
    .map(entry => parseDocumentEntry(entry));
}

export function readVaultDocuments(vaultPath: string): PublishDocument[] {
  return documentEntries(vaultPath).map(({ document }) => document);
}

function extractReferences(raw: string) {
  const references: string[] = [];
  const patterns = [
    /!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/gi,
    /!?\[[^\]]*\]\(([^)]+)\)/g,
    /(?:src|href)=["']([^"']+)["']/gi,
  ];
  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(raw))) {
      references.push(match[1].trim());
    }
  }

  // The reader derives the dark companion without a second source reference.
  // Both variants must inherit every owning document's access metadata.
  for (const match of raw.matchAll(/<img\b([^>]*)>/gi)) {
    const attributes = match[1];
    if (!/\sdata-theme-pair(?:\s|=|\/?$)/i.test(attributes)) continue;
    const src = attributes.match(/(?:^|\s)src\s*=\s*["']([^"']+)["']/i)?.[1];
    if (src && /-light\.[a-zA-Z0-9]+$/.test(src)) {
      references.push(src.replace(/-light(\.[a-zA-Z0-9]+)$/, "-dark$1"));
    }
  }

  // MDX pages import HTML components and name static fallbacks for copy/print.
  for (const match of raw.matchAll(/^import[ \t]+[^\n]+?[ \t]+from[ \t]+(["'])(\.{1,2}\/[^"'\n]+)\1/gm)) {
    references.push(match[2]);
  }
  for (const match of raw.matchAll(/\sfallback=(["'])([^"'\n]+)\1/g)) {
    references.push(match[2]);
  }

  return references;
}

/** Executable HTML is limited to curriculum labs and MDX components/ folders. */
function isExecutableHtmlAsset(relativePath: string) {
  if (relativePath.startsWith("wiki/education/")) return true;
  const parts = relativePath.split("/");
  return parts.slice(0, -1).includes("components") && !parts.some(p => !p || p === "." || p === "..");
}

/** Normalizes a document's references into [reference, document-relative] probe
 * pairs. Pure in (references, documentPath), so the vault index can store them;
 * resolution against the current asset inventory happens in resolveProbes. */
function referenceProbes(references: string[], documentPath: string) {
  const probes: string[] = [];
  const documentDir = path.posix.dirname(documentPath);
  for (let reference of references) {
    reference = reference.replace(/^<|>$/g, "").replace(/\s+["'].*$/, "");
    try {
      if (reference.includes("/api/file?")) {
        const url = new URL(reference, "https://oncobase.local");
        reference = url.searchParams.get("path") ?? reference;
      } else {
        reference = decodeURIComponent(reference.split(/[?#]/)[0]);
      }
    } catch {
      // Preserve malformed-but-otherwise-usable local references.
    }
    if (!reference || /^(?:https?:|data:|mailto:)/i.test(reference)) continue;
    reference = reference.replace(/^\/+/, "").replace(/^obsidian\//, "");
    probes.push(reference, path.posix.normalize(path.posix.join(documentDir, reference)));
  }
  return probes;
}

function resolveProbes(probes: string[], assetPaths: Set<string>, assetsByBasename: Map<string, string[]>) {
  const resolved = new Set<string>();
  for (let index = 0; index < probes.length; index += 2) {
    const reference = probes[index], relative = probes[index + 1];
    if (assetPaths.has(reference)) {
      resolved.add(reference);
      continue;
    }
    if (assetPaths.has(relative)) {
      resolved.add(relative);
      continue;
    }
    const basenameMatches = assetsByBasename.get(path.posix.basename(reference)) ?? [];
    if (basenameMatches.length === 1) resolved.add(basenameMatches[0]);
  }
  return resolved;
}

function referencedAssetPaths(
  references: string[], documentPath: string, assetPaths: Set<string>, assetsByBasename: Map<string, string[]>,
) {
  return resolveProbes(referenceProbes(references, documentPath), assetPaths, assetsByBasename);
}

function isVaultAsset(relativePath: string) {
  const ext = path.extname(relativePath).toLowerCase();
  return PDF_EXTENSIONS.has(ext) || FILE_ASSET_EXTENSIONS.has(ext) ||
    (ext === ".html" && isExecutableHtmlAsset(relativePath));
}

function indexAssetNames(paths: Set<string>) {
  const byName = new Map<string, string[]>();
  for (const name of paths) {
    const base = path.posix.basename(name);
    const matches = byName.get(base) ?? [];
    matches.push(name);
    byName.set(base, matches);
  }
  return byName;
}

// Missing assets cannot participate in the upload inventory. Resolve references
// against the exact source bytes selected for upload, even with --assets none.
function retirementReferences(entries: Entry[], selected: DocumentEntry[], paths: string[]) {
  const candidates = new Set(paths.filter(p => !/\.mdx?$/.test(p)));
  if (!candidates.size) return [];
  const inventory = new Set(candidates);
  for (const { relativePath } of entries) {
    if (isVaultAsset(relativePath)) inventory.add(relativePath);
  }
  const byName = indexAssetNames(inventory);
  const referenced = new Set<string>();
  for (const { relativePath, raw } of selected) {
    for (const name of referencedAssetPaths(extractReferences(raw), relativePath, inventory, byName)) {
      if (candidates.has(name)) referenced.add(name);
    }
  }
  return [...referenced];
}

export function readVaultAssets(vaultPath: string, options: { referencedBy?: ReadonlySet<string> } = {}): PublishAsset[] {
  const entries = publishProfile.sync("assets.inventory", () => vaultFiles(vaultPath));
  const documents = publishProfile.sync("assets.documents", () => entries
    .filter(({ relativePath }) => DOCUMENT_EXTENSIONS.has(path.extname(relativePath)))
    .map(entry => parseDocumentEntry(entry)));
  return assetsFromEntries(entries, documents, options);
}

const INDEX_MODES: Record<Exclude<DependencyCacheMode, "off">, VaultIndexMode> = {
  incremental: "incremental", content: "content", metadata: "metadata", refresh: "refresh",
};

/** Each invocation refreshes inventory and validates outside-owner dependencies.
 * The persistent index holds metadata only; selected bodies and asset bytes stay fresh.
 * Results are identical to a full scan (cache "off") in every cache mode. */
export function readVaultSelection(vaultPath: string, options: {
  slugs?: ReadonlySet<string>; assetMode: "none" | "referenced" | "all";
  assetPaths?: ReadonlySet<string>; retirementPaths?: string[];
  cache?: DependencyCacheMode; cacheDirectory?: string; site?: string;
}) {
  const snapshot = publishProfile.sync("scan.documents", () => {
    const slugs = options.slugs;
    const indexMode = options.cache && options.cache !== "off" ? INDEX_MODES[options.cache] : undefined;
    // Without asset ownership only the listing matters; only the incremental
    // index makes that cheaper than listing the vault directly.
    if (slugs && indexMode && (options.assetMode !== "none" || indexMode === "incremental")) {
      const isDocument = (relativePath: string) => DOCUMENT_EXTENSIONS.has(path.extname(relativePath));
      const scan = scanVaultIndex<DocumentEntry>({
        vault: vaultPath, site: options.site, mode: indexMode, directory: options.cacheDirectory,
        listFiles: () => vaultFiles(vaultPath), accept: vaultFilter(vaultPath), isDocument,
        mustRead: relativePath => isDocument(relativePath) && slugs.has(relativePath.replace(/\.(?:md|mdx)$/i, "")),
        parse: (entry, raw) => {
          const parsed = parseDocumentEntry(entry, raw);
          const { slug, title, tags, sensitive, sensitiveInclude, hash } = parsed.document;
          return {
            value: parsed, document: { slug, title, tags, sensitive, sensitiveInclude, hash },
            probes: referenceProbes(extractReferences(raw), entry.relativePath),
          };
        },
      });
      // Selected sources are always read fresh by the scan (mustRead).
      const selected = scan.documents.filter(({ document }) => slugs.has(document.slug)).map(({ relativePath }) => scan.fresh.get(relativePath)!);
      publishProfile.metric("items", selected.length);
      publishProfile.metric("parsedDocuments", scan.stats.reread);
      publishProfile.metric("reusedDocuments", scan.documents.length - scan.stats.reread);
      publishProfile.metric("filesExamined", scan.stats.examined);
      publishProfile.metric("filesReread", scan.stats.reread);
      publishProfile.metric("indexHit", scan.stats.indexHit ? 1 : 0);
      publishProfile.metric("indexFallback", scan.stats.fallback);
      publishProfile.metric("changeDetection", scan.stats.detection);
      publishProfile.metric("changedPaths", scan.stats.changedPaths);
      return { entries: scan.entries, parsed: options.assetMode === "none" ? [] : scan.documents, selected };
    }
    const entries = vaultFiles(vaultPath);
    if (slugs && indexMode) {
      const selected = entries
        .filter(entry => DOCUMENT_EXTENSIONS.has(path.extname(entry.relativePath)) && slugs.has(entry.relativePath.replace(/\.(?:md|mdx)$/i, "")))
        .map(entry => parseDocumentEntry(entry));
      publishProfile.metric("items", selected.length);
      publishProfile.metric("parsedDocuments", selected.length);
      return { entries, parsed: [], selected };
    }
    const parsed = documentEntries(vaultPath, entries);
    const selected = parsed.filter(entry => !slugs || slugs.has(entry.document.slug));
    publishProfile.metric("items", selected.length);
    publishProfile.metric("parsedDocuments", parsed.length);
    return { entries, parsed, selected };
  });
  if (options.slugs && snapshot.selected.length !== options.slugs.size) throw new Error("Publish scope contains missing, excluded, or ambiguous documents");
  const assets = publishProfile.sync("scan.assets", () => {
    const assets = options.assetMode === "none" ? [] : assetsFromEntries(snapshot.entries, snapshot.parsed,
      { ...(options.assetMode === "referenced" ? { referencedBy: options.slugs } : {}), assetPaths: options.assetPaths });
    if (options.assetPaths && assets.length !== options.assetPaths.size) throw new Error("Asset scope contains missing, excluded, unsupported or unreferenced files");
    publishProfile.metric("items", assets.length);
    publishProfile.metric("bytes", assets.reduce((sum, asset) => sum + asset.sizeBytes, 0));
    publishProfile.metric("reusedDocuments", options.assetMode === "none" ? 0 : snapshot.parsed.length);
    return assets;
  });
  return {
    documents: snapshot.selected.map(entry => entry.document), assets,
    ...(options.retirementPaths ? { referenced: retirementReferences(snapshot.entries, snapshot.selected, options.retirementPaths) } : {}),
  };
}

type OwnerDocument = DocumentEntry | IndexedDocument;

function assetsFromEntries(entries: Entry[], documents: OwnerDocument[], options: { referencedBy?: ReadonlySet<string>; assetPaths?: ReadonlySet<string> }) {
  const assets = (() => {
    const assets: PublishAsset[] = [];
    for (const { filePath, relativePath } of entries) {
      const ext = path.extname(filePath).toLowerCase();
      const isPdf = PDF_EXTENSIONS.has(ext);
      if (!isVaultAsset(relativePath)) continue;
      assets.push({
        filePath,
        relativePath,
        kind: isPdf ? "pdf" : "file",
        contentType: CONTENT_TYPES[ext] ?? "application/octet-stream",
        sizeBytes: 0,
        hash: "",
        ownerSlugs: [],
        sensitive: false,
        sensitiveInclude: [],
        visibilityHash: "",
      });
    }

    return assets;
  })();

  const withOwnership = publishProfile.sync("assets.ownership", () => {
    const assetPaths = new Set(assets.map((asset) => asset.relativePath));
    const assetsByBasename = indexAssetNames(assetPaths);
    const ownersByAssetPath = new Map<string, Set<string>>();
    const documentBySlug = new Map<string, OwnerDocument["document"]>(
      documents.map(({ document }) => [document.slug, document]),
    );
    for (const entry of documents) {
      const { document, relativePath } = entry;
      const probes = "probes" in entry ? entry.probes : referenceProbes(extractReferences(entry.raw), relativePath);
      for (const assetPath of resolveProbes(probes, assetPaths, assetsByBasename)) {
        const owners = ownersByAssetPath.get(assetPath) ?? new Set<string>();
        owners.add(document.slug);
        ownersByAssetPath.set(assetPath, owners);
      }
    }
    // Owners come from the whole vault; visibility is only derived for the
    // assets this publish selects (filtering first does not change results).
    const selected: PublishAsset[] = [];
    for (const asset of assets) {
      if (options.assetPaths && !options.assetPaths.has(asset.relativePath)) continue;
      const stem = asset.relativePath.replace(/\.[^/.]+$/, "");
      const owners = ownersByAssetPath.get(asset.relativePath) ?? new Set<string>();
      if (documentBySlug.has(stem)) owners.add(stem);
      if (options.referencedBy && ![...owners].some(slug => options.referencedBy!.has(slug))) continue;
      asset.ownerSlugs = Array.from(owners).sort();
      const ownerDocuments = asset.ownerSlugs
        .map((slug) => documentBySlug.get(slug))
        .filter((document): document is OwnerDocument["document"] => Boolean(document));
      asset.sensitive = ownerDocuments.some((document) => document.sensitive);
      asset.sensitiveInclude = Array.from(
        new Set(ownerDocuments.flatMap((document) => document.sensitiveInclude)),
      ).sort();
      asset.visibilityHash = hashBytes(
        JSON.stringify({
          ownerSlugs: asset.ownerSlugs,
          sensitive: asset.sensitive,
          sensitiveInclude: asset.sensitiveInclude,
        }),
      );
      selected.push(asset);
    }
    publishProfile.metric("items", selected.length);
    return selected;
  });
  // Resolve owners against the entire vault before filtering. A shared asset's
  // sensitivity must include owners outside the selected publish scope.
  return publishProfile.sync("assets.hash", () => {
    for (const asset of withOwnership) {
      if (isGitLfsPointer(asset.filePath)) {
        throw new Error(`Refusing to publish unresolved Git LFS pointer asset: ${asset.relativePath}`);
      }
      asset.sizeBytes = fs.statSync(asset.filePath).size;
      asset.hash = hashFile(asset.filePath);
    }
    publishProfile.metric("items", withOwnership.length);
    publishProfile.metric("bytes", withOwnership.reduce((n, a) => n + a.sizeBytes, 0));
    return withOwnership;
  });
}

export type VaultLinkInventory = {
  documents: Array<{ slug: string; relativePath: string; title: string; raw: string; sensitive: boolean }>;
  assetPaths: string[];
};

/** Every published document (raw body) and asset path, for link checking. */
export function readVaultLinkInventory(vaultPath: string): VaultLinkInventory {
  const entries = vaultFiles(vaultPath);
  const documents = documentEntries(vaultPath, entries).map(({ document, relativePath, raw }) => ({
    slug: document.slug,
    relativePath,
    title: document.title,
    raw,
    sensitive: document.sensitive,
  }));
  const assetPaths = entries
    .map(({ relativePath }) => relativePath)
    .filter((relativePath) => {
      const ext = path.extname(relativePath).toLowerCase();
      return PDF_EXTENSIONS.has(ext) || FILE_ASSET_EXTENSIONS.has(ext) ||
        (ext === ".html" && isExecutableHtmlAsset(relativePath));
    });
  return { documents, assetPaths };
}
