#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config";
import { hasFlag, readFlag } from "./cli";
import { applyFixes, checkLinks, isAppRoute, type LinkIssue, type LinkIssueKind, type RedirectRule } from "./links";
import { historicalRedirects, pageMoves, readMoveHistory } from "./link-history";
import { readVaultLinkInventory } from "./walk-vault";

const USAGE = `Usage: oncobase links (--site <slug> | --vault <path>) [options]

Find links that will not resolve on the published site.

Options:
  --source <prefix>[,<prefix>]  Only check pages under these vault paths
  --redirects <file>[,<file>]   Treat links matching these redirect tables as working
  --no-history                  Do not use the vault's Git rename history for suggestions
  --moves <file>                Extra {"old/slug": "new/slug"} page moves Git did not record (folded pages)
  --emit-redirects <file>       Write redirect rules for pages that moved (from Git history)
  --exclude-redirects <prefix>[,<prefix>]  Old paths to leave out of --emit-redirects
  --kinds <kind>[,<kind>]       Report only: missing-page, missing-asset, missing-heading, missing-anchor, page-embed
  --json <file>                 Write every issue as JSON ("-" for stdout)
  --fix                         Rewrite links that have exactly one matching target
  --fix-withheld <reason>[,...] With --fix, also rewrite links it normally leaves for review
                                ("restricted page", "original transcript", "audit snapshot");
                                use only after a person approved it
  --limit <n>                   Issues to print per kind (default 50; 0 = all)`;

const args = process.argv.slice(2);
if (hasFlag(args, "--help") || hasFlag(args, "-h")) {
  console.log(USAGE);
  process.exit(0);
}

const site = readFlag(args, "--site");
const vaultFlag = readFlag(args, "--vault");
if (!site && !vaultFlag) {
  console.error(USAGE);
  process.exit(1);
}
const vaultPath = path.resolve(vaultFlag ?? loadConfig(site!).vaultPath);
const list = (flag: string) => readFlag(args, flag)?.split(",").map((value) => value.trim()).filter(Boolean);
const redirectPaths = list("--redirects") ?? [];
const redirects = redirectPaths.length
  ? redirectPaths.flatMap((file) => JSON.parse(fs.readFileSync(file, "utf8")) as RedirectRule[])
  : undefined;
const kinds = list("--kinds") as LinkIssueKind[] | undefined;
const limit = Number(readFlag(args, "--limit") ?? 50);
const jsonPath = readFlag(args, "--json");

const inventory = readVaultLinkInventory(vaultPath);
const gitHistory = hasFlag(args, "--no-history") ? null : readMoveHistory(vaultPath);
const movesPath = readFlag(args, "--moves");
const extraMoves = movesPath ? (JSON.parse(fs.readFileSync(movesPath, "utf8")) as Record<string, string>) : {};
const relativeBySlug = new Map(inventory.documents.map((document) => [document.slug, document.relativePath]));
const history = gitHistory || movesPath ? { files: new Map(gitHistory?.files) } : null;
for (const [from, to] of Object.entries(extraMoves)) {
  const target = relativeBySlug.get(to.replace(/\.(?:md|mdx)$/i, ""));
  if (!target) {
    console.error(`--moves: ${to} is not a page in the vault`);
    process.exit(1);
  }
  history!.files.set(/\.(?:md|mdx)$/i.test(from) ? from : `${from}.md`, target);
}
const emitRedirects = readFlag(args, "--emit-redirects");
if (emitRedirects) {
  if (!history) {
    console.error("--emit-redirects needs the vault's Git history.");
    process.exit(1);
  }
  const excluded = list("--exclude-redirects") ?? [];
  const rules = historicalRedirects(history, inventory.documents.map((document) => document.slug), {
    // Never shadow a route the app serves itself (e.g. /about/Index).
    exclude: (slug) => isAppRoute(slug) || excluded.some((prefix) => slug.startsWith(prefix)),
  });
  fs.writeFileSync(emitRedirects, `${JSON.stringify(rules, null, 2)}\n`);
  console.log(`Wrote ${rules.length} redirect rules to ${emitRedirects}`);
}
const assetMoves = new Map(
  [...(history?.files ?? [])].filter(([from]) => !/\.(?:md|mdx)$/i.test(from)),
);
const result = checkLinks(inventory.documents, inventory.assetPaths, {
  redirects,
  pageMoves: history ? pageMoves(history) : undefined,
  assetMoves,
  sources: list("--source"),
  vaultName: path.basename(vaultPath),
});
const issues = kinds ? result.issues.filter((issue) => kinds.includes(issue.kind)) : result.issues;

if (jsonPath) {
  const payload = JSON.stringify({ vault: vaultPath, ...result, issues }, null, 2);
  if (jsonPath === "-") console.log(payload);
  else fs.writeFileSync(jsonPath, `${payload}\n`);
}

const LABELS: Record<LinkIssueKind, string> = {
  "missing-page": "Links to pages that do not exist on the site",
  "missing-asset": "Links to files that are not in the vault",
  "missing-heading": "Links to headings on another page that do not exist",
  "missing-anchor": "Same-page #anchors with no matching heading (often converted-paper citations)",
  "page-embed": "Page embeds (![[note]]) the site cannot render",
};

function describe(issue: LinkIssue) {
  const where = `${issue.source}:${issue.line}:${issue.column}`;
  const parts = [`  ${where}  ${issue.raw.length > 140 ? `${issue.raw.slice(0, 137)}...` : issue.raw}`];
  parts.push(`      site resolves to: ${issue.resolved}`);
  if (issue.suggestion) parts.push(`      meant:            ${issue.suggestion}`);
  if (issue.candidates) parts.push(`      ambiguous:        ${issue.candidates.join(" | ")}`);
  if (issue.fixWithheld) parts.push(`      not auto-fixed:   ${issue.fixWithheld}`);
  return parts.join("\n");
}

if (jsonPath !== "-") {
  console.log(`Vault:  ${vaultPath}`);
  console.log(`Pages:  ${result.documents}, links checked: ${result.links}`);
  const byKind = new Map<LinkIssueKind, LinkIssue[]>();
  for (const issue of issues) byKind.set(issue.kind, [...(byKind.get(issue.kind) ?? []), issue]);
  if (issues.length === 0) console.log("No broken links found.");
  for (const [kind, group] of byKind) {
    const fixable = group.filter((issue) => issue.fix && !issue.fixWithheld).length;
    console.log(`\n${LABELS[kind]}: ${group.length}${fixable ? ` (${fixable} auto-fixable)` : ""}`);
    const folders = new Map<string, number>();
    for (const issue of group) {
      const folder = path.posix.dirname(issue.source);
      folders.set(folder, (folders.get(folder) ?? 0) + 1);
    }
    const top = [...folders].sort((a, b) => b[1] - a[1]).slice(0, 5);
    console.log(`  Most affected folders: ${top.map(([folder, count]) => `${folder} (${count})`).join(", ")}`);
    for (const issue of limit > 0 ? group.slice(0, limit) : group) console.log(describe(issue));
    if (limit > 0 && group.length > limit) console.log(`  ... ${group.length - limit} more (use --limit 0 or --json)`);
  }
}

if (hasFlag(args, "--fix")) {
  const approved = new Set(list("--fix-withheld") ?? []);
  for (const issue of issues) {
    if (issue.fixWithheld && approved.has(issue.fixWithheld)) delete issue.fixWithheld;
  }
  const changed = applyFixes(inventory.documents, issues);
  for (const [relativePath, text] of changed) {
    fs.writeFileSync(path.join(vaultPath, relativePath), text);
  }
  const fixed = issues.filter((issue) => issue.fix && !issue.fixWithheld && changed.has(issue.source)).length;
  const withheld = issues.filter((issue) => issue.fix && issue.fixWithheld);
  console.log(`\nFixed ${fixed} links in ${changed.size} files. Review with git diff before publishing.`);
  if (withheld.length) {
    const files = new Set(withheld.map((issue) => issue.source));
    console.log(`Left ${withheld.length} fixable links in ${files.size} restricted or record files for a person to review.`);
  }
} else {
  // exitCode, not exit(): exit() drops output still buffered for a pipe.
  const broken = issues.filter((issue) => issue.kind === "missing-page" || issue.kind === "missing-asset");
  process.exitCode = broken.length > 0 ? 1 : 0;
}
