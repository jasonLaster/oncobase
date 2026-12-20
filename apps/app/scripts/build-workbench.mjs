import { studyLinks } from "./workbench-studies.mjs";
// Run with Bun from a clean OnCo checkout at the public Explorer edition.
// bun /path/to/build-workbench.mjs /path/to/apps/app
// Only publish derived grades, references and card bindings. Paper text stays in Convex.
import { readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
const root = resolve(process.argv[2]);
const commit = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const dir = join(root, "public/workbench", commit.slice(0, 9));
const { argumentGraph, decisionModels, namedSlices } = await import(resolve("src/data/reasoning/index.ts"));
const { buildCardEvidenceMeta, compiledModelIds } = await import(
  resolve("src/lib/reasoning/decision-compiler.ts")
);
const { COMPILED_DECISION_TOOLS } = await import(resolve("src/lib/compiled-decision-tools.ts"));
const { canonical } = await import(resolve("packages/convex-mirror/convex/lib/canonical.js"));
// Match the JSON wire representation Convex hashes. Optional fields are
// omitted on objects, but an absent array element occupies a null slot.
function wireValue(value) {
  if (Array.isArray(value)) return Array.from(value, (entry) => wireValue(entry ?? null));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .map(([key, field]) => [key, wireValue(field)]));
}
const rev = (value) =>
  createHash("sha256")
    .update(canonical(wireValue(value)))
    .digest("hex");
const graph = argumentGraph();
const links = new Map(),
  cards = new Map();
function add(map, id, value) {
  if (!map.has(id)) map.set(id, []);
  map.get(id).push(value);
}
for (const claim of graph.claims.values()) for (const id of claim.premises) add(links, id, claim.id);
for (const tool of COMPILED_DECISION_TOOLS) {
  const models = compiledModelIds(tool.compiled).flatMap((id) => decisionModels.filter((m) => m.id === id));
  const metadata = buildCardEvidenceMeta(
    graph,
    tool.id,
    tool.cards.map((c) => c.id),
    models,
    tool.compiled.cards,
  );
  for (const [card, m] of Object.entries(metadata)) {
    const entry = {
      tool: tool.id,
      card,
      tier: m.tier,
      rule: m.tierRule,
      claims: m.claims.map(({ id, tier, role }) => ({ id, tier, role })),
      binding: tool.compiled.cards?.[card],
    };
    for (const c of m.claims) add(cards, c.id, entry);
  }
}
const buckets = Array.from({ length: 64 }, () => Object.create(null));
let count = 0;
for (const [slice, data] of namedSlices)
  for (const c of data.claims) {
    if (!graph.claims.has(c.id)) continue;
    const key = slice + "/" + c.id;
    const digest = rev(c);
    const { start, tier, basis, ledger, primaryLines } = graph.gradeClaim(c.id);
    buckets[parseInt(digest.slice(0, 2), 16) % buckets.length][key] = {
      rev: digest,
      start,
      tier,
      basis,
      primaryLines,
      ledger: ledger.map(({ domain, steps, reason, basis }) => ({ domain, steps, reason, basis })),
      backlinks: links.get(c.id) ?? [],
      cards: cards.get(c.id) ?? [],
    };
    count++;
  }
for (const [i, b] of buckets.entries())
  writeFileSync(join(dir, i + ".gz"), gzipSync(JSON.stringify(b), { level: 9 }));
await Bun.write(
  join(root, "src/pages/workbench-data/edition.json"),
  JSON.stringify(
    {
      commit,
      count,
      buckets: buckets.length,
      configs: readdirSync("src/data/compiled-tools")
        .filter((f) => f.endsWith(".ts") && f !== "index.ts")
        .map((f) => f.slice(0, -3))
        .sort(),
    },
    null,
    2,
  ) + "\n",
);
// The public search functions cap the number of hits. A key directory enables
// exhaustive paging without shipping record bodies or issuing whole-table scans.
const { graph: catalogue } = await import(resolve("src/lib/graph.ts"));
const { paperResults } = await import(resolve("src/data/paper-results.ts"));
const { cohortProtocols } = await import(
  resolve("src/data/reasoning/enrolment-envelopes-pool-closure-2026-12.ts")
);
const entities = catalogue().entities.map((e) => [e.kind, e.id, e.name]);
const evidence = [],
  citations = new Map();
for (const [slice, s] of namedSlices) {
  evidence.push(["slice", slice]);
  for (const [name, kind] of Object.entries({
    claims: "claim",
    defeaters: "defeater",
    decisions: "decision-model",
    cohorts: "cohort",
    inputs: "model-input",
    bindings: "binding",
    consumers: "consumer",
  })) {
    for (const row of s[name] ?? []) {
      const key =
        slice +
        "/" +
        (name === "bindings" ? row.result : name === "consumers" ? row.tool + "#" + row.card : row.id);
      evidence.push([kind, key]);
      if (name === "claims")
        for (const line of row.evidence ?? []) if (line.result) add(citations, line.result, key);
    }
  }
}
for (const protocol of cohortProtocols)
  evidence.push(["cohort-protocol", protocol.trial + "/" + protocol.cohorts[0]]);
for (const [pmid, rows] of Object.entries(paperResults))
  rows.forEach((r, i) => evidence.push(["paper-result", pmid + "/" + (r.id || "@" + i)]));
for (const [name, data] of Object.entries({
  studies: studyLinks(catalogue().entities),
  entities,
  evidence,
  citations: Object.fromEntries(citations),
})) {
  console.log(name, Object.keys(data).length);
  writeFileSync(join(dir, name + ".gz"), gzipSync(JSON.stringify(data), { level: 9 }));
}
