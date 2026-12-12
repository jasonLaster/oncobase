import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { mkdir } from "node:fs/promises";
import { renderMermaidSVG, THEMES } from "beautiful-mermaid";

const vault = resolve(
  process.argv[2] ?? join(homedir(), "src/projects/diana-tnbc/obsidian"),
);
const graphs = new Map<string, string>();
let count = 0;
for (const dir of ["wiki", "sources", "project-management"]) {
  const paths = [
    ...new Bun.Glob("**/*.md").scanSync({ cwd: join(vault, dir) }),
  ].sort();
  for (const file of paths) {
    const path = join(dir, file);
    const md = readFileSync(join(vault, path), "utf8");
    for (const m of md.matchAll(
      /^ *```mermaid *\r?\n([\s\S]*?)^ *``` *\r?$/gm,
    )) {
      count++;
      const graph = m[1].trim();
      if (!graphs.has(graph))
        graphs.set(graph, path + ":" + md.slice(0, m.index).split("\n").length);
    }
  }
}

// Cover rare syntax first, then maximize distance to the nearest selected graph.
const pool = [...graphs].map(([graph, path]) => {
  const kind = graph.match(/^(?:flowchart +\w+|gantt)/m)?.[0] ?? "other";
  const edges = graph.match(/-->|-\.->|==>/g)?.length ?? 0;
  const features = Object.entries({
    groups: /^\s*subgraph/m,
    decision: /\w\{(?!init)/,
    classes: /classDef/,
    styles: /^\s*style /m,
    breaks: /<br/,
    dotted: /-\.->/,
    init: /%%\{init/,
    emoji: /\p{Extended_Pictographic}/u,
    "edge text": /\|[^|\n]+\|/,
    rounded: /\w\(/,
    "long text": /\[[^\]\n]{80}/,
    merge: / & /,
  })
    .filter(([, pattern]) => pattern.test(graph))
    .map(([name]) => name);
  return { graph, path, kind, edges, features };
});
const selected: typeof pool = [];
const distance = (a: (typeof pool)[number], b: (typeof pool)[number]) =>
  +(a.kind !== b.kind) * 4 +
  Math.abs(Math.log((1 + a.edges) / (1 + b.edges))) +
  Math.abs(Math.log(a.graph.length / b.graph.length)) +
  (2 * new Set([...a.features, ...b.features]).size -
    a.features.length - b.features.length);
function take(item: (typeof pool)[number]) {
  selected.push(item);
  pool.splice(pool.indexOf(item), 1);
}
if (!pool.length) throw Error("No Mermaid fences found");
take(
  pool
    .filter((x) => x.edges >= 3 && x.edges <= 6 && x.kind === "flowchart TD")
    .sort((a, b) => a.graph.length - b.graph.length)[0] ?? pool[0],
);
for (const item of pool.filter((x) => x.kind === "gantt")) take(item);
if (pool.length) take(pool.reduce((a, b) => (a.edges > b.edges ? a : b)));
while (pool.length && selected.length < 16) {
  const score = (x: (typeof pool)[number]) =>
    Math.min(...selected.map((y) => distance(x, y)));
  take(pool.reduce((best, x) => (score(x) > score(best) ? x : best)));
}
export const samples = selected.map((item) => {
  let alternative;
  if (item.kind.startsWith("flowchart")) {
    try {
      alternative = ["github-light", "github-dark"].map((theme) =>
        renderMermaidSVG(item.graph, THEMES[theme]).replace(
          /@import[^;]+;/g,
          "",
        ),
      );
    } catch {
      /* Display unsupported examples in place. */
    }
  }
  return { ...item, alternative };
});
const build = await Bun.build({
  entrypoints: [join(import.meta.dir, "page.tsx")],
  target: "browser",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
});
if (!build.success) throw new AggregateError(build.logs);
const dir = resolve(import.meta.dir, "../../../.local/mermaid");
await mkdir(dir, { recursive: true, mode: 0o700 });
const css = await Bun.file(join(import.meta.dir, "../src/styles.css")).text();
const styles = await Bun.file(join(import.meta.dir, "page.css")).text();
const data = JSON.stringify({ samples, count, unique: graphs.size }).replaceAll(
  "<",
  "\\u003c",
);
const script = (await build.outputs[0].text()).replace(
  /<\/script/gi,
  "<\\/script",
);
await Bun.write(
  join(dir, "index.html"),
  `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:"><title>Mermaid · Reader eval</title><style>${css}\n${styles}</style><body><div id="root"></div><script>window.corpus=${data}</script><script>${script}</script></body></html>`,
);
console.log(count, graphs.size, join(dir, "index.html"));
console.table(
  samples.map((x) => [x.kind, x.edges, x.features.join(" "), !!x.alternative]),
);
