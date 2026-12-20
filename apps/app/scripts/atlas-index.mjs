// bun scripts/atlas-index.mjs <OnCo source tree at 0aa23ed36>
// Index public identifiers and reverse links. Record bodies are read from Convex on selection.
import { resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
const read = (file) => import(resolve(process.argv[2], "src", file + ".ts"));
const { argumentGraph, namedSlices, decisionModels } = await read(
  "data/reasoning/index",
);
const { paperResults } = await read("data/paper-results");
const ids = (await read("data/paper-result-ids-v2")).paperResultIdsV2();
const corpus = (await read("lib/graph")).graph();
const kernel = argumentGraph();
const { compiledModelIds, buildCardEvidenceMeta } = await read(
  "lib/reasoning/decision-compiler",
);
const { COMPILED_DECISION_TOOLS } = await read("lib/compiled-decision-tools");
const nodes = new Map(),
  edges = [],
  papers = new Map(),
  doi = new Map(),
  results = new Map();
function add(key, type, title, detail, extra = {}) {
  nodes.set(key, {
    label: { key, type, title, detail },
    left: [],
    right: [],
    ...extra,
  });
}
function connect(a, b, relation) {
  edges.push([a, b, relation]);
}
const clean = (s) => (typeof s === "string" ? s.replaceAll("-", " ") : "");
for (const e of corpus.entities) {
  const key = "entity:" + e.id;
  add(
    key,
    e.kind,
    e.name,
    [e.year, e.journal, e.pmid, e.nct ?? e.nctId].filter(Boolean).join(" · "),
  );
  if (e.kind === "paper") {
    if (e.pmid) papers.set(e.pmid, e);
    if (e.doi) doi.set(e.doi.toLowerCase(), e);
    for (const t of e.trials || []) connect(key, "entity:" + t, "Trial");
  }
}

for (const t of corpus.entities.filter((e) => e.kind === "trial")) {
  for (const p of t.keyPapers || [])
    connect(
      "entity:" + (papers.get(p)?.id || p),
      "entity:" + t.id,
      "Key paper",
    );
  for (const l of t.links || []) {
    const p =
      doi.get(l.url?.split("doi.org/")[1]?.toLowerCase()) ||
      papers.get(l.url?.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/)?.[1]);

    if (p) connect("entity:" + p.id, "entity:" + t.id, "Citation");
  }
}
for (const [pmid, list] of Object.entries(paperResults)) {
  const paper = papers.get(pmid);
  const trial = corpus.byId.get(paper?.trials?.[0]);
  for (const [i, r] of list.entries()) {
    const id = ids[pmid][i],
      key = "result:" + pmid + "/" + id;
    results.set(id, key);
    const measure = r.measure === "hazard-ratio" ? "HR" : clean(r.measure);
    const rates = r.groups
      ?.map((g) => (typeof g.percent === "number" ? g.percent + "%" : ""))
      .filter(Boolean)
      .join(" vs ");
    const value =
      rates ||
      [measure, typeof r.estimate === "number" ? r.estimate : ""]
        .filter((x) => x !== "")
        .join(" ");
    const title = r.endpoint || clean(r.kind);
    const namedTrial = r.cohort
      ?.split("-")
      .map((_, i) =>
        corpus.byId.get(
          r.cohort
            .split("-")
            .slice(0, i + 1)
            .join("-"),
        ),
      )
      .filter((e) => e?.kind === "trial")
      .pop();
    const study =
      namedTrial?.aka?.find((a) => a.includes("/")) ||
      namedTrial?.name ||
      trial?.aka?.find((a) => a.includes("/")) ||
      trial?.name ||
      paper?.journal ||
      pmid;
    add(
      key,
      "result",
      title,
      [value, clean(r.cohort) || r.group].filter(Boolean).join(" · "),
      { paper: paper?.id },
    );
    Object.assign(nodes.get(key).label, {
      study,
      year: paper?.year,
      cohort: r.cohort,
      value,
      context: [
        r.adjustment,
        r.landmark?.value && [r.landmark.value, r.landmark.unit].join(" "),
        r.analysisSet || clean(r.cohort),
      ]
        .filter(Boolean)
        .join(" · "),
    });
    if (paper) connect(key, "entity:" + paper.id, "Source");
  }
}
for (const [name, slice] of namedSlices) {
  for (const c of slice.claims || []) {
    const key = "claim:" + c.id;
    const io = c.situation?.neoadjuvantImmunotherapy?.[0];
    const title = [
      c.intervention
        ?.map((term) => clean(term?.id ?? term))
        .filter(Boolean)
        .join(" + "),
      clean(c.outcome?.endpoint),
      io === "given"
        ? "after immunotherapy"
        : io === "not-given"
          ? "without prior immunotherapy"
          : "",
    ]
      .filter(Boolean)
      .join(" · ");
    const grade = kernel.gradeClaim(c.id);
    add(
      key,
      "claim",
      c.kind === "absence"
        ? "Evidence gap · " + c.statement
        : title || c.statement,
      c.statement,
      {
        slice: name,
        grade: {
          tier: grade.tier,
          start: grade.start,
          ledger: grade.ledger.map(({ domain, steps, reason }) => ({
            domain,
            steps,
            reason,
          })),
        },
      },
    );
    for (const e of c.evidence || [])
      connect(key, results.get(e.result), e.direction);
    for (const p of c.premises || []) connect(key, "claim:" + p, "Premise");
    for (const a of c.assumptions || []) {
      const k = "assumption:" + c.id + "/" + a.id;
      add(k, "assumption", a.statement, a.status, { body: a });
      connect(key, k, "Assumes");
      for (const f of a.from || []) connect(k, "claim:" + f, "From");
    }
  }
  for (const d of slice.defeaters || []) {
    const k = "defeater:" + name + "/" + d.id;
    add(k, "defeater", d.statement, d.status, { body: d });
    connect(k, "claim:" + d.target.claim, "Challenges");
    connect(k, results.get(d.basis?.result), "Based on");
  }
  for (const m of slice.decisions || []) {
    const k = "decision:" + name + "/" + m.id;
    add(k, "decision", m.title);
    for (const o of m.options)
      for (const f of ["argumentsFor", "argumentsAgainst", "uncertainties"])
        for (const a of o[f] || [])
          connect(k, "claim:" + (a.claim || a), "Decision input");
  }
}
for (const tool of COMPILED_DECISION_TOOLS) {
  if (!tool.compiled) continue;
  const selectedModels = new Set(compiledModelIds(tool.compiled));
  const models = decisionModels.filter((m) => selectedModels.has(m.id));
  const metadata = buildCardEvidenceMeta(
    kernel,
    tool.id,
    tool.cards.map((c) => c.id),
    models,
    tool.compiled.cards,
  );
  for (const card of tool.cards) {
    const meta = metadata[card.id];
    if (!meta) continue;
    const key = "card:" + tool.id + "/" + card.id;
    add(key, "card", card.title || clean(card.id), tool.title, { body: meta });
    for (const c of meta.claims) connect(key, "claim:" + c.id, clean(c.role));
    for (const model of models)
      for (const [name, s] of namedSlices)
        if (s.decisions?.some((m) => m.id === model.id))
          connect(key, "decision:" + name + "/" + model.id, "Model");
  }
}
for (const [a, b, relation] of edges) {
  const from = nodes.get(a),
    to = nodes.get(b);
  if (!from || !to || from.left.some((x) => x.key === b)) continue;
  from.left.push({ ...to.label, relation });
  to.right.push({ ...from.label, relation });
}
// Carry premise grades and study estimates with the parent to avoid a
// separate index download per premise when opening a claim.
for (const node of nodes.values()) {
  for (const link of node.left) {
    if (link.relation !== "Premise") continue;
    const premise = nodes.get(link.key);
    link.tier = premise.grade?.tier;
    link.estimates = premise.left
      .filter((r) => r.type === "result" && r.value)
      .map(({ key, study, value, title, context, relation }) => ({ key, study, value, title, context, relation }));
  }
}
const dir = resolve(import.meta.dirname, "../public/atlas/0aa23ed36");
mkdirSync(dir, { recursive: true });
function save(name, data) {
  writeFileSync(dir + "/" + name + ".gz", gzipSync(JSON.stringify(data)));
}
const bins = Array.from({ length: 48 }, () => ({}));
for (const [key, n] of nodes) {
  let h = 0;
  for (const c of key) h = (31 * h + c.charCodeAt(0)) >>> 0;
  bins[h % 48][key] = n;
}
bins.forEach((bin, i) => save(i, bin));
save(
  "catalog",
  Array.from(nodes.values(), (n) => n.label),
);
console.log(
  nodes.size,
  nodes
    .get("claim:capecitabine-os-residual-tnbc-without-io")
    .right.map((r) => r.key),
  nodes.get("entity:geicam-ciboma").right.length,
);
