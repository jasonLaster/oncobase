// Builds src/pages/claims-reasoning-snapshot.json for /claims/reasoning.
//
// This runs inside an OnCo checkout, not here. It reads the argument graph at the
// pinned commit and prints the figures the page shows, so every number on the page
// comes from the engine itself:
//
//   git -C <onco> worktree add --detach /tmp/onco-49af03d02 49af03d02432be8b8d74f305b08f19ea49f93534
//   cp -cR <onco>/node_modules /tmp/onco-49af03d02/node_modules
//   cp scripts/claims-reasoning-snapshot.onco.mjs /tmp/onco-49af03d02/scripts/reasoning/
//   cd /tmp/onco-49af03d02 && npx tsx scripts/reasoning/claims-reasoning-snapshot.onco.mjs > snapshot.json
//
// The impact reports are the unmodified OnCo command, run in the same checkout:
//   npx tsx scripts/reasoning/report.ts --impact <result-id>
import { execFileSync } from "node:child_process";
import { argumentData, argumentGraph, decisionModels } from "../../src/data/reasoning";
import { graph } from "../../src/lib/graph";
import { cancerParentsFrom } from "../../src/lib/reasoning/argument";
import { allAssumptions, legacyTranslationClaims } from "../../src/lib/reasoning/transferability";

const COMMIT = "49af03d02432be8b8d74f305b08f19ea49f93534";
const g = argumentGraph().setCancerParents(cancerParentsFrom(graph().kind("cancer")));
const claims = [...g.claims.values()];
const count = (items, key) => items.reduce((acc, x) => ((acc[key(x)] = (acc[key(x)] ?? 0) + 1), acc), {});

// A copy of the graph with one defeater marked resolved: what its grade would be if the doubt were answered.
function resolving(defeaterId) {
  return g.derive({
    claims, bindings: [...g.bindings.values()], cohorts: [...g.cohorts.values()], consumers: g.consumers, inputs: g.inputs,
    defeaters: g.defeaters.map(d => d.id === defeaterId ? { ...d, status: "resolved", resolution: { statement: "Hypothetical, to show the effect on the grade." } } : d),
  });
}
const ledger = grade => ({
  tier: grade.tier, start: grade.start, basis: grade.basis,
  entries: grade.ledger.map(e => ({ domain: e.domain, steps: e.steps, status: e.status, reason: e.reason })),
});
const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, o[k]]));
const result = id => {
  const cited = g.results.get(id);
  const r = cited.result;
  return { id, pmid: cited.pmid, ...pick(r, ["estimate", "confidenceInterval", "groups", "endpoint", "group", "referenceGroup", "supersedes", "timeOrigin", "cohort"]),
    followUp: r.followUp && `${r.followUp.statistic} ${r.followUp.value} ${r.followUp.unit}`, source: r.source && pick(r.source, ["section", "location", "text"]) };
};

const held = allAssumptions(g);
const aimed = g.defeaters.filter(d => "assumption" in d.target);

// 1. Kinds.
const kinds = count(claims, c => c.kind);

// 2. Transfer: the worked example and the defeater whose resolution moves a grade.
const TRANSFER = "capecitabine-effect-carries-over-after-io";
const TRANSFER_DEFEATER = "capecitabine-after-io-extrapolation-untested";
const ADC = "mhrpos-adc-translation";
const ADC_DEFEATER = "mhrpos-shared-payload-class";
const adcRef = { claim: ADC, assumption: "sensitivity-unchanged-after-first-conjugate" };
const transferRef = { claim: TRANSFER, assumption: "ratio-holds-after-io" };
const aimedEffect = aimed.map(d => ({ id: d.id, claim: d.target.claim, assumption: d.target.assumption, status: d.status,
  tier: g.gradeClaim(d.target.claim).tier, tierIfResolved: resolving(d.id).gradeClaim(d.target.claim).tier }));

// 3. Certainty and supersession.
const DFS = "capecitabine-dfs-residual-tnbc-without-io";
const chain = [];
for (let id = "olympia-idfs-hr-neoadjuvant-2026"; id; id = g.results.get(id)?.result.supersedes) chain.push(id);

// 4. Compositions.
const compositions = g.inputs.filter(i => i.composition).map(i => {
  const e = g.composeEstimate(i);
  return { id: i.id, use: i.use, claim: i.claim, label: i.label, derivation: i.derivation, standing: g.inputStanding(i).verdict, status: e.evaluation.status,
    central: Math.round(e.central * 10) / 10,
    scenarios: e.evaluation.scenarios.map(s => ({ kind: s.kind, end: s.end, assumption: s.assumption && `${s.assumption.claim}/${s.assumption.assumption}`, failsTo: s.failsTo,
      value: s.value === undefined ? undefined : Math.round(s.value * 10) / 10, range: s.range?.map(v => Math.round(v * 10) / 10), components: s.components })),
    notes: e.evaluation.notes.map(n => pick(n, ["code", "severity", "detail"])), caps: e.evaluation.caps.map(n => pick(n, ["code", "severity", "detail"])) };
});

// 5. Impact: the unmodified report command.
const impact = Object.fromEntries(["create-x-dfs-hr-tnbc", "olympia-idfs-hr-neoadjuvant-2026", "mhrpos-tropics-os"].map(id =>
  [id, JSON.parse(execFileSync("npx", ["tsx", "scripts/reasoning/report.ts", "--impact", id], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }))]));

console.log(JSON.stringify({
  asOf: "2026-12-18",
  source: { repo: "jasonLaster/OnCo", commit: COMMIT, script: "apps/app/scripts/claims-reasoning-snapshot.onco.mjs" },
  counts: {
    registryClaims: argumentData.claims.length, registryTypedAssumptions: argumentData.claims.flatMap(c => c.assumptions ?? []).length,
    registryTypedClaims: argumentData.claims.filter(c => c.assumptions?.length).length,
    claims: claims.length, results: g.results.size, defeaters: g.defeaters.length, inputs: g.inputs.length, decisionModels: decisionModels.length,
    kinds, typedAssumptions: held.length, typedClaims: new Set(held.map(h => h.ref.claim)).size,
    assumptionKinds: count(held, h => h.assumption.kind), untypedTranslations: legacyTranslationClaims(g).length,
    defeatersAimedAtAssumption: aimed.length, assumptionAuditFindings: g.assumptionAudit().length,
    supersededResults: [...g.results.keys()].filter(id => g.supersededBy(id)).length, composedInputs: compositions.length,
  },
  transfer: {
    claim: pick(g.claims.get(TRANSFER), ["id", "kind", "statement", "premises", "assumptions"]),
    defeater: g.defeaters.find(d => d.id === TRANSFER_DEFEATER),
    statuses: g.assumptionsUnder(TRANSFER).map(h => ({ assumption: h.ref.assumption, status: h.status })),
    grade: g.gradeClaim(TRANSFER).tier, gradeIfResolved: resolving(TRANSFER_DEFEATER).gradeClaim(TRANSFER).tier,
    impact: g.impactOfAssumption(transferRef, decisionModels),
  },
  adc: {
    claim: pick(g.claims.get(ADC), ["id", "kind", "statement", "premises", "assumptions"]),
    defeater: g.defeaters.find(d => d.id === ADC_DEFEATER),
    premises: g.claims.get(ADC).premises.map(p => ({ id: p, kind: g.claims.get(p).kind, tier: g.gradeClaim(p).tier })),
    open: ledger(g.gradeClaim(ADC)), resolved: ledger(resolving(ADC_DEFEATER).gradeClaim(ADC)),
  },
  aimedEffect,
  certainty: { claim: DFS, statement: g.claims.get(DFS).statement, grade: ledger(g.gradeClaim(DFS)) },
  supersession: {
    chain: chain.map(id => ({ ...result(id), citedBy: claims.filter(c => c.evidence.some(l => l.result === id)).map(c => c.id) })),
  },
  composition: { worked: "capecitabine-rcb2-efs-36m-composed", baseline: result("keynote-522-efs-36m-rcb2"), ratio: result("create-x-dfs-hr-tnbc") },
  compositions,
  impact,
}, null, 1));
