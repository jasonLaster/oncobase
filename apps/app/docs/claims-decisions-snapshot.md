# Claims decisions snapshot

`src/pages/claims-decisions-snapshot.json` feeds https://oncobase.io/claims/decisions. Every figure on that page is in its `figures` map as data only (value and label); the expression that produced each one is listed in `public/claims-decisions.md` under "How each number was computed" and in the `fig(...)` calls of the script below. Every record (aid, cards, compiled table, engine output, safety findings, StatementRecords, the defeater) is real output of OnCo at commit `49af03d02432be8b8d74f305b08f19ea49f93534` (jasonLaster/OnCo, fork/main on 18 Dec 2026). Nothing in it comes from a patient record.

## Regenerate

```sh
git -C <OnCo checkout> worktree add --detach /tmp/onco-decisions 49af03d02432be8b8d74f305b08f19ea49f93534
cp -cR <OnCo checkout>/node_modules /tmp/onco-decisions/node_modules   # a copy, never a symlink
mkdir -p /tmp/onco-decisions/scripts/_claims
# save the script below as /tmp/onco-decisions/scripts/_claims/build-decisions-snapshot.ts
cd /tmp/onco-decisions && npx tsx scripts/_claims/build-decisions-snapshot.ts > snapshot.json
```

The script reads the corpus, compiles the aid, runs `compileLookupTable` and the safety gates, and checks the table against `decideClient(clientTool(tool))` (the program OnCo itself sends to the browser) for all 240 answer sets. It fetches nothing.

The `explorer` block is added after the script runs. It is the `nsclc-stage3` row of `stats.slices`, with `stats.editionSeq`, `stats.commit` and `stats.totalDecisionModels`, from one read of the public Explorer query (edition 23 on 18 Dec 2026):

```sh
curl -s -X POST https://expert-gazelle-103.convex.cloud/api/query -H 'content-type: application/json' \
  -d '{"path":"explorer:overview","args":{},"format":"json"}'
```

The `compile` block and the compiler figures (cards, quotations, questions, largest answer space, throw sites, search budget, compiled safety rules) reproduce, at 49af03d02, the counts that docs/COMPILER.md at 36f4e04d4 reports for 056486323. Re-pinned from 33085788a to 49af03d02 on 18 Dec 2026 to match the /claims overview. Only two figures moved: StatementRecords 4,087 to 4,088 and quotations 5,438 to 5,439.

## Checked by hand on 18 Dec 2026

- The NICE TA798 StatementRecord text appears word for word (after NFC and whitespace normalisation) on https://www.nice.org.uk/guidance/ta798/chapter/1-Recommendations.
- The EMA Imfinzi page refused the automated fetch, so the page cites OnCo's own check date (2026-12-12) for that record.
- Every PMID and PMCID the aid cards link was resolved through the Europe PMC REST API to the expected paper: 35108059 (PACIFIC five-year), 38828946 (LAURA), 41082707 (PACIFIC-2), 25601342 (RTOG 0617), 41354932 (PACIFIC-5), 35038429 (GEMSTONE-301), 39260522 (Nassar, ALK consolidation), PMC13839690 (Pan-Asian adapted ESMO guideline), PMC8412232 (Paz-Ares, PACIFIC by PD-L1). The page quotes no trial figure; it shows each card's plain-language meaning and links the source.

## Generator

```ts
/* Builds the pinned snapshot for oncobase.io/claims/decisions from OnCo at a pinned commit (git HEAD). Read-only; prints JSON. */
import { execSync } from "node:child_process";
import { argumentGraph, decisionModels } from "@/data/reasoning";
import { toolById, enumerateAnswers, clientTool, decideClient, DECISION_TOOLS, isCompiledTool, answerSpace } from "@/lib/decision-tools";
import { compileLookupTable, evaluateEligibilityLite } from "@/lib/reasoning/eligibility";
import { evaluateDecision, optionSituations } from "@/lib/reasoning/decision";
import { interventionKey } from "@/lib/reasoning/intervention";
import { safetyAlertsLite, SAFETY_GATES_LITE, SCREEN_GATES_LITE } from "@/components/ReasoningWorkbenchSafety";
import { projectCareState, type CareEvent } from "@/lib/reasoning/care-timeline";
import { contextSafetyFindings } from "@/lib/reasoning/patient-safety";
import { buildStatementRegistry } from "@/lib/reasoning/statements";
import { REGULATORY_RECORDS } from "@/data/reasoning/regulatory";
import { validatePlan } from "@/lib/reasoning/reasoner";
import { compiledToolConfig } from "@/lib/compiled-decision-tools";
import { compileSafetyRulePack } from "@/lib/reasoning/safety-rules-compiled";
import { boardSafetySource } from "@/lib/reasoning/proof-v2";
import { SEARCH_BUDGET } from "@/lib/reasoning/decision-compiler";
import { readFileSync } from "node:fs";
import { HEPATIC_FITNESS_GATES, FITNESS_GATES } from "@/lib/reasoning/safety-fitness";
import { STATED_CYP3A4_LITE } from "@/components/ReasoningWorkbenchSafetyDdi";

const sha = execSync("git rev-parse HEAD").toString().trim();
const g = argumentGraph();
const TOOL = "nsclc-stage3-decision";
const tool = toolById(TOOL)!;
const model = decisionModels.find(m => m.id === tool.compiled!.model)!;

// 1. Decision models across the corpus.
const options = decisionModels.flatMap(m => m.options);
const models = {
  decisionModels: decisionModels.length,
  options: options.length,
  optionsWithSituationUnion: options.filter(o => optionSituations(o).length > 1).length,
  optionsWithConflicts: options.filter(o => o.conflictsWith.length).length,
  optionsWithRequiresPrior: options.filter(o => o.requiresPrior.length || o.requiresPriorClass).length,
  optionsWithUncertainties: options.filter(o => o.uncertainties.length).length,
  servedAids: DECISION_TOOLS.length,
  servedCompiledAids: DECISION_TOOLS.filter(isCompiledTool).length,
};

// 2. The aid, its questions and its compiled table.
const answers = enumerateAnswers(tool);
const keyOf = (a: Record<string, string>) => tool.inputs.map(i => a[i.id]).join("|");
const keys = answers.map(keyOf);
const table = compileLookupTable(keys, key => {
  const values = key.split("|");
  return tool.decide(Object.fromEntries(tool.inputs.map((input, i) => [input.id, values[i]])));
});
const statusTable = compileLookupTable(keys, key => {
  const values = key.split("|");
  const a = Object.fromEntries(tool.inputs.map((input, i) => [input.id, values[i]]));
  const st = tool.compiled!.status(a);
  return tool.decide(a).map(id => st[id]?.eligibility === "undetermined"
    ? `?${st[id].dependsOn.map(label => tool.compiled!.program.labels.indexOf(label)).join(".")}` : "=");
});
// Cross-check: the compiled table equals what OnCo's production browser program returns for every answer set.
const client = clientTool(tool);
let mismatches = 0;
for (const a of answers) {
  const k = keyOf(a);
  const viaProgram = decideClient(client, a);
  const ids = viaProgram.map(d => d.card.id);
  const st = viaProgram.map(d => d.status.eligibility === "undetermined" ? `?${d.status.dependsOn.map(l => tool.compiled!.program.labels.indexOf(l)).join(".")}` : "=");
  if (JSON.stringify(ids) !== JSON.stringify(table[k]) || JSON.stringify(st) !== JSON.stringify(statusTable[k])) mismatches++;
}
const cardIndex = new Map(tool.cards.map((c, i) => [c.id, i]));
const rowKeys = new Map<string, number>(); const rows: string[] = [];
const index = keys.map(k => {
  const row = table[k].map((id, j) => `${cardIndex.get(id)}${statusTable[k][j] === "=" ? "" : statusTable[k][j]}`).join(",");
  if (!rowKeys.has(row)) { rowKeys.set(row, rows.length); rows.push(row); }
  return rowKeys.get(row)!;
});

const card = (c: typeof tool.cards[number]) => {
  const o = model.options.find(x => x.id === c.id);
  return {
    id: c.id, title: c.title, meaning: c.meaning, questions: c.questions ?? [],
    quote: { text: c.quotes[0].text, label: c.quotes[0].source.label, url: c.quotes[0].source.url },
    quotes: c.quotes.length,
    conflictsWith: o?.conflictsWith ?? [], branches: o ? optionSituations(o) : [],
    for: o?.argumentsFor.map(x => x.claim) ?? [], against: o?.argumentsAgainst.map(x => x.claim) ?? [], uncertainties: o?.uncertainties ?? [],
  };
};

// 3. The engine on one stated situation, in schema order.
const patient = { cancer: "nsclc", clinicalStage: ["III"], resectability: ["locally-advanced"], nsclcCrt: ["after-concurrent-stable"], driverAlteration: ["no-egfr-alk"] } as const;
const evals = evaluateDecision(g, model, patient as never);
const lite = model.options.map(o => ({ option: o.id, ...evaluateEligibilityLite(optionSituations(o) as never, patient as never) }));
const unknownDriver = { cancer: "nsclc", clinicalStage: ["III"], resectability: ["locally-advanced"], nsclcCrt: ["after-concurrent-stable"] } as const;
const liteUnknown = model.options.map(o => ({ option: o.id, ...evaluateEligibilityLite(optionSituations(o) as never, unknownDriver as never) }));

// 4. Safety. (a) the browser mirror on this model, (b) a plan check over a care history.
const liteOptions = model.options.map(o => ({ id: o.id, intervention: o.intervention.map(interventionKey), branches: optionSituations(o), coAdministered: o.coAdministered }));
// Only the model situation is stated, so every option is open and each option's own gates speak.
const browserAlerts = safetyAlertsLite(liteOptions as never, model.situation as never, { ...model.situation, priorIld: ["history-of-ild"] } as never, new Map());
const day = (id: string, effectiveAt = "2025-01-01", knownAt = effectiveAt) => ({ id, effectiveAt, knownAt });
// Synthetic history from src/lib/reasoning/care-timeline.test.ts ("keeps a known anthracycline total ... (P0-2)").
const events: CareEvent[] = [
  { ...day("dx"), kind: "diagnosis", cancerId: "dlbcl", facts: { dlbclLine: "first-line", dlbclIpi: "3-5" } },
  { ...day("a"), kind: "treatment-start", drugs: ["doxorubicin"] },
  { ...day("a-end", "2025-01-20"), kind: "treatment-stop", startEventId: "a", reason: "planned-completion", cumulativeDoseMgPerM2: 450 },
  { ...day("b", "2025-01-25"), kind: "treatment-start", drugs: ["doxorubicin"] },
  { ...day("b-end", "2025-02-01"), kind: "treatment-stop", startEventId: "b", reason: "intolerance" },
] as CareEvent[];
const state = projectCareState(events, { asOfClinical: "2025-03-01" });
const input = state.toPatientInput({ cancer: "dlbcl" });
const planFindings = contextSafetyFindings(["doxorubicin"], input.patient, { atoms: input.atoms });

const planPatient = { ...patient, pdl1TumourCells: ["1-to-49"] };
const plan = validatePlan(g, model, planPatient as never, ["siii-pacific", "siii-gem"]);
const browserGatesAll = [...new Set([...SAFETY_GATES_LITE, ...HEPATIC_FITNESS_GATES, ...SCREEN_GATES_LITE, ...STATED_CYP3A4_LITE, ...FITNESS_GATES].map((x: any) => x.id))];
// 5. Statements.
const reg = buildStatementRegistry(g, DECISION_TOOLS);
const pick = (pred: (r: typeof reg.records[number]) => boolean) => reg.records.filter(pred).map(r => ({ ...r, citedBy: reg.links.get(r.id) }));
const claimIds = ["nsclc3-nice-ta798-access", "nsclc3-ema-durvalumab-access", "siii-us-practice", "nsclc-ng122-durvalumab-after-chemoradiotherapy", "wave9h-pacific-os-hr-claim", "siii-low-os"];
const claims = claimIds.map(id => { const c = g.claims.get(id); return c && { id, kind: c.kind, statement: c.statement, situation: c.situation, evidence: c.evidence.map(e => ({ result: (e as any).result, inference: e.inference, direction: e.direction, quote: e.quote })) }; });


// Compiler counts, as in the "compiler" block of docs/ARCHITECTURE.md "Count the graph" (OnCo 36f4e04d4).
const compiledAids = DECISION_TOOLS.filter(isCompiledTool);
const compilerSource = readFileSync("src/lib/reasoning/decision-compiler.ts", "utf8");
const pacificCard = tool.cards.findIndex(c => c.id === "siii-pacific");
const pacificProgram = (client.logic as any).options.find((o: any) => o.card === pacificCard);
const widths = tool.inputs.map(i => i.options.length);
const splitRel = (rel: string) => widths.map((w, i) => rel.slice(widths.slice(0, i).reduce((a, b) => a + b, 0), widths.slice(0, i + 1).reduce((a, b) => a + b, 0)));
const G = "npx tsx scripts/_claims/build-decisions-snapshot.ts";
// expr names the computation; public/claims-decisions.md lists it beside each figure.
const fig = (value: number | string, label: string, _expr: string) => ({ value, label });
const statementKeys = ["nice:ta798:7270c819484f", "ema:ema-europa-eu-en-medicines-human-epar-imfinzi:af7b6d731676", "nice:ng122:1-6-18:3a0e9d366eb7", "esmo:pmc13839690:dea5b9f8c92f"];
const ema = g.defeaters.find(d => d.id === "siii-ema")!;
const out = {
  asOf: "2026-12-18",
  source: { repo: "jasonLaster/OnCo", commit: sha, generator: "apps/app/docs/claims-decisions-snapshot.md", run: `${G} (from a detached OnCo worktree at ${sha.slice(0, 9)})` },
  figures: {
    decisionModels: fig(models.decisionModels, "decision models", "decisionModels.length"),
    options: fig(models.options, "options across all models", "decisionModels.flatMap(m => m.options).length"),
    unionOptions: fig(models.optionsWithSituationUnion, "options written on more than one situation branch", "options.filter(o => optionSituations(o).length > 1).length"),
    conflictOptions: fig(models.optionsWithConflicts, "options that name an option they cannot be combined with", "options.filter(o => o.conflictsWith.length).length"),
    prerequisiteOptions: fig(models.optionsWithRequiresPrior, "options with a prerequisite treatment", "options.filter(o => o.requiresPrior.length || o.requiresPriorClass).length"),
    uncertaintyOptions: fig(models.optionsWithUncertainties, "options that cite an open question no trial has answered", "options.filter(o => o.uncertainties.length).length"),
    servedAids: fig(models.servedAids, "decision aids served, all compiled from decision models", "DECISION_TOOLS.length and DECISION_TOOLS.filter(isCompiledTool).length"),
    aidAnswerSets: fig(answerSpace(tool), "complete answer sets in the stage III lung aid", "answerSpace(toolById('nsclc-stage3-decision'))"),
    aidDistinctResults: fig(rows.length, "distinct ordered results in its compiled table", "distinct rows of compileLookupTable(keys, tool.decide) with statuses"),
    aidTableMismatches: fig(mismatches, "answer sets where the table and OnCo's browser program disagree", "decideClient(clientTool(tool), a) compared with the table for every a"),
    aidProgramBytes: fig(JSON.stringify(client.logic).length, "bytes of the eligibility program OnCo sends for this aid", "JSON.stringify(clientTool(tool).logic).length"),
    browserGates: fig(browserGatesAll.length, "gate ids in the stated-fact lists the browser mirror screens", "ids of SAFETY_GATES_LITE, HEPATIC_FITNESS_GATES, SCREEN_GATES_LITE, STATED_CYP3A4_LITE, FITNESS_GATES"),
    statementRecords: fig(reg.records.length, "StatementRecords, each identified by the SHA-256 of its text", "buildStatementRegistry(argumentGraph(), DECISION_TOOLS).records.length"),
    statementQuotes: fig(reg.quoteCounts.total, "quotations those records deduplicate", "registry.quoteCounts.total"),
    compiledCards: fig(compiledAids.reduce((n, t) => n + t.cards.length, 0), "cards across the compiled aids", "compiled.reduce((n, t) => n + t.cards.length, 0)"),
    compiledQuotes: fig(compiledAids.reduce((n, t) => n + t.cards.reduce((k, c) => k + c.quotes.length, 0), 0), "quotations on those cards", "compiled.reduce((n, t) => n + t.cards.reduce((k, c) => k + c.quotes.length, 0), 0)"),
    compiledQuestions: fig(compiledAids.reduce((n, t) => n + t.inputs.length, 0), "questions across the compiled aids", "compiled.reduce((n, t) => n + t.inputs.length, 0)"),
    largestAnswerSpace: fig(Math.max(...compiledAids.map(t => t.compiled!.space)), "combinations of answers in the largest aid", "Math.max(...compiled.map(t => t.compiled.space))"),
    compilerThrowSites: fig((compilerSource.match(/throw new Error/g) ?? []).length, "compile-time throw sites in decision-compiler.ts", "grep -c 'throw new Error' src/lib/reasoning/decision-compiler.ts"),
    searchBudget: fig(SEARCH_BUDGET, "steps allowed to the witness search", "SEARCH_BUDGET in decision-compiler.ts"),
    compiledSafetyRules: fig(compileSafetyRulePack(boardSafetySource(g)).rules.length, "compiled safety rules, not yet run by the board", "compileSafetyRulePack(boardSafetySource(g)).rules.length"),
    aidQuotes: fig(tool.cards.reduce((k, c) => k + c.quotes.length, 0), "quotations on the stage III lung aid's cards", "tool.cards.reduce((k, c) => k + c.quotes.length, 0)"),
  },
  compile: {
    witness: { card: "siii-pacific", answers: tool.compiled!.witnesses!["siii-pacific"] },
    program: { card: "siii-pacific", rel: splitRel(pacificProgram.branches[0].rel), branches: pacificProgram.branches.length },
  },
  aid: {
    id: tool.id, model: model.id, title: tool.title, route: `https://onco.jlast.io/tools/${tool.id}/`,
    inputs: tool.inputs.map(i => ({ id: i.id, dimension: Object.keys((compiledToolConfig(model.id)!.questions.find((q: any) => q.id === i.id) as any).options.find((o: any) => o.set).set)[0], label: i.label, ...(i.hint ? { hint: i.hint } : {}), options: i.options.map(o => [o.value, o.label]) })),
    labels: tool.compiled!.program.labels,
    cards: tool.cards.map(c => { const o = model.options.find(x => x.id === c.id)!; return { id: c.id, title: c.title, meaning: c.meaning, source: c.quotes[0].source.label, url: c.quotes[0].source.url, drugs: o.intervention.filter(x => typeof x === "string" || (x as any).kind === "drug").map(x => typeof x === "string" ? x : (x as any).id), conflictsWith: o.conflictsWith }; }),
    questions: tool.questions, notes: tool.notes, incomparable: tool.compiled!.incomparable,
    table: { rows, index },
  },
  engine: {
    patient: unknownDriver,
    lite: liteUnknown.map(r => ({ option: r.option, eligibility: r.eligibility, missingDimensions: r.missingDimensions })),
  },
  safety: {
    browser: { stated: { ...model.situation, priorIld: ["history-of-ild"] }, alerts: browserAlerts.map(a => ({ option: a.option, gate: a.gate, severity: a.severity, drugs: a.drugs, basis: a.basis })) },
    plan: { events: events.map(e => ({ id: e.id, kind: e.kind, effectiveAt: e.effectiveAt, ...(("drugs" in e) ? { drugs: (e as any).drugs } : {}), ...(("cumulativeDoseMgPerM2" in e) ? { cumulativeDoseMgPerM2: (e as any).cumulativeDoseMgPerM2 } : {}), ...(("reason" in e) ? { reason: (e as any).reason } : {}), ...(("cancerId" in e) ? { cancerId: (e as any).cancerId } : {}) })),
      cumulative: state.cumulativeDoses.doxorubicin, doseFloors: input.timeline.doseFloors, findings: planFindings.map(f => ({ gate: f.gate, severity: f.severity, drugs: f.drugs, detail: f.detail })) },
    validatePlan: { selected: ["siii-pacific", "siii-gem"], patient: planPatient, valid: plan.valid, issues: plan.issues },
  },
  statements: statementKeys.map(id => { const r = reg.byId.get(id)!; const l = reg.links.get(id)!; return { id, issuer: r.issuer, jurisdiction: r.jurisdiction, documentId: r.documentId, ...(r.section ? { section: r.section } : {}), sourceKind: r.sourceKind, url: r.url, checkedOn: r.checkedOn, text: r.text, sha256: r.sha256, label: l.labels[0], claims: l.citedByClaims, cards: l.citedByToolCards }; }),
  regulatory: REGULATORY_RECORDS.filter(r => r.id === "nice-ta798-2022-06-22").map(r => ({ id: r.id, authority: r.authority, identifier: r.identifier, status: r.status, effectiveDate: r.effectiveDate, checkedOn: r.checkedOn, affectedToolCards: r.affectedToolCards })),
  defeater: { id: ema.id, kind: ema.kind, status: ema.status, target: ema.target, statement: ema.statement, quote: (ema.basis as any).quote },
};
console.log(JSON.stringify(out, null, 1));
```
