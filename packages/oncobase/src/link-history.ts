import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { RedirectRule } from "./links";

// Where moved vault files live now, read from the vault's Git rename history.
// Used to point broken links at a page's current path and to generate
// redirects for old URLs.

export type MoveHistory = {
  /** Old vault-relative file path -> current vault-relative file path. */
  files: Map<string, string>;
};

const DOCUMENT = /\.(?:md|mdx)$/i;

function git(cwd: string, args: string[]) {
  return execFileSync("git", ["-C", cwd, "-c", "core.quotepath=off", ...args], {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  });
}

/** Follow every rename chain to a file that exists now. Exported for tests. */
export function resolveMoves(renamesOldestFirst: Array<[string, string]>, current: ReadonlySet<string>) {
  const next = new Map<string, string>();
  for (const [from, to] of renamesOldestFirst) next.set(from, to);
  const files = new Map<string, string>();
  for (const from of next.keys()) {
    if (current.has(from)) continue;
    let cursor = from;
    const seen = new Set<string>();
    while (next.has(cursor) && !current.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = next.get(cursor)!;
    }
    if (current.has(cursor)) files.set(from, cursor);
  }
  return files;
}

export function readMoveHistory(vaultPath: string): MoveHistory | null {
  let root: string;
  try {
    root = fs.realpathSync(git(vaultPath, ["rev-parse", "--show-toplevel"]).trim());
  } catch {
    return null;
  }
  const vault = path.relative(root, fs.realpathSync(vaultPath)).split(path.sep).join("/");
  const prefix = vault ? `${vault}/` : "";
  const strip = (value: string) => (value.startsWith(prefix) ? value.slice(prefix.length) : null);

  // -z output: "R<score>\0old\0new\0" records between commit headers.
  const raw = git(root, ["log", "--diff-filter=R", "-M50%", "--name-status", "-z", "--format=", "--", vault || "."]);
  const tokens = raw.split("\0").map((token) => token.replace(/^\n+/, ""));
  const renames: Array<[string, string]> = [];
  for (let i = 0; i < tokens.length; i++) {
    if (!/^R\d*$/.test(tokens[i])) continue;
    const from = strip(tokens[i + 1] ?? "");
    const to = strip(tokens[i + 2] ?? "");
    i += 2;
    if (from && to) renames.push([from, to]);
  }
  renames.reverse();

  const current = new Set(
    git(root, ["ls-files", "-z", "--", vault || "."])
      .split("\0")
      .map((file) => strip(file))
      .filter((file): file is string => Boolean(file)),
  );
  return { files: resolveMoves(renames, current) };
}

/** Old page slug (lowercase) -> current page slug. */
export function pageMoves(history: MoveHistory) {
  const moves = new Map<string, string>();
  for (const [from, to] of history.files) {
    if (DOCUMENT.test(from) && DOCUMENT.test(to)) {
      moves.set(from.replace(DOCUMENT, "").toLowerCase(), to.replace(DOCUMENT, ""));
    }
  }
  return moves;
}

function encodeRoute(slug: string) {
  return `/${slug.split("/").map((segment) => encodeURIComponent(segment)).join("/")}`;
}

/**
 * Redirect rules for every page that moved and whose old path is not a page
 * today. A folder whose pages all moved together becomes one `:path*` rule.
 */
export function historicalRedirects(
  history: MoveHistory,
  currentSlugs: string[],
  options: { exclude?: (oldSlug: string) => boolean } = {},
): RedirectRule[] {
  const current = new Set(currentSlugs.map((slug) => slug.toLowerCase()));
  const currentDirs = new Set<string>();
  for (const slug of currentSlugs) {
    for (let dir = path.posix.dirname(slug); dir !== "."; dir = path.posix.dirname(dir)) currentDirs.add(dir);
  }

  const moves = new Map<string, string>();
  for (const [from, to] of history.files) {
    if (!DOCUMENT.test(from) || !DOCUMENT.test(to)) continue;
    const oldSlug = from.replace(DOCUMENT, "");
    if (current.has(oldSlug.toLowerCase()) || options.exclude?.(oldSlug)) continue;
    moves.set(oldSlug, to.replace(DOCUMENT, ""));
  }

  const byFolder = new Map<string, Array<[string, string | null]>>();
  for (const [from, to] of moves) {
    for (let dir = path.posix.dirname(from); dir !== "."; dir = path.posix.dirname(dir)) {
      const rest = from.slice(dir.length + 1);
      const target = to.endsWith(`/${rest}`) ? to.slice(0, -rest.length - 1) : null;
      byFolder.set(dir, [...(byFolder.get(dir) ?? []), [from, target]]);
    }
  }

  const rules: RedirectRule[] = [];
  const covered = new Set<string>();
  const folders = [...byFolder.keys()].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  for (const folder of folders) {
    const entries = byFolder.get(folder)!;
    const targets = new Set(entries.map(([, target]) => target));
    if (
      entries.length >= 3 &&
      targets.size === 1 &&
      !targets.has(null) &&
      !currentDirs.has(folder) &&
      !entries.some(([from]) => covered.has(from))
    ) {
      const target = [...targets][0]!;
      rules.push({ source: `${encodeRoute(folder)}/:path*`, destination: `${encodeRoute(target)}/:path*` });
      for (const [from] of entries) covered.add(from);
    }
  }
  for (const [from, to] of [...moves].sort(([a], [b]) => a.localeCompare(b))) {
    if (!covered.has(from)) rules.push({ source: encodeRoute(from), destination: encodeRoute(to) });
  }
  return rules;
}
