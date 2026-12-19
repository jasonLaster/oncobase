#!/usr/bin/env node
// Renders OnCo's technical docs for /claims/docs on oncobase.io, from OnCo at the pinned commit.
//
//   node scripts/build-claims-docs.mjs [path to an OnCo checkout, default ~/src/projects/onco-reference]
//
// It reads each doc with `git show <commit>:<path>` (the checkout's working tree is never touched) and writes:
//   public/claims-docs/<slug>.html     the article as an HTML fragment, fetched by ClaimsDocsPage
//   public/claims-docs/<slug>-<n>.svg  each mermaid diagram, rendered here so no mermaid runtime ships
//   public/claims-docs-<slug>.md       the markdown twin, links made absolute
//   public/claims-docs.md              the index twin
// Relative links to another published doc point at its page; every other repository link points at
// GitHub at the pinned commit.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chromium } from "@playwright/test";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import remarkRehype from "remark-rehype";
import rehypeRaw from "rehype-raw";
import rehypeSlug from "rehype-slug";
import rehypeStringify from "rehype-stringify";
import { visit } from "unist-util-visit";
import { claimsDocs, claimsDocsPin } from "../src/claims-docs-routes.ts";

const onco = process.argv[2] ?? path.join(homedir(), "src/projects/onco-reference");
const git = (...args) => execFileSync("git", ["-C", onco, ...args], { encoding: "utf8", maxBuffer: 64 << 20 });
const commit = git("rev-parse", `${claimsDocsPin.commit}^{commit}`).trim();
const repo = "https://github.com/jasonLaster/OnCo";
const site = "https://oncobase.io";
const appDir = path.resolve(import.meta.dirname, "..");
const outDir = path.join(appDir, "public/claims-docs");
rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const bySource = new Map(claimsDocs.map((doc) => [doc.source, doc]));
const kinds = new Map();
const kindOf = (file) => {
  if (!kinds.has(file)) {
    try { kinds.set(file, git("cat-file", "-t", `${commit}:${file}`).trim()); } catch { kinds.set(file, "missing"); }
  }
  return kinds.get(file);
};

/** Where a link in `doc` should go: a doc page (site-relative or absolute), GitHub at the pin, or unchanged. */
function resolveLink(doc, href, absolute) {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("//")) return href;
  const [target, hash] = href.split("#");
  const file = path.posix.normalize(path.posix.join(path.posix.dirname(doc.source), target)).replace(/\/$/, "");
  const published = bySource.get(file);
  if (published) return `${absolute ? site : ""}/claims/docs/${published.slug}${hash ? `#${hash}` : ""}`;
  const kind = kindOf(file);
  if (kind === "missing") throw new Error(`${doc.source}: link to ${href} resolves to ${file}, which is not at ${commit}`);
  return `${repo}/${kind === "tree" ? "tree" : "blob"}/${commit}/${file}${hash ? `#${hash}` : ""}`;
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<!doctype html><html><body></body></html>");
await page.addScriptTag({ content: readFileSync(path.join(appDir, "../../node_modules/mermaid/dist/mermaid.min.js"), "utf8") });
// Two drawings of each diagram: the neutral theme for light pages, and one in the dark landing palette
// (landing.css) so a dark page shows no white card.
const themes = {
  light: { theme: "neutral" },
  dark: { theme: "base", themeVariables: {
    background: "#161625", primaryColor: "#202036", primaryTextColor: "#ececf4", primaryBorderColor: "#4b4b6e",
    lineColor: "#a0a4b8", textColor: "#ececf4", clusterBkg: "#1b1b2d", clusterBorder: "#3a3a58", titleColor: "#c7c9d9",
    edgeLabelBackground: "#161625", secondaryColor: "#202036", tertiaryColor: "#1b1b2d", darkMode: true,
  } },
};
const renderMermaid = (source, id, variant) => page.evaluate(async ([text, svgId, options]) => {
  window.mermaid.initialize({
    startOnLoad: false, securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false, curve: "basis" },
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif", ...options,
  });
  return (await window.mermaid.render(svgId, text)).svg;
}, [source, id, themes[variant]]);
/** The node labels of a flowchart, in order, for the image's alt text. */
const labelsOf = (source) => [...new Set([...source.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]))];

const index = [];
for (const doc of claimsDocs) {
  const markdown = git("show", `${commit}:${doc.source}`);
  const sourceUrl = `${repo}/blob/${commit}/${doc.source}`;
  let diagrams = 0;
  const svgs = [];
  const headings = [];
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown);
  // Render the diagrams first, since the hast pass is synchronous.
  visit(tree, "code", (node) => { if (node.lang === "mermaid") svgs.push(node.value); });
  const rendered = [];
  for (const [i, source] of svgs.entries()) {
    rendered.push({ light: await renderMermaid(source, `${doc.slug}-diagram-${i + 1}`, "light"), dark: await renderMermaid(source, `${doc.slug}-diagram-${i + 1}-dark`, "dark") });
  }

  const hast = await unified().use(remarkRehype, { allowDangerousHtml: true }).use(rehypeRaw).use(rehypeSlug).run(tree);
  visit(hast, "element", (node, i, parent) => {
    if (node.tagName === "h1" && parent) { parent.children.splice(i, 1); return i; }
    if (node.tagName === "h2") headings.push({ id: node.properties.id, text: textOf(node) });
    if (node.tagName === "a" && typeof node.properties.href === "string") {
      node.properties.href = resolveLink(doc, node.properties.href, false);
      if (/^https?:/.test(node.properties.href)) Object.assign(node.properties, { target: "_blank", rel: "noopener noreferrer" });
    }
    if (node.tagName === "pre" && parent) {
      const code = node.children.find((child) => child.tagName === "code");
      if (code?.properties.className?.includes("language-mermaid")) {
        const n = ++diagrams;
        const files = { light: `${doc.slug}-${n}.svg`, dark: `${doc.slug}-${n}-dark.svg` };
        for (const variant of ["light", "dark"]) writeFileSync(path.join(outDir, files[variant]), rendered[n - 1][variant]);
        const [, w, h] = rendered[n - 1].light.match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/) ?? [];
        const width = Math.round(Number(w)), height = Math.round(Number(h));
        const alt = `Diagram: ${labelsOf(svgs[n - 1]).join("; ")}.`;
        // The page shows one of the two images by theme (claims-docs.css); a hidden lazy image is never fetched.
        const image = (variant) => ({ type: "element", tagName: "img", properties: {
          className: [`cd-${variant}`], src: `/claims-docs/${files[variant]}`, alt, width, height, loading: "lazy", decoding: "async",
        }, children: [] });
        const open = (variant) => ({ type: "element", tagName: "a", properties: {
          className: [`cd-${variant}`], href: `/claims-docs/${files[variant]}`, target: "_blank", rel: "noopener",
        }, children: [{ type: "text", value: "Open the diagram full size" }] });
        // Each diagram fits the column so it reads as a whole; the link opens it at full size for its labels.
        parent.children[i] = { type: "element", tagName: "figure", properties: { className: ["cd-diagram"] }, children: [
          image("light"), image("dark"),
          { type: "element", tagName: "figcaption", properties: {}, children: [open("light"), open("dark")] },
        ] };
        return "skip";
      }
    }
  });
  // Wide tables scroll inside their own box. A separate pass, so the links inside them were rewritten above.
  visit(hast, "element", (node, i, parent) => {
    if (node.tagName !== "table" || !parent) return;
    parent.children[i] = { type: "element", tagName: "div", properties: { className: ["cd-table"] }, children: [node] };
    return "skip";
  });
  const html = unified().use(rehypeStringify).stringify(hast);
  writeFileSync(path.join(outDir, `${doc.slug}.html`), html);

  const twinLinks = markdown.replace(/\]\(([^)\s]+)\)/g, (all, href) => `](${resolveLink(doc, href, true)})`);
  const header = `> From OnCo's technical docs, pinned to commit [\`${claimsDocsPin.commit}\`](${repo}/tree/${commit}), with counts measured at \`${claimsDocsPin.measuredAt}\`.\n> Source: [${doc.source}](${sourceUrl}). Page: ${site}/claims/docs/${doc.slug}\n\n`;
  let twin = twinLinks.replace(/^(# .*\n)/, `$1\n${header}`);
  if (doc.slug === "architecture") {
    const irMd = readFileSync(path.join(appDir, "scripts/claims-docs-architecture-ir.md"), "utf8").trim();
    const asBuiltIndex = twin.indexOf("## As built");
    const headingEnd = twin.indexOf("\n\n", twin.indexOf("> Source:")) + 2;
    if (asBuiltIndex > headingEnd) {
      twin = `${twin.slice(0, headingEnd)}${irMd}\n\n${twin.slice(asBuiltIndex)}`;
    }
  }
  writeFileSync(path.join(appDir, `public/claims-docs-${doc.slug}.md`), twin);
  index.push({ ...doc, headings, diagrams });
  console.log(`${doc.slug}: ${html.length} bytes, ${diagrams} diagram(s), ${headings.length} sections`);
}
await browser.close();

writeFileSync(path.join(appDir, "public/claims-docs.md"), [
  "# Claims engine docs",
  "",
  `OnCo's technical documentation, pinned to commit [\`${claimsDocsPin.commit}\`](${repo}/tree/${commit}), with counts measured at \`${claimsDocsPin.measuredAt}\`. Each page is also served as markdown.`,
  "",
  ...index.map((doc) => `- [${doc.title}](${site}/claims-docs-${doc.slug}.md): ${doc.summary} Page: ${site}/claims/docs/${doc.slug}`),
  "",
].join("\n"));

function textOf(node) {
  return node.type === "text" ? node.value : (node.children ?? []).map(textOf).join("");
}
