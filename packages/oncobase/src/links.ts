import path from "node:path";
import GithubSlugger from "github-slugger";
import {
  resolveHref,
  resolveImageSrc,
  resolveWikilinks,
  splitWikilinkAlias,
} from "@oncobase/wiki-markdown/paths";
import {
  canonicalizePublishedSlug,
  canonicalSlugLookupEntriesFromSlugs,
} from "@oncobase/wiki-content/canonical-slugs";

// Finds links in a vault that will not resolve on the published site.
//
// Every link is turned into the href the reader renders (the same
// resolveWikilinks/resolveHref/resolveImageSrc the renderer uses), then
// looked up against the published page and asset set. Obsidian resolves a
// bare [[note]] by file name anywhere in the vault; the site resolves it from
// the vault root, so those links break on the site while working in Obsidian.

export type LinkIssueKind =
  | "missing-page"
  | "missing-asset"
  | "missing-heading"
  | "missing-anchor"
  | "page-embed";

export type LinkIssue = {
  source: string;
  line: number;
  column: number;
  offset: number;
  syntax: "wikilink" | "markdown" | "html";
  embed: boolean;
  raw: string;
  href: string;
  resolved: string;
  kind: LinkIssueKind;
  /** The vault path (page slug or asset path) the link most likely meant. */
  suggestion?: string;
  /** Several pages share the link's file name; a person has to choose. */
  candidates?: string[];
  /** Replacement for `raw` that resolves in Obsidian and on the site. */
  fix?: string;
  /** Why `--fix` leaves this link alone even though it has a fix. */
  fixWithheld?: string;
};

export type LinkDocument = { slug: string; relativePath: string; title: string; raw: string; sensitive?: boolean };

export type RedirectRule = { source: string; destination: string; exclude?: string[] };

export type LinkCheckOptions = {
  redirects?: RedirectRule[];
  /** Route prefixes served by the app rather than vault pages. */
  appRoutes?: string[];
  /** Only report links in documents whose path starts with one of these. */
  sources?: string[];
  /** Folder name of the vault, to recover links written as absolute local paths. */
  vaultName?: string;
  /** Old page slug (lowercase) -> current slug, from the vault's rename history. */
  pageMoves?: ReadonlyMap<string, string>;
  /** Old asset path -> current asset path, from the vault's rename history. */
  assetMoves?: ReadonlyMap<string, string>;
};

const PROTECTED_FOLDERS = new Set(["images", "receipts", "provenance", "prompts"]);

/** Pages `--fix` must not rewrite: restricted pages and hash-bound or original records. */
export function fixWithheldReason(document: Pick<LinkDocument, "relativePath" | "sensitive">) {
  if (document.sensitive) return "restricted page";
  const segments = document.relativePath.split("/");
  if (segments.slice(0, -1).some((segment) => PROTECTED_FOLDERS.has(segment))) return "hash-bound record folder";
  if (document.relativePath.startsWith("project-management/audits/")) return "audit snapshot";
  if (/-raw(?:-public)?\.mdx?$/i.test(document.relativePath)) return "original transcript";
  return undefined;
}

export type LinkCheckResult = {
  documents: number;
  links: number;
  issues: LinkIssue[];
};

/**
 * Routes the reader app serves itself. A trailing slash marks a prefix
 * ("tools/" covers /tools/dicom-viewer); other entries match exactly, so a
 * missing vault page under about/ is still reported.
 */
export const DEFAULT_APP_ROUTES = [
  "",
  "index",
  "about",
  "about/Index",
  "access",
  "admin/",
  "chat/",
  "comments",
  "compare",
  "diagnostics/",
  "education/",
  "features",
  "login",
  "robots.txt",
  "search",
  "sign-in",
  "sitemap.xml",
  "tags/",
  "terms-and-conditions",
  "timeline",
  "tools/",
];

export function isAppRoute(slug: string, routes: readonly string[] = DEFAULT_APP_ROUTES) {
  return routes.some((route) =>
    route.endsWith("/") ? slug === route.slice(0, -1) || slug.startsWith(route) : slug === route,
  );
}

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function blank(text: string) {
  return text.replace(/[^\n]/g, " ");
}

/** Blank frontmatter, code, and comments so links inside them are ignored. Offsets are preserved. */
export function maskNonProse(raw: string) {
  let masked = raw.replace(/^---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, blank);
  masked = masked.replace(
    /^([ \t]{0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]{0,3}\2[`~]*[ \t]*(?=\n|$)|$)/gm,
    blank,
  );
  masked = masked.replace(/<!--[\s\S]*?-->/g, blank);
  masked = masked.replace(/(`+)(?!`)[^\n]*?(?<!`)\1(?!`)/g, blank);
  return masked;
}

function lineStarts(text: string) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return starts;
}

function position(starts: number[], offset: number) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return { line: low + 1, column: offset - starts[low] + 1 };
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function headingText(text: string) {
  return text
    .replace(/!?\[\[([^\]]+)]]/g, (_m, inner: string) => {
      const { target, display } = splitWikilinkAlias(inner);
      return display ?? target.split("/").pop() ?? target;
    })
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[*`]|~~/g, "")
    .replace(/(?<![A-Za-z0-9])_+|_+(?![A-Za-z0-9])/g, "")
    .trim();
}

/** Heading ids the reader generates (rehype-slug uses github-slugger per document). */
export function headingIds(raw: string, title?: string) {
  const slugger = new GithubSlugger();
  const ids = new Set<string>();
  if (title) ids.add(new GithubSlugger().slug(headingText(title)));
  const masked = maskNonProse(raw);
  for (const match of masked.matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm)) {
    ids.add(slugger.slug(headingText(raw.slice(match.index! + match[0].indexOf(match[1]), match.index! + match[0].indexOf(match[1]) + match[1].length))));
  }
  for (const match of raw.matchAll(/\bid=["']([^"']+)["']/g)) ids.add(match[1]);
  return ids;
}

type FoundLink = {
  offset: number;
  raw: string;
  syntax: LinkIssue["syntax"];
  embed: boolean;
  /** Text as written, used to build fixes. */
  target: string;
  /** Offset of `target` inside `raw`. */
  targetOffset: number;
  href: string;
};

function wikilinkHref(inner: string, slug: string, embed: boolean) {
  const rendered = resolveWikilinks(`[[${inner}]]`, slug);
  const href = rendered.slice(rendered.lastIndexOf("](") + 2, -1);
  return embed ? resolveImageSrc(href, slug) : resolveHref(href, slug) ?? href;
}

export function findLinks(raw: string, slug: string): FoundLink[] {
  const masked = maskNonProse(raw);
  const links: FoundLink[] = [];

  for (const match of masked.matchAll(/(!?)\[\[([^\]\n]+)]](?!\()/g)) {
    const inner = raw.slice(match.index! + match[1].length + 2, match.index! + match[0].length - 2);
    const { target } = splitWikilinkAlias(inner);
    if (!target) continue;
    links.push({
      offset: match.index!,
      raw: raw.slice(match.index!, match.index! + match[0].length),
      syntax: "wikilink",
      embed: match[1] === "!",
      target,
      targetOffset: match[1].length + 2 + inner.indexOf(target),
      href: wikilinkHref(inner, slug, match[1] === "!"),
    });
  }

  const inlineLink =
    /(!?)\[((?:[^\[\]\n]|\[[^\]\n]*\])*)\]\([ \t]*(<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))+)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*\)/g;
  for (const match of masked.matchAll(inlineLink)) {
    const rawText = raw.slice(match.index!, match.index! + match[0].length);
    const destination = match[3];
    const target = destination.replace(/^<|>$/g, "");
    if (!target || EXTERNAL.test(target)) continue;
    const embed = match[1] === "!";
    const destinationOffset = match[0].lastIndexOf(destination, match[0].length - 1);
    links.push({
      offset: match.index!,
      raw: rawText,
      syntax: "markdown",
      embed,
      target,
      targetOffset: destinationOffset + (destination.startsWith("<") ? 1 : 0),
      href: embed ? resolveImageSrc(safeDecode(target), slug) : resolveHref(target, slug) ?? target,
    });
  }

  for (const match of masked.matchAll(/^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*(<[^>\n]*>|\S+)/gm)) {
    const target = match[1].replace(/^<|>$/g, "");
    if (!target || EXTERNAL.test(target)) continue;
    links.push({
      offset: match.index!,
      raw: raw.slice(match.index!, match.index! + match[0].length),
      syntax: "markdown",
      embed: false,
      target,
      targetOffset: match[0].lastIndexOf(match[1]) + (match[1].startsWith("<") ? 1 : 0),
      href: resolveHref(target, slug) ?? target,
    });
  }

  for (const match of masked.matchAll(/<(a|img)\b[^>]*?\s(href|src)\s*=\s*(["'])([^"'\n]*)\3[^>]*>/gi)) {
    const target = match[4];
    if (!target || EXTERNAL.test(target)) continue;
    const embed = match[1].toLowerCase() === "img";
    links.push({
      offset: match.index!,
      raw: raw.slice(match.index!, match.index! + match[0].length),
      syntax: "html",
      embed,
      target,
      targetOffset: match[0].lastIndexOf(target),
      href: embed ? resolveImageSrc(target, slug) : resolveHref(target, slug) ?? target,
    });
  }

  return links.sort((a, b) => a.offset - b.offset);
}

type Destination =
  | { type: "external" }
  | { type: "asset"; path: string }
  | { type: "page"; slug: string; fragment: string };

function classify(href: string, sourceSlug: string): Destination {
  if (href.startsWith("/api/file?")) {
    const url = new URL(href, "https://oncobase.local");
    return { type: "asset", path: (url.searchParams.get("path") ?? "").replace(/^\/+/, "") };
  }
  if (EXTERNAL.test(href) || href.startsWith("/api/")) return { type: "external" };
  const hashIndex = href.indexOf("#");
  const fragment = hashIndex === -1 ? "" : safeDecode(href.slice(hashIndex + 1));
  const withoutHash = hashIndex === -1 ? href : href.slice(0, hashIndex);
  const routePath = safeDecode(withoutHash.split("?")[0]);
  if (!routePath) return { type: "page", slug: sourceSlug, fragment };
  const joined = routePath.startsWith("/")
    ? routePath
    : path.posix.join("/", path.posix.dirname(sourceSlug), routePath);
  const slug = path.posix.normalize(joined).replace(/^\/+|\/+$/g, "").replace(/\.(?:md|mdx)$/i, "");
  return { type: "page", slug: slug || "index", fragment };
}

function matchRedirect(pathname: string, rule: RedirectRule) {
  const normalized = safeDecode(pathname).replace(/\/+$/, "");
  if (rule.exclude?.some((prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`))) return null;
  if (!rule.source.includes(":path*")) return pathname === rule.source ? rule.destination : null;
  const prefix = rule.source.slice(0, rule.source.indexOf(":path*"));
  if (!pathname.startsWith(prefix)) return null;
  return rule.destination.replace(":path*", pathname.slice(prefix.length));
}

function encodeRoute(slug: string) {
  return `/${slug.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`;
}

function basenameKey(value: string) {
  return (value.split("/").pop() ?? value).replace(/\.(?:md|mdx)$/i, "").toLowerCase().replace(/\s+/g, "-");
}

function indexByBasename(values: string[]) {
  const index = new Map<string, string[]>();
  for (const value of values) {
    const key = basenameKey(value);
    index.set(key, [...(index.get(key) ?? []), value]);
  }
  return index;
}

function relativeVaultPath(fromSlug: string, toPath: string) {
  const relative = path.posix.relative(path.posix.dirname(`/${fromSlug}`), `/${toPath}`);
  return relative.startsWith(".") ? relative : `./${relative}`;
}

function buildFix(link: FoundLink, sourceSlug: string, suggestion: string, isAsset: boolean, line: string) {
  const fragmentIndex = link.target.indexOf("#");
  const fragment = fragmentIndex === -1 ? "" : link.target.slice(fragmentIndex);
  const before = link.raw.slice(0, link.targetOffset);
  const after = link.raw.slice(link.targetOffset + link.target.length);

  if (link.syntax === "wikilink") {
    const hasAlias = after.startsWith("|") || after.startsWith("\\|");
    const writtenPath = fragmentIndex === -1 ? link.target : link.target.slice(0, fragmentIndex);
    const keepsExtension = /\.(?:md|mdx)$/i.test(writtenPath);
    const newTarget = `${suggestion}${!isAsset && keepsExtension ? ".md" : ""}${fragment}`;
    if (hasAlias || link.embed || !writtenPath) return `${before}${newTarget}${after}`;
    // Keep the label the reader already showed for a bare link.
    const separator = line.trimStart().startsWith("|") ? "\\|" : "|";
    const label = writtenPath.replace(/\/+$/, "").split("/").pop()!.replace(/\.(?:md|mdx)$/i, "") + fragment;
    return `${before}${newTarget}${separator}${label}${after}`;
  }

  const writtenPath = fragmentIndex === -1 ? link.target : link.target.slice(0, fragmentIndex);
  const extension = isAsset ? "" : /\.mdx?$/i.exec(writtenPath)?.[0] ?? "";
  // Keep the author's style: a root-absolute link stays root-absolute.
  const base = writtenPath.startsWith("/") && !writtenPath.startsWith("//") ? `/${suggestion}` : relativeVaultPath(sourceSlug, suggestion);
  let destination = base + extension + fragment;
  if (!link.raw.slice(link.targetOffset - 1, link.targetOffset).startsWith("<") && /[\s()]/.test(destination)) {
    destination = destination.replace(/ /g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
  }
  return `${before}${destination}${after}`;
}

export function checkLinks(
  documents: LinkDocument[],
  assetPaths: string[],
  options: LinkCheckOptions = {},
): LinkCheckResult {
  const slugs = documents.map((document) => document.slug);
  const pageLookup = new Map(canonicalSlugLookupEntriesFromSlugs(slugs));
  const bySlug = new Map(documents.map((document) => [canonicalizePublishedSlug(document.slug), document]));
  const assetSet = new Set(assetPaths);
  const assetLower = new Map(assetPaths.map((asset) => [asset.toLowerCase(), asset]));
  const pagesByBasename = indexByBasename(slugs);
  const assetsByBasename = indexByBasename(assetPaths);
  const appRoutes = options.appRoutes ?? DEFAULT_APP_ROUTES;
  const headingCache = new Map<string, Set<string>>();
  const issues: LinkIssue[] = [];
  let linkCount = 0;

  const lookupPage = (slug: string) =>
    pageLookup.get(slug.toLowerCase()) ?? pageLookup.get(slug.toLowerCase().replace(/\s+/g, "-"));

  const resolvePage = (slug: string): string | null => {
    let current = slug;
    for (let hops = 0; hops < 8; hops++) {
      const found = lookupPage(current);
      if (found) return canonicalizePublishedSlug(found);
      const rule = options.redirects?.map((r) => matchRedirect(encodeRoute(current), r) ?? matchRedirect(`/${current}`, r)).find(Boolean);
      if (!rule) return null;
      current = safeDecode(rule).replace(/^\/+|\/+$/g, "").replace(/\.(?:md|mdx)$/i, "");
    }
    return null;
  };


  const idsFor = (slug: string) => {
    let ids = headingCache.get(slug);
    if (!ids) {
      const document = bySlug.get(slug);
      ids = document ? headingIds(document.raw, document.title) : new Set();
      headingCache.set(slug, ids);
    }
    return ids;
  };

  const vaultPrefix = options.vaultName ? new RegExp(`^(?:.*/)?${options.vaultName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/`) : null;
  const suggest = (
    written: string,
    resolved: string,
    sourceSlug: string,
    pool: Map<string, string[]>,
    exists: (value: string) => string | null,
    moved: (value: string) => string | undefined,
  ) => {
    const writtenPath = safeDecode(written.split("#")[0].split("?")[0]).replace(/\.(?:md|mdx)$/i, "").replace(/\/+$/, "");
    const roots = [
      // A path written from the vault root inside a relative markdown link.
      writtenPath.replace(/^\.?\/+/, ""),
      path.posix.join(path.posix.dirname(sourceSlug), writtenPath),
    ];
    // An absolute path on the author's machine (/Users/.../vault/x.md).
    if (vaultPrefix?.test(writtenPath)) roots.unshift(writtenPath.replace(vaultPrefix, ""));
    for (const root of roots) {
      // Folder links and folder/index links name the same page.
      for (const attempt of [root, `${root}/index`, root.replace(/\/index$/i, "")]) {
        const found = attempt && attempt !== sourceSlug ? exists(attempt) : null;
        if (found && found !== sourceSlug) return { suggestion: found };
      }
    }
    // The page or file was renamed; Git history says where it lives now.
    for (const attempt of [resolved, ...roots]) {
      const target = moved(attempt);
      const found = target ? exists(target) : null;
      if (found && found !== sourceSlug) return { suggestion: found };
    }
    const key = basenameKey(resolved);
    if (key === "index") return {};
    const candidates = (pool.get(key) ?? []).filter((candidate) => candidate !== sourceSlug);
    if (candidates.length === 1) return { suggestion: candidates[0] };
    if (candidates.length > 1) {
      // Prefer the candidate in the linking page's own folder, as Obsidian does.
      const sameFolder = candidates.filter((c) => path.posix.dirname(c) === path.posix.dirname(sourceSlug));
      if (sameFolder.length === 1) return { suggestion: sameFolder[0] };
      if (candidates.length <= 5) return { candidates: [...candidates].sort() };
    }
    return {};
  };

  for (const document of documents) {
    if (options.sources?.length && !options.sources.some((prefix) => document.relativePath.startsWith(prefix))) continue;
    const withheld = fixWithheldReason(document);
    const starts = lineStarts(document.raw);
    const lines = document.raw.split("\n");
    for (const link of findLinks(document.raw, document.slug)) {
      linkCount++;
      const destination = classify(link.href, document.slug);
      if (destination.type === "external") continue;
      const { line, column } = position(starts, link.offset);
      const base = {
        source: document.relativePath,
        line,
        column,
        offset: link.offset,
        syntax: link.syntax,
        embed: link.embed,
        raw: link.raw,
        href: link.href,
      };

      if (destination.type === "asset") {
        if (assetSet.has(destination.path)) continue;
        const caseMatch = assetLower.get(destination.path.toLowerCase());
        const hint = caseMatch
          ? { suggestion: caseMatch }
          : suggest(link.target, destination.path, document.slug, assetsByBasename, (value) => (assetSet.has(value) ? value : null), (value) => options.assetMoves?.get(value));
        issues.push({
          ...base,
          resolved: destination.path,
          kind: "missing-asset",
          ...hint,
          fix: hint.suggestion ? buildFix(link, document.slug, hint.suggestion, true, lines[line - 1]) : undefined,
          ...(hint.suggestion && withheld ? { fixWithheld: withheld } : {}),
        });
        continue;
      }

      const page = resolvePage(destination.slug);
      if (!page) {
        if (isAppRoute(destination.slug, appRoutes) || assetSet.has(destination.slug)) continue;
        const hint = suggest(link.target, destination.slug, document.slug, pagesByBasename, (value) => resolvePage(value), (value) => options.pageMoves?.get(value.toLowerCase()));
        issues.push({
          ...base,
          resolved: destination.slug,
          kind: "missing-page",
          ...hint,
          fix: hint.suggestion ? buildFix(link, document.slug, hint.suggestion, false, lines[line - 1]) : undefined,
          ...(hint.suggestion && withheld ? { fixWithheld: withheld } : {}),
        });
        continue;
      }

      if (link.embed) {
        issues.push({ ...base, resolved: page, kind: "page-embed" });
        continue;
      }

      const fragment = destination.fragment;
      if (!fragment || fragment.startsWith("^") || /^(?:fn|fnref|user-content-|references$|cite|page=)/.test(fragment)) continue;
      const ids = idsFor(page);
      if (!ids.has(fragment)) {
        const samePage = link.target.startsWith("#");
        const loose = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
        const near = [...ids].filter((id) => loose(id) === loose(fragment));
        issues.push({
          ...base,
          resolved: `${page}#${fragment}`,
          kind: samePage ? "missing-anchor" : "missing-heading",
          ...(near.length === 1 ? { suggestion: `${page}#${near[0]}` } : {}),
        });
      }
    }
  }

  return { documents: documents.length, links: linkCount, issues };
}

/** Apply every unambiguous fix. Returns the new text per changed file. */
export function applyFixes(documents: LinkDocument[], issues: LinkIssue[]) {
  const bySource = new Map<string, LinkIssue[]>();
  for (const issue of issues) {
    if (!issue.fix || issue.fixWithheld) continue;
    bySource.set(issue.source, [...(bySource.get(issue.source) ?? []), issue]);
  }
  const changed = new Map<string, string>();
  for (const document of documents) {
    const fixes = bySource.get(document.relativePath);
    if (!fixes) continue;
    let text = document.raw;
    for (const issue of [...fixes].sort((a, b) => b.offset - a.offset)) {
      if (text.slice(issue.offset, issue.offset + issue.raw.length) !== issue.raw) continue;
      text = text.slice(0, issue.offset) + issue.fix + text.slice(issue.offset + issue.raw.length);
    }
    if (text !== document.raw) changed.set(document.relativePath, text);
  }
  return changed;
}
