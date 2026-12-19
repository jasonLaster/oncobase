// Verified architecture data for /claims/docs/architecture.
// Every ID, quote, figure, file path, and count comes from OnCo at commit
// 36f4e04d47e05e76a63b8727974ad7c6ec5d7f08 (measured scale at 056486323).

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
  { name: "Compiled decision aids", detail: "76 compiled aids running EligibilityProgram JSON in the browser", href: "/claims/docs/compiler" },
  { name: "Convex store & editions", detail: "Immutable SHA-256 editions checked against EntitySchema, PaperResultSchema & GRAPH_SCHEMAS", href: oncoBlob("docs/convex/README.md") },
  { name: "Explorer", detail: "Separate Vite client on public Convex queries (394,778 edges, ships no corpus)", href: "/claims/docs/explorer" },
] as const;

export const PSEUDOCODE_GRADE_CLAIM = `function gradeClaim(claim, graph):
  // 1. Pick the starting tier from the strongest primary study design
  tier = hasRandomizedTrial(claim) ? "high" : "low"
  lowered = new Set()  // no GRADE domain is ever counted twice

  // 2. Check each GRADE domain once (risk-of-bias, indirectness, inconsistency, imprecision)
  for domain of ["risk-of-bias", "indirectness", "inconsistency", "imprecision"]:
    if hasConcern(claim, domain, graph) and not lowered.has(domain):
      tier = stepDown(tier)          // high → moderate → low → very-low
      lowered.add(domain)
      ledger.push({ domain, steps: -1, reason })

  // 3. A translation claim can never outrank its weakest premise
  for premise of claim.premises:
    tier = weakerOf(tier, gradeClaim(premise, graph).tier)

  return { start, tier, ledger }     // deterministic — no LLM, no belief %`;

export const PSEUDOCODE_ELIGIBILITY = `function eligibilityOf(option, patient):
  missing = []
  for [dim, allowed] of entries(option.appliesTo):
    value = patient[dim]
    if value is undefined or value == "unknown":
      missing.push(dim)              // never guess yes or no!
    else if not overlaps(value, allowed):
      return { eligibility: "ineligible", dependsOn: [] }

  if missing.length > 0:
    return { eligibility: "undetermined", dependsOn: missing }
  return { eligibility: "applies", dependsOn: [] }

function checkSafetyGates(option, patient):
  // Runs in parallel — a warning never hides or rewrites the trial evidence
  return SAFETY_GATES.filter(g => matches(patient[g.dimension], g.when)
                               && touchesDrug(option, g.drugs))`;

export const PSEUDOCODE_COMPILE = `function compileDecisionModelToTool(graph, model, config):
  // 1. Run 64 compile-time invariant checks (exact quotes, no unasked splits)
  assertVerbatimQuotes(config.cards, graph)
  assertDistinguishingQuestionsAsked(model, config.questions)

  // 2. Prove every card reachable within SEARCH_BUDGET (2,000,000 steps)
  for card of config.cards:
    card.witness = findReachableAnswerSet(model, card, budget = 2_000_000)

  // 3. Emit compact browser program + CardEvidenceMeta (0 graph imports)
  return { program: encodeMdoStrings(config), meta: buildCardEvidenceMeta(graph) }`;

export const PSEUDOCODE_RUN_PROGRAM = `// Branch string for siii-pacific: "mdodmddoddmommdo" (16 answer buttons)
//   m = inside branch  |  d = disqualifies  |  o = leaves dimension open
function runProgram(branchRel, selectedButtonIndices):
  sawOpen = false
  for idx of selectedButtonIndices:
    code = branchRel[idx]
    if code == "d": return "ineligible"     // one contradiction rules it out
    if code == "o": sawOpen = true          // wait for missing test (e.g. PD-L1)
  return sawOpen ? "undetermined" : "applies"`;

export type LedgerRow = { domain: string; steps: number; reason: string };

export type StructuredCard = {
  badge: string;
  tag?: string;
  tone: Tone;
  title: string;
  fields: readonly (readonly [string, string])[];
};

export type WorkedExample = {
  id: "create-x" | "pacific";
  stages: {
    ingestion: {
      headline: string;
      citation: string;
      identifiers: string[];
      sectionLabel: string;
      quote: string;
      verifiedNumbers: string[];
      checks: string[];
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
    evidence: {
      headline: string;
      cards: readonly StructuredCard[];
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
    graph: {
      headline: string;
      cards: readonly StructuredCard[];
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
    kernel: {
      headline: string;
      startTier: string;
      finalTier: string;
      claimId: string;
      ledger: LedgerRow[];
      extraTitle: string;
      extraItems: { label: string; value: string; tone?: Tone }[];
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
    compiler: {
      headline: string;
      cards: readonly StructuredCard[];
      cardTitle: string;
      cardTier: string;
      cardTierRule: string;
      cardQuote: string;
      cardQuoteSource: string;
      witness: string;
      programRel: string;
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
  };
};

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
    title: "Lower model + config",
    stat: "77 models → 76 configs",
    detail: "distinguishingDimensions derives required questions; cards inherit option labels, argument summaries, and verbatim source spans (2,571 quotes).",
  },
  {
    title: "Compile-time gates",
    stat: "64 throw sites",
    detail: "Fails the build on unasked dimensions, misquoted or word-clipped excerpts, cross-model cards, uncarded branches, or missing treatment-history questions.",
  },
  {
    title: "Guided reachability",
    stat: "2,000,000 step budget",
    detail: "Proves every card reachable via a verified witness without enumerating up to 2,488,320 answer combinations; checks coverage card reachability (59 aids).",
  },
  {
    title: "Browser-safe JSON",
    stat: "0 graph imports",
    detail: "clientTool emits EligibilityProgram (m/d/o) + buildCardEvidenceMeta from projection.ts. client-bundle.test.ts blocks accidental graph imports.",
  },
] as const;

export type CompilerQuestion = {
  id: "surgery" | "treatment" | "driver" | "pdl1";
  label: string;
  offset: number;
  options: { value: string; label: string; code: "m" | "d" | "o" }[];
};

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

