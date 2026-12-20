// Verified architecture data for /claims/docs/architecture.
// Every ID, quote, figure, file path, and count comes from OnCo at commit
// 36f4e04d47e05e76a63b8727974ad7c6ec5d7f08 (measured scale at 056486323).

import type { JsonValueRef } from "./claims-json-code";

export const ONCO_COMMIT = "36f4e04d47e05e76a63b8727974ad7c6ec5d7f08";
export const ONCO_SHORT = "36f4e04d4";
export const ONCO_MEASURED = "056486323";

const REPO = "https://github.com/jasonLaster/OnCo";
export const oncoBlob = (file: string, hash?: string) => `${REPO}/blob/${ONCO_COMMIT}/${file}${hash ? `#${hash}` : ""}`;
export const oncoTree = (dir: string) => `${REPO}/tree/${ONCO_COMMIT}/${dir}`;

export type Tone = "accent" | "teal" | "violet" | "amber" | "rose";

export type PipelineStage = {
  id: "ingestion" | "evidence" | "graph" | "kernel" | "compiler";
  step: number;
  label: string;
  shortLabel: string;
  tone: Tone;
  irName: string;
  stat: string;
  summary: string;
  inputIr: string;
  outputIr: string;
  invariant: string;
  docHref: string;
  docLabel: string;
  files: { label: string; href: string }[];
};

export const PIPELINE_STAGES: readonly PipelineStage[] = [
  {
    id: "ingestion",
    step: 1,
    label: "Parsed paper & ingestion",
    shortLabel: "Ingestion",
    tone: "teal",
    irName: "Source span + verifier",
    stat: "4,360 papers · 293 pools",
    summary: "Ledger-assigned worker pools read full-text articles and supplements, extract estimates with verbatim source spans, and verify every quote against an independent refetch.",
    inputIr: "Published article XML / PDF / abstract + ledger assignment",
    outputIr: "Verified PaperResult rows + pool module readings + review file",
    invariant: "Every number in a result appears in its quoted source; verifier refetches its own copy.",
    docHref: "/claims/docs/ingestion",
    docLabel: "Ingestion",
    files: [
      { label: "verify-fulltext-spans.ts", href: oncoBlob("scripts/reasoning/verify-fulltext-spans.ts") },
      { label: "check-results.ts", href: oncoBlob("scripts/reasoning/check-results.ts") },
      { label: "ingestion-pool.ts", href: oncoBlob("src/data/reasoning/ingestion-pool.ts") },
    ],
  },
  {
    id: "evidence",
    step: 2,
    label: "Evidence IR",
    shortLabel: "Evidence IR",
    tone: "accent",
    irName: "PaperResult · Entity · Binding · Cohort",
    stat: "70,579 results · 26,493 bindings",
    summary: "One typed PaperResult row per reported estimate, linked to catalogue Entity records (21 kinds), a ResultBinding in the 373-dimension situation vocabulary, and a Cohort with nesting and protocol enrolment bounds.",
    inputIr: "Verified extractions + catalogue entities",
    outputIr: "PaperResult (id, timeOrigin, supersedes) + ResultBinding + Cohort",
    invariant: "Citable results have unique ids; bindings leave unstated dimensions open rather than guessing.",
    docHref: "/claims/docs/argument-graph",
    docLabel: "The argument graph",
    files: [
      { label: "paper-result.ts", href: oncoBlob("src/lib/paper-result.ts") },
      { label: "argument-schema.ts", href: oncoBlob("src/lib/reasoning/argument-schema.ts") },
      { label: "situation.ts", href: oncoBlob("src/lib/reasoning/situation.ts") },
    ],
  },
  {
    id: "graph",
    step: 3,
    label: "Argument graph IR",
    shortLabel: "Graph IR",
    tone: "violet",
    irName: "Claim · Assumption · Defeater · Model",
    stat: "26,879 claims · 77 models",
    summary: "Separates what a paper reported from what a claim argues: claims cite supporting or disputing evidence lines with applicability notes, typed transferability assumptions, defeaters, and decision models.",
    inputIr: "Bindings + cohorts + citable results + quoted guidelines",
    outputIr: "72 slices · 29,208 lines · 105 typed assumptions · 26,220 defeaters · 834 options",
    invariant: "89 gate tests enforce acyclic premises, non-superseded support, and bridged assumption gaps.",
    docHref: "/claims/docs/argument-graph",
    docLabel: "The argument graph",
    files: [
      { label: "argument.ts", href: oncoBlob("src/lib/reasoning/argument.ts") },
      { label: "decision-schema.ts", href: oncoBlob("src/lib/reasoning/decision-schema.ts") },
      { label: "gates.test.ts", href: oncoBlob("src/lib/reasoning/gates.test.ts") },
    ],
  },
  {
    id: "kernel",
    step: 4,
    label: "Reasoning kernel",
    shortLabel: "Kernel",
    tone: "amber",
    irName: "Gaps · Doubts · Grade · Eligibility · Safety",
    stat: "90,077 ledger steps · 95 safety gates",
    summary: "Deterministic program over the graph (no LLM, no numeric probabilities on belief): computes applicability gaps, raises metadata doubts, grades GRADE tiers, evaluates three-valued eligibility, compares head-to-head only, and checks safety gates.",
    inputIr: "ArgumentGraph + patient Situation + SafetyContext",
    outputIr: "ClaimProjection · ModelOverview · three-valued eligibility · SafetyAlert[]",
    invariant: "Monotone evidence, weakest-premise cap, unknown stays undetermined, 96% of option pairs stay unranked.",
    docHref: "/claims/docs/kernel",
    docLabel: "The reasoning kernel",
    files: [
      { label: "reasoner.ts", href: oncoBlob("src/lib/reasoning/reasoner.ts") },
      { label: "decision.ts", href: oncoBlob("src/lib/reasoning/decision.ts") },
      { label: "projection.ts", href: oncoBlob("src/lib/reasoning/projection.ts") },
    ],
  },
  {
    id: "compiler",
    step: 5,
    label: "Compiled decision aids",
    shortLabel: "Compiler",
    tone: "rose",
    irName: "ToolCard · EligibilityProgram · Meta",
    stat: "76 compiled aids · 943 cards · 2,571 quotes",
    summary: "Lowers decision models and projected claims into browser-safe JSON aids, runs 64 compile-time invariant checks, proves every card reachable by bounded search, and ships compact m/d/o eligibility programs with zero graph imports.",
    inputIr: "DecisionModel + CompileConfig + ClaimProjection",
    outputIr: "clientTool (EligibilityProgram JSON) + CardEvidenceMeta + compiled safety rules (198)",
    invariant: "64 throw sites stop the build on drift; every card has a verified witness within 2,000,000 steps.",
    docHref: "/claims/docs/compiler",
    docLabel: "The decision compiler",
    files: [
      { label: "decision-compiler.ts", href: oncoBlob("src/lib/reasoning/decision-compiler.ts") },
      { label: "decision-tool-core.ts", href: oncoBlob("src/lib/decision-tool-core.ts") },
      { label: "safety-rules-compiled.ts", href: oncoBlob("src/lib/reasoning/safety-rules-compiled.ts") },
    ],
  },
];

export const DOWNSTREAM_SURFACES = [
  { name: "Static site & API", detail: "Next.js static export + public/api/v1/ + Ask index; no browser DB calls", href: "/claims/docs/explorer#from-a-record-to-a-page" },
  { name: "Compiled decision aids", detail: "76 aids running EligibilityProgram JSON in the browser (0 hand-written served)", href: "/claims/docs/compiler" },
  { name: "Convex store & editions", detail: "Immutable SHA-256 editions checked against EntitySchema, PaperResultSchema & GRAPH_SCHEMAS", href: oncoBlob("docs/convex/README.md") },
  { name: "Explorer", detail: "Separate Vite client on public Convex queries (394,778 edges, ships no corpus)", href: "/claims/docs/explorer" },
] as const;

export const PSEUDOCODE_GRADE_CLAIM = `def grade_claim(claim, graph):
    # 1. Pick the starting tier from the strongest primary study design
    start = "high" if has_randomized_trial(claim) else "low"
    tier = start
    lowered = set()  # no GRADE domain is ever counted twice
    ledger = []

    # 2. Check each GRADE domain once
    for domain in ("risk-of-bias", "indirectness", "inconsistency", "imprecision"):
        if has_concern(claim, domain, graph) and domain not in lowered:
            tier = step_down(tier)  # high -> moderate -> low -> very-low
            lowered.add(domain)
            ledger.append({"domain": domain, "steps": -1, "reason": reason})

    # 3. A translation claim takes the strongest route, bounded by its premises
    for premise in claim.premises:
        premise_tier = weaker_of(premise_tier, grade_claim(premise, graph)["tier"])

    return {"start": start, "tier": tier, "ledger": ledger}  # no LLM, no belief %`;

export const PSEUDOCODE_RUN_PROGRAM = `# Branch string for capecitabine in tnbc-after-chemotherapy: "dmmmdmdmmmmm"
#   m = inside branch  |  d = disqualifies  |  o = leaves dimension open
def run_program(branch_rel, selected_button_indices):
    saw_open = False
    for idx in selected_button_indices:
        code = branch_rel[idx]
        if code == "d":
            return "ineligible"  # one contradiction rules it out
        if code == "o":
            saw_open = True      # wait for missing test result
    return "undetermined" if saw_open else "applies"`;

export type LedgerRow = { domain: string; steps: number; reason: string; status?: string };

const CREATE_X_QUOTE_TEXT =
  "Among patients with triple-negative disease, the rate of disease-free survival was 69.8% in the capecitabine group versus 56.1% in the control group (hazard ratio for recurrence, second cancer, or death, 0.58; 95% CI, 0.39 to 0.87), and the overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90).";

const RESIDUAL_CLASSES = ["rcb-i", "rcb-ii", "rcb-iii", "residual-class-not-stated"] as const;
const SITUATION_BASE = {
  cancer: "breast-cancer",
  receptorStatus: ["triple-negative"],
  clinicalStage: ["II", "III"],
  phase: ["post-neoadjuvant"],
  pathologicResponse: RESIDUAL_CLASSES,
} as const;
const STAGE_NOTE =
  "The trial enrolled by stage before neoadjuvant treatment and did not report this subgroup by stage; stage I disease is included.";
const DEFEATER_STATEMENT =
  "No randomized trial has tested adjuvant capecitabine after neoadjuvant pembrolizumab; retrospective cohorts where prior pembrolizumab was absent, unrecorded, or unspecified show mixed overall survival estimates across settings.";
const j = (v: unknown) => JSON.stringify(v);

/** Verbatim single-story walkthrough data: CREATE-X -> TNBC residual capecitabine card. */
export const CREATE_X_STORY = {
  quote: {
    citation: "Masuda et al., N Engl J Med 2017",
    sectionLabel: "Abstract (verbatim source span)",
    identifiers: ["PMID 28564564", "DOI 10.1056/NEJMoa1612645", "section: abstract"],
    text: CREATE_X_QUOTE_TEXT,
    verifiedNumbers: ["0.52", "0.30", "0.90", "78.8%", "70.3%"],
  },

  paperResult: {
    title: "PaperResult · create-x-os-hr-tnbc",
    sources: [
      { label: "paper-results-tnbc-residual-2026-12.json", href: oncoBlob("src/data/paper-results-tnbc-residual-2026-12.json", "L181-L209") },
      { label: "paper-result.ts", href: oncoBlob("src/lib/paper-result.ts", "L19-L72") },
    ],
    code: j({
      kind: "relative-effect",
      measure: "hazard-ratio",
      id: "create-x-os-hr-tnbc",
      cohort: "create-x-tnbc",
      timeOrigin: "not-stated",
      endpoint: "Overall survival",
      endpointType: "clinical",
      population: "Patients with triple-negative residual invasive breast cancer after neoadjuvant chemotherapy (CREATE-X subgroup)",
      groupBasis: "assigned-treatment",
      subgroup: {
        definition: "Triple-negative disease (definition and size not given in the abstract)",
        basis: "measured-characteristic",
        containedIn: "create-x-itt",
        formedAt: "before-randomization",
      },
      group: "Capecitabine",
      referenceGroup: "Control (standard postsurgical treatment without capecitabine)",
      estimate: 0.52,
      confidenceInterval: { levelPercent: 95, lower: 0.3, upper: 0.9 },
      source: { section: "abstract", text: CREATE_X_QUOTE_TEXT },
    }),
  },

  resultBinding: {
    title: "ResultBinding · mapping create-x-os-hr-tnbc into Situation",
    sources: [
      { label: "tnbc-residual/bindings.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/bindings.ts", "L29-L85") },
      { label: "situation.ts", href: oncoBlob("src/lib/reasoning/situation.ts") },
    ],
    code: j({
      result: "create-x-os-hr-tnbc",
      population: {
        cancer: "breast-cancer",
        receptorStatus: ["triple-negative"],
        phase: ["post-neoadjuvant"],
        pathologicResponse: RESIDUAL_CLASSES,
        neoadjuvantImmunotherapy: ["not-given"],
      },
      endpoint: "overall-survival",
      intervention: ["capecitabine"],
      comparator: [],
      comparatorKind: "observation",
    }),
  },

  directClaim: {
    title: "Direct effect Claim · capecitabine-os-residual-tnbc-without-io",
    sources: [
      { label: "claims-capecitabine.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L39-L55") },
      { label: "tnbc-residual/situations.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/situations.ts", "L13-L29") },
    ],
    code: j({
      id: "capecitabine-os-residual-tnbc-without-io",
      kind: "effect",
      statement:
        "Without neoadjuvant immunotherapy, adjuvant capecitabine for residual triple-negative breast cancer lowered the hazard of death versus observation in the CREATE-X triple-negative subgroup (hazard ratio 0.52, 95% CI 0.30 to 0.90), while GEICAM/CIBOMA found no overall survival benefit in its broader early triple-negative population.",
      situation: { ...SITUATION_BASE, neoadjuvantImmunotherapy: ["not-given"] },
      outcome: { endpoint: "overall-survival" },
      intervention: ["capecitabine"],
      evidence: [
        {
          result: "create-x-os-hr-tnbc",
          direction: "supports",
          inference: "randomized-subgroup",
          applicability: {
            clinicalStage: STAGE_NOTE,
            subgroup: "CREATE-X reports triple-negative disease as a subgroup and the paper does not state that it was prespecified; the estimate is a subgroup estimate, read as such.",
          },
        },
        {
          result: "sysucc-001-os-hr-fas-10y",
          direction: "supports",
          inference: "randomized-comparison",
          applicability: {
            clinicalStage: "SYSUCC-001 enrolled early-stage disease, stage I included.",
            phase: "SYSUCC-001 enrolled mostly after upfront surgery; a minority had neoadjuvant treatment, and the result is not split by phase.",
            pathologicResponse: "Most SYSUCC-001 patients had no neoadjuvant treatment, so most have no pathologic response to classify.",
            imprecise: "The interval reaches 1.01: compatible with no effect on survival at 10 years.",
            analysis: "The 10-year update is a post-hoc follow-up of the full analysis set.",
          },
        },
        {
          result: "geicam-ciboma-os-hr-itt",
          direction: "disputes",
          inference: "randomized-comparison",
          applicability: {
            clinicalStage: STAGE_NOTE,
            phase: "GEICAM/CIBOMA enrolled after neoadjuvant or adjuvant chemotherapy; this estimate counts both.",
            pathologicResponse: "The result does not restrict response at surgery; 705 of 876 patients had surgery first.",
          },
        },
      ],
    }),
  },

  translationClaim: {
    title: "Translation Claim · capecitabine-effect-carries-over-after-io",
    sources: [
      { label: "claims-capecitabine.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L149-L189") },
      { label: "claims-absence.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/claims-absence.ts", "L35-L49") },
    ],
    code: j({
      id: "capecitabine-effect-carries-over-after-io",
      kind: "translation",
      statement:
        "After neoadjuvant pembrolizumab, capecitabine's survival benefit is extrapolated from trials without immunotherapy: CREATE-X reported an overall survival hazard ratio of 0.52 without immunotherapy, while retrospective cohorts where neoadjuvant pembrolizumab was absent, unrecorded, or unspecified show mixed overall survival estimates (Strahan hazard ratio 0.66 and Henan adjusted hazard ratio 0.44 favouring capecitabine, versus inconclusive intervals in Tavares overall survival hazard ratio 0.70 and Colombian matched overall survival hazard ratio 0.79).",
      situation: { ...SITUATION_BASE, neoadjuvantImmunotherapy: ["given"] },
      outcome: { endpoint: "overall-survival" },
      intervention: ["capecitabine"],
      premises: [
        "capecitabine-os-residual-tnbc-without-io",
        "capecitabine-dfs-residual-tnbc-without-io",
        "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab",
      ],
      assumptions: [
        {
          id: "ratio-holds-after-io",
          kind: "effect-homogeneity",
          statement:
            "Capecitabine's relative effect measured after chemotherapy alone holds after chemotherapy with pembrolizumab, and alongside or after adjuvant pembrolizumab. No randomized result tests this; the effect could be smaller, the same, or larger, and the slice holds nothing that decides which.",
          from: ["capecitabine-os-residual-tnbc-without-io", "capecitabine-dfs-residual-tnbc-without-io"],
          bridges: ["neoadjuvantImmunotherapy"],
          carries: "relative-effect",
          failsTo: "no-effect",
          untestedPer: "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab",
        },
        {
          id: "dfs-benefit-points-to-survival",
          kind: "endpoint-equivalence",
          statement:
            "The disease-free survival premise is read for the direction of capecitabine's effect on survival only: a lower hazard of recurrence, second cancer or death is taken to point the same way as the overall survival ratio, not to give its size.",
          from: ["capecitabine-dfs-residual-tnbc-without-io"],
          bridges: ["endpoint"],
          carries: "direction-only",
          failsTo: "source-does-not-apply",
        },
      ],
      evidence: [
        {
          result: "strahan-2025-os-hr-capecitabine",
          direction: "supports",
          inference: "observational-comparison",
          applicability: {
            neoadjuvantImmunotherapy: "Surgery from January 2016 to June 2019, before routine neoadjuvant pembrolizumab; the result does not record it.",
            clinicalStage: "Not restricted in the result.",
          },
        },
        {
          result: "ma-henan-os-hr-capecitabine-adjusted",
          direction: "supports",
          inference: "observational-comparison",
          applicability: { neoadjuvantImmunotherapy: "None received pembrolizumab." },
        },
        {
          result: "tavares-2026-os-hr-capecitabine",
          direction: "supports",
          inference: "observational-comparison",
          applicability: {
            neoadjuvantImmunotherapy: "No pembrolizumab; every patient had carboplatin.",
            clinicalStage: "Not restricted in the result.",
          },
        },
        {
          result: "graciano-colombia-os-hr-capecitabine-psm",
          direction: "supports",
          inference: "observational-comparison",
          applicability: { neoadjuvantImmunotherapy: "Not stated.", clinicalStage: "Not restricted in the result." },
        },
      ],
    }),
  },

  defeater: {
    title: "Defeater · capecitabine-after-io-extrapolation-untested",
    sources: [
      { label: "tnbc-residual/defeaters.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L85-L92") },
    ],
    code: j({
      id: "capecitabine-after-io-extrapolation-untested",
      target: { claim: "capecitabine-effect-carries-over-after-io", assumption: "ratio-holds-after-io" },
      kind: "undercutting",
      statement: DEFEATER_STATEMENT,
      basis: { claim: "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab" },
      status: "open",
    }),
  },

  decisionOption: {
    title: "DecisionOption · opt-tnbc-adjuvant-capecitabine (inside tnbc-residual-adjuvant-decision)",
    sources: [
      { label: "tnbc-residual/decision.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/decision.ts", "L38-L73") },
    ],
    code: j({
      id: "opt-tnbc-adjuvant-capecitabine",
      label: "Add adjuvant capecitabine",
      appliesTo: [
        { ...SITUATION_BASE, neoadjuvantImmunotherapy: ["given"] },
        { ...SITUATION_BASE, neoadjuvantImmunotherapy: ["not-given"] },
      ],
      intervention: ["capecitabine"],
      argumentsFor: [
        { claim: "capecitabine-dfs-residual-tnbc-without-io", summary: "CREATE-X and meta-analysis DFS benefit in chemo-only residual TNBC." },
        { claim: "capecitabine-os-residual-tnbc-without-io", summary: "CREATE-X OS benefit in chemo-only residual TNBC." },
        { claim: "capecitabine-effect-carries-over-after-io", summary: "Translation claim carrying capecitabine's effect into the post-pembrolizumab era." },
        { claim: "capecitabine-dfs-early-tnbc", summary: "Early triple-negative trials of capecitabine: SYSUCC-001 and CBCSG010 positive, GEICAM/CIBOMA not significant; none in residual disease after pembrolizumab." },
        { claim: "capecitabine-os-early-tnbc", summary: "Overall survival not significantly different in the two trials that report it; longer in the pooled analysis of all subtypes." },
      ],
      argumentsAgainst: [
        { claim: "capecitabine-toxicity-cbcsg010", summary: "CBCSG010: grade 3 or higher hand-foot syndrome and neutropenia with capecitabine given alongside chemotherapy." },
        { claim: "capecitabine-plus-pembrolizumab-toxicity", summary: "Combined toxicity of concurrent capecitabine and pembrolizumab." },
        { claim: "capecitabine-benefit-non-basal", summary: "Studies disagree on whether basal subtype predicts benefit." },
        { claim: "capecitabine-association-by-lvi-rcb3-risk", summary: "An observational study grouped patients by residual burden and lymphovascular invasion. It cannot establish who benefits after immunotherapy." },
        { claim: "report-bre-residual-os", summary: "In BRE12-158, non-randomised receipt of capecitabine had an inconclusive survival interval that included no difference." },
        { claim: "report-tavares-2026-os-hr-capecitabine", summary: "In the retrospective cohort after neoadjuvant chemotherapy, non-randomised capecitabine assignment cannot establish a causal survival gain." },
      ],
      uncertainties: ["no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab"],
    }),
  },

  kernel: {
    directClaimId: "capecitabine-os-residual-tnbc-without-io",
    startTier: "high",
    finalTier: "very-low",
    directLedger: [
      { domain: "design", steps: 0, reason: "randomized evidence starts high" },
      { domain: "risk-of-bias", steps: 1, reason: "every primary line: post-hoc analysis; subgroup not stated as prespecified", status: "residual" },
      { domain: "indirectness", steps: 1, reason: "every primary line departs from the claim (clinicalStage, pathologicResponse, phase)", status: "residual" },
      { domain: "inconsistency", steps: 1, reason: "1 disputing line(s) of the same or stronger design (geicam-ciboma-os-hr-itt)", status: "residual" },
    ] satisfies LedgerRow[],
    projectionTitle: "ClaimProjection + standing · capecitabine-effect-carries-over-after-io",
    projectionSources: [
      { label: "reasoner.ts", href: oncoBlob("src/lib/reasoning/reasoner.ts") },
      { label: "transferability.ts", href: oncoBlob("src/lib/reasoning/transferability.ts") },
      { label: "projection.ts", href: oncoBlob("src/lib/reasoning/projection.ts", "L125-L151") },
    ],
    projectionCode: j({
      id: "capecitabine-effect-carries-over-after-io",
      kind: "translation",
      start: "low",
      tier: "very-low",
      independentCohorts: 4,
      downgrades: [
        {
          domain: "indirectness",
          steps: 1,
          reason: "every primary line departs from the claim (clinicalStage, neoadjuvantImmunotherapy)",
          status: "residual",
        },
      ],
      openDefeaters: [{ id: "capecitabine-after-io-extrapolation-untested", kind: "undercutting" }],
      openDoubts: 3,
      acceptedDoubts: 32,
      premises: [
        "capecitabine-os-residual-tnbc-without-io",
        "capecitabine-dfs-residual-tnbc-without-io",
        "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab",
      ],
      assumptions: [
        { id: "ratio-holds-after-io", status: "contested", failsTo: "no-effect" },
        { id: "dfs-benefit-points-to-survival", status: "unchallenged", failsTo: "source-does-not-apply" },
      ],
    }),
  },

  compiler: {
    cardTitle: "Residual disease without a BRCA variant: capecitabine is the usual offer",
    cardMeaning: "In the triple-negative subgroup of CREATE-X, the reported overall survival rates were 78.8% with capecitabine and 70.3% without it. The quoted subgroup result gives no time point. The trial predates pembrolizumab. Ask how that affects the evidence for you and how to manage sore hands or feet.",
    cardTier: "very-low",
    cardTierRule: "weakest-claim",
    cardQuote: CREATE_X_QUOTE_TEXT,
    cardQuoteSource: "Masuda et al., CREATE-X, N Engl J Med 2017 (DOI 10.1056/NEJMoa1612645)",
    witness: "{ response: \"rcb1\", brca: \"none\", pembro: \"yes\" }",
    programRel: "dmmmdmdmmmmm",
    codeTitle: "Compiled card option + witness + CardEvidenceMeta (tnbc-after-chemotherapy)",
    sources: [
      { label: "compiled-tools/tnbc-after-chemotherapy.ts", href: oncoBlob("src/data/compiled-tools/tnbc-after-chemotherapy.ts", "L74-L127") },
      { label: "decision-compiler.ts", href: oncoBlob("src/lib/reasoning/decision-compiler.ts", "L217-L224") },
    ],
    code: j({
      toolId: "tnbc-after-chemotherapy",
      card: "capecitabine",
      witness: { response: "rcb1", brca: "none", pembro: "yes" },
      programOption: { card: 4, companion: true, branches: [{ rel: "dmmmdmdmmmmm", fixed: [] }] },
      cardEvidenceMeta: {
        tier: "very-low",
        tierRule: "weakest-claim",
        claims: 7,
        papers: 12,
        openDefeaters: [
          "foxc1-points-both-ways",
          "create-x-subgroup-rates-have-no-time-point",
          "lee-lvi-rcb3-observational-confounding",
          "capecitabine-after-io-extrapolation-untested",
        ],
      },
    }),
  },
} as const;

export type KernelModule = {
  id: string;
  layer: "read" | "evaluate" | "guard";
  name: string;
  file: string;
  href: string;
  stat: string;
  role: string;
  keyExports: string[];
  invariant: string;
};

export const KERNEL_MODULES: readonly KernelModule[] = [
  {
    id: "situation",
    layer: "read",
    name: "Situation vocabulary",
    file: "situation.ts",
    href: oncoBlob("src/lib/reasoning/situation.ts"),
    stat: "373 dimensions",
    role: "Controlled vocabulary describing a person or study population and relations between two situations: within, overlapping, or disjoint.",
    keyExports: ["DIMENSION_NAMES", "SituationSchema", "describeSituation"],
    invariant: "An omitted dimension stays open — a third value, never a silent match.",
  },
  {
    id: "argument",
    layer: "read",
    name: "ArgumentGraph",
    file: "argument.ts",
    href: oncoBlob("src/lib/reasoning/argument.ts"),
    stat: "20,173 auto-doubts",
    role: "Holds all graph records and computes applicability gaps (lineGaps), metadata-derived objections (doubts), and eliminative standing.",
    keyExports: ["ArgumentGraph", "lineGaps", "doubts", "standing"],
    invariant: "Every required gap must carry an applicability note; metadata doubts are deduplicated by key.",
  },
  {
    id: "reasoner",
    layer: "evaluate",
    name: "Semi-formal reasoner",
    file: "reasoner.ts",
    href: oncoBlob("src/lib/reasoning/reasoner.ts"),
    stat: "90,077 ledger steps",
    role: "GRADE certainty grading with full downgrade ledger, head-to-head option comparison, plan validation, covariate overlap checks, and graph audits.",
    keyExports: ["gradeClaim", "compareOptions", "validatePlan", "whatIfResolved"],
    invariant: "No numeric probabilities on belief; adding evidence never lowers a tier; no cross-trial ranking.",
  },
  {
    id: "transferability",
    layer: "evaluate",
    name: "Transferability",
    file: "transferability.ts",
    href: oncoBlob("src/lib/reasoning/transferability.ts"),
    stat: "105 typed assumptions",
    role: "Audits that every premise-to-claim difference is bridged by a typed assumption, evaluates whatIfFails sensitivity, and runs composeEstimate.",
    keyExports: ["assumptionAudit", "whatIfFails", "composeEstimate"],
    invariant: "0 typed-assumption audit issues at 056486323; no absolute figure crosses a relative-effect assumption.",
  },
  {
    id: "decision",
    layer: "evaluate",
    name: "Three-valued eligibility",
    file: "decision.ts",
    href: oncoBlob("src/lib/reasoning/decision.ts"),
    stat: "834 decision options",
    role: "Compares a patient situation against an option's appliesTo branches to return applies, ineligible, or undetermined with minimal missing tests.",
    keyExports: ["eligibilityOf", "minimalMissingDimensions", "evaluateDecision"],
    invariant: "Unknown is never no: missing facts yield undetermined and name the tests that would settle it.",
  },
  {
    id: "safety",
    layer: "guard",
    name: "Safety gates",
    file: "patient-safety.ts",
    href: oncoBlob("src/lib/reasoning/patient-safety.ts"),
    stat: "95 SAFETY_GATES",
    role: "Checks stated patient facts against label-quoted contraindicated, hold, and warning gates, and lists any stated facts no option reads.",
    keyExports: ["SAFETY_GATES", "contraindicationAlertsFor", "unreadFactsFor"],
    invariant: "No stated fact is silently dropped; safety gates never alter an option's evidence verdict.",
  },
  {
    id: "board",
    layer: "guard",
    name: "Tumour board",
    file: "tumor-board.ts",
    href: oncoBlob("src/lib/reasoning/tumor-board.ts"),
    stat: "21 impossible pairs",
    role: "Layers open options into strata by head-to-head dominance only, separates pending tests from unmet prerequisites, and rejects impossible patient states.",
    keyExports: ["compareOptionsForBoard", "SITUATION_EXCLUSIONS"],
    invariant: "IDs break display ties only — renaming an option never changes its stratum.",
  },
  {
    id: "projection",
    layer: "guard",
    name: "Claim projection kernel",
    file: "projection.ts",
    href: oncoBlob("src/lib/reasoning/projection.ts"),
    stat: "1 cached view / claim",
    role: "The one file carrying \"kernel\" in its header: computes a single cached ClaimProjection and ModelOverview so API, record pages, Ask, and compiler agree.",
    keyExports: ["projectClaim", "projectModelOverview", "modelOpenQuestions"],
    invariant: "Grades nothing itself; pure read over ArgumentGraph cached per graph instance.",
  },
];

export const KERNEL_TIERS = [
  { id: "high", label: "High", count: 296, pct: 1.1, tone: "teal" as Tone },
  { id: "moderate", label: "Moderate", count: 4792, pct: 17.8, tone: "accent" as Tone },
  { id: "low", label: "Low", count: 9058, pct: 33.7, tone: "violet" as Tone },
  { id: "very-low", label: "Very low", count: 10775, pct: 40.1, tone: "amber" as Tone },
  { id: "untested", label: "Untested", count: 1958, pct: 7.3, tone: "rose" as Tone },
] as const;

export const COMPILER_STAGES = [
  {
    step: 1,
    title: "Lower model + config",
    stat: "77 models → 76 configs",
    detail: "distinguishingDimensions derives required questions; cards inherit option labels, argument summaries, and verbatim source spans (2,571 quotes).",
    href: oncoBlob("src/lib/reasoning/decision-compiler.ts"),
  },
  {
    step: 2,
    title: "Compile-time gates",
    stat: "64 throw sites",
    detail: "Fails the build on unasked dimensions, misquoted or word-clipped excerpts, cross-model cards, uncarded branches, or missing treatment-history questions.",
    href: oncoBlob("src/lib/reasoning/decision-compiler.ts"),
  },
  {
    step: 3,
    title: "Guided reachability",
    stat: "2,000,000 step budget",
    detail: "Proves every card reachable via a verified witness without enumerating up to 2,488,320 answer combinations; checks coverage card reachability (59 aids).",
    href: oncoBlob("src/lib/reasoning/decision-compiler.ts"),
  },
  {
    step: 4,
    title: "Browser-safe JSON",
    stat: "0 graph imports",
    detail: "clientTool emits EligibilityProgram (m/d/o) + buildCardEvidenceMeta from projection.ts. client-bundle.test.ts blocks accidental graph imports.",
    href: oncoBlob("src/lib/decision-tool-core.ts"),
  },
] as const;

// Real compiled PACIFIC card (siii-pacific) program row from nsclc-stage3-decision — powers /claims/docs/compiler.
export type CompilerQuestion = {
  id: "surgery" | "treatment" | "driver" | "pdl1";
  label: string;
  offset: number;
  options: { value: string; label: string; code: "m" | "d" | "o" }[];
};

export const PACIFIC_PROGRAM_REL = "mdodmddoddmommdo";

export const PACIFIC_QUESTIONS: readonly CompilerQuestion[] = [
  {
    id: "surgery",
    label: "Can surgery remove the cancer?",
    offset: 0,
    options: [
      { value: "no", label: "No (locally advanced)", code: "m" },
      { value: "yes", label: "Yes (resectable)", code: "d" },
      { value: "unknown", label: "Not known yet", code: "o" },
    ],
  },
  {
    id: "treatment",
    label: "Chemoradiotherapy status",
    offset: 3,
    options: [
      { value: "planning", label: "Planning concurrent", code: "d" },
      { value: "together", label: "Finished concurrent, stable", code: "m" },
      { value: "separate", label: "Finished sequential, stable", code: "d" },
      { value: "progressed", label: "Cancer grew or spread", code: "d" },
      { value: "unknown", label: "Not known yet", code: "o" },
    ],
  },
  {
    id: "driver",
    label: "EGFR or ALK result",
    offset: 8,
    options: [
      { value: "egfr", label: "EGFR ex19del / L858R", code: "d" },
      { value: "alk", label: "ALK rearrangement", code: "d" },
      { value: "neither", label: "Tested, neither found", code: "m" },
      { value: "unknown", label: "Not tested / unknown", code: "o" },
    ],
  },
  {
    id: "pdl1",
    label: "PD-L1 tumour proportion score",
    offset: 12,
    options: [
      { value: "high", label: "50% or more", code: "m" },
      { value: "mid", label: "1% to 49%", code: "m" },
      { value: "negative", label: "Below 1%", code: "d" },
      { value: "unknown", label: "Not known yet", code: "o" },
    ],
  },
];

const ref = (href: string, kind: string, title: string, detail: string, dest?: string): JsonValueRef =>
  dest ? { href, kind, title, detail, dest } : { href, kind, title, detail };

/** Linked JSON values + hover/focus tooltips across every stage of the CREATE-X walkthrough. */
export const ARCHITECTURE_JSON_REFS: Readonly<Record<string, JsonValueRef>> = {
  // Stage 1–2: PaperResult, ResultBinding, and Cohorts
  "check-results.ts": ref(
    oncoBlob("scripts/reasoning/check-results.ts"),
    "Ingestion Verifier",
    "check-results.ts",
    "Checks that every extracted estimate and confidence interval appears verbatim in its quoted source.text before a row can merge.",
  ),
  "create-x-os-hr-tnbc": ref(
    oncoBlob("src/data/paper-results-tnbc-residual-2026-12.json", "L181-L209"),
    "PaperResult",
    "CREATE-X TNBC overall survival HR",
    "Hazard ratio 0.52 (95% CI 0.30–0.90) for capecitabine vs observation in the triple-negative subgroup.",
  ),
  "create-x-tnbc": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/cohorts.json", "L104-L109"),
    "Cohort",
    "CREATE-X triple-negative subgroup",
    "Nested inside create-x-itt via containedIn; inherits the parent cohort's protocol enrolment envelope.",
  ),
  "create-x-itt": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/cohorts.json", "L98-L103"),
    "Parent Cohort · n = 910",
    "CREATE-X intention-to-treat cohort",
    "All 910 randomized HER2-negative patients (Japan & Korea, enrolled from 2007); protocol bounds: ECOG ≤ 1, age 20–74, CrCl > 50 mL/min.",
  ),
  "not-stated": ref(
    "/claims/docs/argument-graph",
    "Time origin",
    "Clock start not stated in source",
    "Recorded explicitly rather than guessed, so the kernel can flag clock shifts between randomization and surgery.",
  ),
  "assigned-treatment": ref(
    oncoBlob("src/lib/paper-result.ts", "L58-L72"),
    "Group basis",
    "Randomized treatment allocation",
    "Establishes a randomized comparison basis in PaperResultSchema (eligible to start High in GRADE grading).",
  ),
  abstract: ref(
    "/claims/docs/ingestion",
    "Source section",
    "Abstract-only extraction",
    "3,975 of 70,579 results are read from abstracts; the verifier refetches the abstract and requires an exact contiguous match.",
  ),
  "overall-survival": ref(
    oncoBlob("src/lib/reasoning/argument-schema.ts", "L10-L60"),
    "Typed Endpoint",
    "overall-survival (death family)",
    "One of 70 typed endpoints in ENDPOINTS; lines only answer doubts on other lines within the same endpoint family.",
  ),
  capecitabine: ref(
    oncoBlob("src/data/reasoning/tnbc-residual/bindings.ts", "L80-L92"),
    "Intervention · drug",
    "Capecitabine (adjuvant)",
    "Normalized corpus drug ID shared across ResultBinding, Claim, DecisionOption, and compiled card capecitabine.",
  ),

  // Stage 3: Direct claim, Translation claim, Defeater, DecisionOption
  "capecitabine-os-residual-tnbc-without-io": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L39-L55"),
    "Direct Effect Claim",
    "Capecitabine OS without prior immunotherapy",
    "Combines CREATE-X & SYSUCC-001 (supporting) with GEICAM/CIBOMA (disputing); grades High → Very low.",
  ),
  "capecitabine-dfs-residual-tnbc-without-io": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L19-L37"),
    "Direct Effect Claim (premise)",
    "Capecitabine DFS without prior immunotherapy",
    "CREATE-X DFS HR 0.58 (95% CI 0.39–0.87) vs GEICAM/CIBOMA neoadjuvant HR 1.006; bridged to OS by endpoint-equivalence.",
  ),
  "sysucc-001-os-hr-fas-10y": ref(
    oncoBlob("src/data/paper-results-tnbc-residual-2026-12.json", "L1612-L1650"),
    "PaperResult (supporting)",
    "SYSUCC-001 10-year OS HR 0.67",
    "Post-hoc 10-year update of metronomic capecitabine vs observation (95% CI 0.45–1.01, P = 0.058); supersedes 2021 cut.",
  ),
  "geicam-ciboma-os-hr-itt": ref(
    oncoBlob("src/data/paper-results-tnbc-residual-2026-12.json", "L384-L420"),
    "PaperResult (disputing)",
    "GEICAM/CIBOMA ITT OS HR 0.92",
    "Extended adjuvant capecitabine vs observation across 876 early TNBC patients (95% CI 0.66–1.28, P = 0.623); triggers inconsistency downgrade.",
  ),
  "capecitabine-effect-carries-over-after-io": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L149-L189"),
    "Translation Claim",
    "Extrapolation after neoadjuvant pembrolizumab",
    "Bridges pre-IO randomized claims into post-KEYNOTE-522 residual TNBC via two typed transferability assumptions.",
  ),
  "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-absence.ts", "L35-L49"),
    "Absence Claim",
    "Dated PubMed & ClinicalTrials.gov search",
    "Records that no RCT has tested capecitabine after neoadjuvant pembrolizumab; tracks ongoing NCT07869628 & CAPPA (NCT05973864).",
  ),
  "ratio-holds-after-io": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L159-L168"),
    "Typed TransferAssumption",
    "effect-homogeneity across neoadjuvant IO",
    "Bridges neoadjuvantImmunotherapy; carries relative-effect; failsTo no-effect; marked contested by open defeater.",
  ),
  "effect-homogeneity": ref(
    oncoBlob("src/lib/reasoning/transferability.ts"),
    "Transfer kind",
    "Relative effect carries to target population",
    "One of 10 typed transfer kinds audited by assumptionAudit() — prevents carrying raw survival rates across relative assumptions.",
  ),
  "dfs-benefit-points-to-survival": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L169-L177"),
    "Typed TransferAssumption",
    "endpoint-equivalence (DFS → OS direction)",
    "Bridges endpoint; carries direction-only (not magnitude); status unchallenged.",
  ),
  "endpoint-equivalence": ref(
    oncoBlob("src/lib/reasoning/transferability.ts"),
    "Transfer kind",
    "Endpoint direction transfers across outcomes",
    "Allows a DFS premise to support the direction of an OS translation claim without copying its effect size.",
  ),
  "capecitabine-after-io-extrapolation-untested": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L85-L92"),
    "Open Defeater · undercutting",
    "Targets assumption ratio-holds-after-io",
    "Aims at the extrapolation assumption itself rather than the retrospective lines, surfacing directly on the compiled card.",
  ),
  undercutting: ref(
    "/claims/docs/argument-graph",
    "Defeater kind",
    "Undercutting defeater",
    "Challenges the link from evidence or assumption to conclusion without claiming the opposite effect (25,320 of 26,220 defeaters).",
  ),
  "opt-tnbc-adjuvant-capecitabine": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/decision.ts", "L38-L73"),
    "DecisionOption",
    "Add adjuvant capecitabine",
    "One of 8 options in tnbc-residual-adjuvant-decision; cites both pre-IO and translation claims alongside 6 opposing claims.",
  ),
  "tnbc-residual-adjuvant-decision": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/decision.ts", "L16-L168"),
    "DecisionModel · 8 options",
    "Adjuvant therapy for residual TNBC",
    "Groups 8 adjuvant options (capecitabine, olaparib, pembrolizumab, radiotherapy, ctDNA, observation); 0 of 28 pairs are head-to-head.",
  ),
  "capecitabine-plus-pembrolizumab-toxicity": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L116-L134"),
    "Safety Claim (against)",
    "Combined capecitabine + pembrolizumab toxicity",
    "Neo-Real discontinuation 11.2% vs 5.7% and single-centre Yale timing series; listed under argumentsAgainst.",
  ),
  "capecitabine-benefit-non-basal": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L57-L76"),
    "Effect Claim (against)",
    "Non-basal vs basal subtype disagreement",
    "GEICAM/CIBOMA exploratory IHC subgroup favoured non-basal (HR 0.53 vs 0.942), conflicting with SYSUCC-001 FOXC1.",
  ),

  // Stage 4: Reasoning Kernel IR
  gradeClaim: ref(
    oncoBlob("src/lib/reasoning/reasoner.ts"),
    "Reasoning Kernel · reasoner.ts",
    "gradeClaim(claimId)",
    "Deterministic GRADE grader: starts from study design, steps down at most once per domain, and records every downgrade in a ledger.",
  ),
  projectClaim: ref(
    oncoBlob("src/lib/reasoning/projection.ts", "L125-L151"),
    "Claim Projection Kernel",
    "projectClaim(graph, claimId)",
    "Computes one cached ClaimProjection per claim so the API, record pages, Ask, and compiled decision aids always agree.",
  ),
  eligibilityOf: ref(
    oncoBlob("src/lib/reasoning/decision.ts"),
    "Three-Valued Eligibility",
    "eligibilityOf(option, patient)",
    "Returns applies, ineligible, or undetermined with minimalMissingDimensions when a required clinical fact is unknown.",
  ),
  "decision-compiler.ts": ref(
    oncoBlob("src/lib/reasoning/decision-compiler.ts"),
    "Decision Compiler",
    "decision-compiler.ts",
    "Lowers a DecisionModel and its cached ClaimProjections into a browser-safe EligibilityProgram, enforcing 64 compile-time gates.",
  ),
  "very-low": ref(
    "/claims/docs/kernel",
    "GRADE Certainty Tier",
    "Very low certainty",
    "10,775 of 26,879 claims grade very-low; every step down is logged with its domain and cause in the ledger.",
  ),
  low: ref(
    "/claims/docs/kernel",
    "GRADE Certainty Tier",
    "Low certainty",
    "Observational effect lines start low; 9,058 of 26,879 claims finish at low certainty.",
  ),
  contested: ref(
    oncoBlob("src/lib/reasoning/transferability.ts"),
    "Assumption status",
    "Contested by open defeater",
    "An open defeater targets this typed assumption; whatIfFails() propagates its fallback across downstream options.",
  ),
  unchallenged: ref(
    oncoBlob("src/lib/reasoning/transferability.ts"),
    "Assumption status",
    "No open defeater on this assumption",
    "No open defeater currently targets dfs-benefit-points-to-survival; it remains explicit and auditable in the graph.",
  ),

  // Stage 5: Compiled Decision Aid IR
  "tnbc-after-chemotherapy": ref(
    oncoBlob("src/data/compiled-tools/tnbc-after-chemotherapy.ts"),
    "Compiled Decision Aid",
    "TNBC after chemotherapy (CardSpec aid)",
    "One of 9 compiled aids replacing a hand-written reference with proved 24/24 parity (11 cards, 2,323-byte program).",
  ),
  dmmmdmdmmmmm: ref(
    "/claims/docs/compiler#decision-compiler",
    "EligibilityProgram row",
    "12-char m/d/o branch string (capecitabine)",
    "Encodes response (dmmm), brca (dmd), pembro (mm), plus 3 derived io slots (mmm) for browser-side evaluation.",
    "Try the live m/d/o evaluator on Compiler →",
  ),
  "weakest-claim": ref(
    oncoBlob("src/lib/reasoning/decision-compiler.ts", "L210-L224"),
    "Card tier rule",
    "CardSpec tier = weakest cited claim",
    "buildCardEvidenceMeta assigns a CardSpec card the weakest tier among its linked claims from projection.ts.",
  ),
  "foxc1-points-both-ways": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L18-L25"),
    "Open Defeater · rebutting",
    "GEICAM/CIBOMA vs SYSUCC-001 FOXC1 split",
    "Two trials read FOXC1 basal-like status in opposite directions; surfaced directly in CardEvidenceMeta.",
  ),
  "create-x-subgroup-rates-have-no-time-point": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L34-L41"),
    "Open Defeater · undermining",
    "CREATE-X abstract omits landmark time",
    "Flags that 78.8% vs 70.3% OS is printed without a time point in the abstract, preventing silent assumptions.",
  ),
  "lee-lvi-rcb3-observational-confounding": ref(
    oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L68-L75"),
    "Open Defeater · undercutting",
    "Non-randomized Lee et al. risk cohort",
    "Unadjusted observational assignment with risk groups derived on the same dataset (P = 0.066).",
  ),
};
