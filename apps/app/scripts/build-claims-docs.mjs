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
import { highlightJsonHast } from "../src/pages/json-highlight.ts";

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

const EXPLORER_MOVED_ANCHORS = new Set([
  "as-built",
  "from-a-record-to-a-page",
  "what-a-browser-reads",
  "what-is-live",
  "measured-scale",
  "validate-entities",
  "read-the-sync",
  "count-the-git-corpus",
  "count-the-graph",
  "target",
]);

/** Where a link in `doc` should go: a doc page (site-relative or absolute), GitHub at the pin, or unchanged. */
function resolveLink(doc, href, absolute) {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("//")) return href;
  const [target, hash] = href.split("#");
  const file = path.posix.normalize(path.posix.join(path.posix.dirname(doc.source), target)).replace(/\/$/, "");
  const published = bySource.get(file);
  if (published) {
    const slug = published.slug === "architecture" && hash && EXPLORER_MOVED_ANCHORS.has(hash) ? "explorer" : published.slug;
    if (!absolute && slug === doc.slug && hash) return `#${hash}`;
    return `${absolute ? site : ""}/claims/docs/${slug}${hash ? `#${hash}` : ""}`;
  }
  const kind = kindOf(file);
  if (kind === "missing") throw new Error(`${doc.source}: link to ${href} resolves to ${file}, which is not at ${commit}`);
  return `${repo}/${kind === "tree" ? "tree" : "blob"}/${commit}/${file}${hash ? `#${hash}` : ""}`;
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<!doctype html><html><body></body></html>");
await page.addScriptTag({ content: readFileSync(path.join(appDir, "../../node_modules/mermaid/dist/mermaid.min.js"), "utf8") });
// Two color-coded drawings of each diagram: light and dark palettes matched to landing.css / claims.css
// (--lp-* and --ce-* tokens), so diagrams stay legible and consistent on both themes and in the modal.
const themes = {
  light: { theme: "base", themeVariables: {
    background: "#ffffff", primaryColor: "#eef2ff", primaryTextColor: "#1a1a2e", primaryBorderColor: "#4f46e5",
    lineColor: "#5b6072", textColor: "#1a1a2e", clusterBkg: "#f8f9fa", clusterBorder: "#cbd5e1", titleColor: "#1a1a2e",
    edgeLabelBackground: "#ffffff", secondaryColor: "#f8f9fa", tertiaryColor: "#eef2ff",
  } },
  dark: { theme: "base", themeVariables: {
    background: "#161625", primaryColor: "#202036", primaryTextColor: "#ececf4", primaryBorderColor: "#818cf8",
    lineColor: "#a0a4b8", textColor: "#ececf4", clusterBkg: "#1b1b2d", clusterBorder: "#3a3a58", titleColor: "#c7c9d9",
    edgeLabelBackground: "#161625", secondaryColor: "#202036", tertiaryColor: "#1b1b2d", darkMode: true,
  } },
};

const diagramPalette = {
  light: {
    source: "fill:#e6f6f4,stroke:#08786e,stroke-width:1.6px,color:#0b3b36",
    core: "fill:#eef2ff,stroke:#4f46e5,stroke-width:1.6px,color:#1e1b4b",
    guard: "fill:#fef3e2,stroke:#a95605,stroke-width:1.6px,color:#4a2502",
    check: "fill:#fcecef,stroke:#b13956,stroke-width:1.6px,color:#4c1122",
    output: "fill:#f3ecfb,stroke:#7d42b5,stroke-width:1.6px,color:#2e1065",
  },
  dark: {
    source: "fill:#112e2d,stroke:#5cd8be,stroke-width:1.6px,color:#e6fbf7",
    core: "fill:#1e2246,stroke:#818cf8,stroke-width:1.6px,color:#eef2ff",
    guard: "fill:#302315,stroke:#ffbd6a,stroke-width:1.6px,color:#fff5e6",
    check: "fill:#331824,stroke:#ff91ab,stroke-width:1.6px,color:#ffeef3",
    output: "fill:#271a3d,stroke:#cba0ff,stroke-width:1.6px,color:#f5eeff",
  },
};

const roleLabels = {
  source: { label: "Sources & inputs", tone: "teal" },
  core: { label: "Core records & engine", tone: "accent" },
  guard: { label: "Assumptions & rules", tone: "amber" },
  check: { label: "Checks, defeaters & gates", tone: "rose" },
  output: { label: "Decisions & surfaces", tone: "violet" },
};

/** Semantic role assignment for each node in each doc's Mermaid flowchart. */
const diagramRoles = {
  architecture: {
    source: ["P", "X", "R", "E"],
    core: ["G"],
    guard: ["L", "K"],
    check: ["V"],
    output: ["C", "S", "A", "CX", "EX"],
  },
  ingestion: {
    source: ["W", "R", "RV", "PM"],
    core: ["G"],
    guard: ["Q", "PL", "AU"],
    check: ["CR", "SV", "GT"],
    output: ["RC", "MG", "AR"],
  },
  "argument-graph": {
    source: ["PR", "B", "CO", "Q"],
    core: ["EL", "CL", "AB"],
    guard: ["AS"],
    check: ["D"],
    output: ["O", "DM", "MI", "CN"],
  },
  kernel: {
    source: ["D", "S"],
    core: ["G", "R", "E"],
    guard: ["T", "B"],
    check: ["PS"],
    output: ["P", "API", "C", "L"],
  },
  compiler: {
    source: ["M", "CF", "G"],
    core: ["C", "T"],
    guard: ["E"],
    check: ["X"],
    output: ["CL", "B"],
  },
  evals: {
    source: ["F"],
    core: ["R", "S"],
    check: ["X"],
    output: ["A", "E"],
  },
};

function colorizeMermaid(source, slug, variant) {
  const roles = diagramRoles[slug];
  if (!roles) return source;
  const palette = diagramPalette[variant];
  const lines = [source.trimEnd()];
  for (const [role, ids] of Object.entries(roles)) {
    if (!ids.length) continue;
    lines.push(`  classDef role_${role} ${palette[role]}`);
    lines.push(`  class ${ids.join(",")} role_${role}`);
  }
  return lines.join("\n");
}

const renderMermaid = (source, slug, id, variant) => page.evaluate(async ([text, svgId, options]) => {
  window.mermaid.initialize({
    startOnLoad: false, securityLevel: "strict", htmlLabels: false, flowchart: { htmlLabels: false, curve: "basis" },
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif", ...options,
  });
  return (await window.mermaid.render(svgId, text)).svg;
}, [colorizeMermaid(source, slug, variant), id, themes[variant]]);
/** The node labels of a flowchart, in order, for the image's alt text. */
const labelsOf = (source) => [...new Set([...source.matchAll(/\[([^\]]+)\]/g)].map((m) => m[1]))];

const index = [];
let explorerTailHtml = "";
let explorerTailMd = "";
let explorerTailHeadings = [];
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
    rendered.push({
      light: await renderMermaid(source, doc.slug, `${doc.slug}-diagram-${i + 1}`, "light"),
      dark: await renderMermaid(source, doc.slug, `${doc.slug}-diagram-${i + 1}-dark`, "dark"),
    });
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
        const activeRoles = Object.keys(diagramRoles[doc.slug] ?? {}).filter((r) => diagramRoles[doc.slug][r].length > 0);
        const legend = activeRoles.length ? [{
          type: "element",
          tagName: "ul",
          properties: { className: ["cd-diagram-legend"], ariaLabel: "Diagram color key" },
          children: activeRoles.map((role) => ({
            type: "element",
            tagName: "li",
            properties: { "data-tone": roleLabels[role].tone },
            children: [
              { type: "element", tagName: "i", properties: { ariaHidden: "true" }, children: [] },
              { type: "text", value: roleLabels[role].label },
            ],
          })),
        }] : [];
        // Each diagram fits the column so it reads as a whole; the link opens a themed full-size modal.
        parent.children[i] = { type: "element", tagName: "figure", properties: { className: ["cd-diagram"] }, children: [
          image("light"), image("dark"),
          { type: "element", tagName: "figcaption", properties: {}, children: [...legend, open("light"), open("dark")] },
        ] };
        return "skip";
      }
      if (code?.properties.className?.some((c) => c === "language-json" || c === "language-jsonc")) {
        code.children = highlightJsonHast(textOf(code));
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
  let html = unified().use(rehypeStringify).stringify(hast);
  if (doc.slug === "architecture") {
    const split = html.indexOf('<h2 id="as-built">');
    if (split >= 0) {
      explorerTailHtml = html.slice(split);
      explorerTailHeadings = headings.filter((h) => EXPLORER_MOVED_ANCHORS.has(h.id));
    }
  } else if (doc.slug === "explorer" && explorerTailHtml) {
    html = `${html}\n${explorerTailHtml}`;
    headings.push(...explorerTailHeadings);
  }
  writeFileSync(path.join(outDir, `${doc.slug}.html`), html);

  const twinLinks = markdown.replace(/\]\(([^)\s]+)\)/g, (all, href) => `](${resolveLink(doc, href, true)})`);
  const header = `> From OnCo's technical docs, pinned to commit [\`${claimsDocsPin.commit}\`](${repo}/tree/${commit}), with counts measured at \`${claimsDocsPin.measuredAt}\`.\n> Source: [${doc.source}](${sourceUrl}). Page: ${site}/claims/docs/${doc.slug}\n\n`;
  let twin = twinLinks.replace(/^(# .*\n)/, `$1\n${header}`);
  if (doc.slug === "architecture") {
    const irMd = readFileSync(path.join(appDir, "scripts/claims-docs-architecture-ir.md"), "utf8").trim();
    const asBuiltIndex = twin.indexOf("## As built");
    const headingEnd = twin.indexOf("\n\n", twin.indexOf("> Source:")) + 2;
    if (asBuiltIndex > headingEnd) {
      explorerTailMd = twin.slice(asBuiltIndex).trim();
      twin = `${twin.slice(0, headingEnd)}${irMd}\n`;
    }
  } else if (doc.slug === "explorer" && explorerTailMd) {
    twin = `${twin.trimEnd()}\n\n${explorerTailMd}\n`;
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
