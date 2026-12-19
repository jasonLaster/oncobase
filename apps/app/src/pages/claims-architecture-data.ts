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
  { name: "Static site & API", detail: "Next.js static export + public/api/v1/ + Ask index; no browser DB calls", href: "#from-a-record-to-a-page" },
  { name: "Compiled decision aids", detail: "76 aids running EligibilityProgram JSON in the browser (0 hand-written served)", href: "/claims/docs/compiler" },
  { name: "Convex store & editions", detail: "Immutable SHA-256 editions checked against EntitySchema, PaperResultSchema & GRAPH_SCHEMAS", href: oncoBlob("docs/convex/README.md") },
  { name: "Explorer", detail: "Separate Vite client on public Convex queries (394,778 edges, ships no corpus)", href: "/claims/docs/explorer" },
] as const;

export const PARTS_TABLE = [
  { part: "Catalogue", what: "Typed records for cancers, drugs, trials, papers and 17 other kinds, with links checked in both directions.", doc: "This page, From a record to a page", href: "#from-a-record-to-a-page" },
  { part: "Paper results", what: "One row per reported estimate, with the verbatim source span it was read from.", doc: "Ingestion", href: "/claims/docs/ingestion" },
  { part: "Argument graph", what: "Bindings, cohorts, claims, evidence lines, typed assumptions, defeaters, model inputs and decision models.", doc: "The argument graph", href: "/claims/docs/argument-graph" },
  { part: "Reasoning kernel", what: "The program that reads the graph: applicability gaps, doubts, certainty grades, eligibility, option comparison and safety gates.", doc: "The reasoning kernel", href: "/claims/docs/kernel" },
  { part: "Decision compiler", what: "Turns a decision model into an interactive decision aid whose cards quote their sources.", doc: "The decision compiler", href: "/claims/docs/compiler" },
  { part: "Ingestion", what: "Pools of papers assigned through a ledger, extracted, verified against the source text and merged.", doc: "Ingestion", href: "/claims/docs/ingestion" },
  { part: "Convex store", what: "Revisions, changesets and immutable editions of the same records, plus the Explorer read model.", doc: "Convex overview", href: oncoBlob("docs/convex/README.md") },
  { part: "Explorer", what: "A separate client that reads the Convex store through public queries.", doc: "How the Explorer reads Convex", href: "/claims/docs/explorer" },
  { part: "Evaluations", what: "Probe suites with floors that only rise, and an archive of every run.", doc: "Evaluation registry", href: "/claims/docs/evals" },
  { part: "Ask", what: "Deterministic question answering over the catalogue and the graph.", doc: "Ask OnCo", href: oncoBlob("docs/ASK.md") },
] as const;

export type LedgerRow = { domain: string; steps: number; reason: string; status?: string };

export type WorkedExample = {
  id: "create-x" | "pacific";
  shortTitle: string;
  title: string;
  contrastTag: string;
  summary: string;
  stages: {
    ingestion: {
      irType: string;
      headline: string;
      explanation: string;
      paperId: string;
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
      irType: string;
      headline: string;
      explanation: string;
      facts: { label: string; value: string }[];
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
    graph: {
      irType: string;
      headline: string;
      explanation: string;
      highlights: { badge: string; tone: Tone; title: string; detail: string }[];
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
    kernel: {
      irType: string;
      headline: string;
      explanation: string;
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
      irType: string;
      headline: string;
      explanation: string;
      aidId: string;
      stats: { label: string; value: string }[];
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

export const WORKED_EXAMPLES: readonly WorkedExample[] = [
  {
    id: "create-x",
    shortTitle: "CREATE-X → Residual TNBC",
    title: "Residual triple-negative breast cancer (CREATE-X → capecitabine)",
    contrastTag: "Cross-era translation · typed assumptions · open defeater",
    summary: "Traces an abstract-extracted subgroup hazard ratio from CREATE-X through a direct effect claim, a translation claim bridging the pre- to post-pembrolizumab era via typed assumptions, and into a CardSpec-compiled decision aid.",
    stages: {
      ingestion: {
        irType: "Verbatim source span + check-results + span verifier",
        headline: "Abstract span anchored to Masuda et al., NEJM 2017",
        explanation: "CREATE-X predates routine neoadjuvant pembrolizumab. Ingestion extracts the triple-negative overall survival subgroup estimate with its exact abstract sentence; check-results verifies every stored number (0.52, 0.30, 0.90) appears verbatim in that span.",
        paperId: "paper-create-x-adjuvant-capecitabine-nejm-2017",
        citation: "Masuda et al., N Engl J Med 2017",
        identifiers: ["PMID 28564564", "DOI 10.1056/NEJMoa1612645", "section: abstract"],
        sectionLabel: "Abstract (verbatim source span)",
        quote: "Among patients with triple-negative disease, the rate of disease-free survival was 69.8% in the capecitabine group versus 56.1% in the control group (hazard ratio for recurrence, second cancer, or death, 0.58; 95% CI, 0.39 to 0.87), and the overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90).",
        verifiedNumbers: ["0.52", "0.30", "0.90", "78.8%", "70.3%"],
        checks: [
          "check-results.ts confirms estimate 0.52 and 95% CI [0.30, 0.90] appear in source.text.",
          "Abstract gives no subgroup n, no TNBC definition, and no time origin — stored explicitly as timeOrigin: \"not-stated\" instead of guessing.",
        ],
        codeTitle: "Paper entity + extraction span (PMID 28564564)",
        code: `{
  "entity": "paper-create-x-adjuvant-capecitabine-nejm-2017",
  "pmid": "28564564",
  "doi": "10.1056/NEJMoa1612645",
  "source": {
    "section": "abstract",
    "text": "Among patients with triple-negative disease ... overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90)."
  }
}`,
        sources: [
          { label: "paper-results-tnbc-residual-2026-12.json", href: oncoBlob("src/data/paper-results-tnbc-residual-2026-12.json", "L181-L209") },
          { label: "tnbc-evidence-papers-treatment.ts", href: oncoBlob("src/data/spikes/tnbc-evidence-papers-treatment.ts", "L100-L115") },
        ],
      },
      evidence: {
        irType: "PaperResult + ResultBinding + Cohort (with EnrolmentEnvelope)",
        headline: "Typed result row, situation binding, and parent protocol envelope",
        explanation: "The raw PaperResult keeps the paper's wording while ResultBinding maps it into the 373-dimension situation vocabulary (neoadjuvantImmunotherapy: [\"not-given\"], clinicalStage left open). Cohort create-x-tnbc nests inside create-x-itt (n = 910), inheriting its quoted protocol EnrolmentEnvelope.",
        facts: [
          { label: "PaperResult", value: "create-x-os-hr-tnbc · HR 0.52 (95% CI 0.30–0.90) · groupBasis: assigned-treatment" },
          { label: "ResultBinding", value: "breast-cancer · triple-negative · post-neoadjuvant · neoadjuvantImmunotherapy: not-given" },
          { label: "Cohort nesting", value: "create-x-tnbc ⊂ create-x-itt (n = 910, trial: create-x)" },
          { label: "Protocol envelope", value: "ECOG ≤ 1 · age 20–74 · CNS excluded · CrCl > 50 mL/min (quoted from UMIN000000843 & NEJM)" },
        ],
        codeTitle: "PaperResult + ResultBinding + inherited EnrolmentEnvelope",
        code: `// PaperResult (create-x-os-hr-tnbc)
{
  "id": "create-x-os-hr-tnbc", "kind": "relative-effect", "measure": "hazard-ratio",
  "cohort": "create-x-tnbc", "timeOrigin": "not-stated",
  "groupBasis": "assigned-treatment",
  "subgroup": { "basis": "measured-characteristic", "formedAt": "before-randomization", "containedIn": "create-x-itt" },
  "estimate": 0.52, "confidenceInterval": { "levelPercent": 95, "lower": 0.3, "upper": 0.9 }
}

// ResultBinding
{
  "result": "create-x-os-hr-tnbc", "endpoint": "overall-survival",
  "population": {
    "cancer": "breast-cancer", "receptorStatus": ["triple-negative"],
    "phase": ["post-neoadjuvant"],
    "pathologicResponse": ["rcb-i", "rcb-ii", "rcb-iii", "residual-class-not-stated"],
    "neoadjuvantImmunotherapy": ["not-given"]
  },
  "intervention": ["capecitabine"], "comparatorKind": "observation"
}`,
        sources: [
          { label: "tnbc-residual/bindings.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/bindings.ts", "L80-L92") },
          { label: "paper-result.ts", href: oncoBlob("src/lib/paper-result.ts", "L19-L72") },
        ],
      },
      graph: {
        irType: "Claim (effect + translation) + TransferAssumption + Defeater + DecisionModel",
        headline: "Direct claim feeds a translation claim with typed assumptions and an open defeater",
        explanation: "First, capecitabine-os-residual-tnbc-without-io joins CREATE-X and SYSUCC-001 (supporting) against GEICAM/CIBOMA (disputing). Then translation claim capecitabine-effect-carries-over-after-io carries that premise into the post-pembrolizumab era using two typed assumptions — and an open undercutting defeater aims straight at ratio-holds-after-io.",
        highlights: [
          { badge: "Direct effect claim", tone: "accent", title: "capecitabine-os-residual-tnbc-without-io", detail: "2 supporting RCT lines (CREATE-X, SYSUCC-001) + 1 disputing RCT line (GEICAM/CIBOMA), each with applicability notes for clinicalStage & subgroup." },
          { badge: "Typed assumption", tone: "amber", title: "ratio-holds-after-io (effect-homogeneity)", detail: "bridges: [\"neoadjuvantImmunotherapy\"] · carries: \"relative-effect\" · failsTo: \"no-effect\" · untestedPer: no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab." },
          { badge: "Open defeater", tone: "rose", title: "capecitabine-after-io-extrapolation-untested", detail: "status: open · kind: undercutting · targets { claim, assumption: \"ratio-holds-after-io\" } — marks the assumption contested." },
          { badge: "Decision model", tone: "violet", title: "tnbc-residual-adjuvant-decision", detail: "8 options (including opt-tnbc-adjuvant-capecitabine citing both claims + 6 argumentsAgainst + 1 absence claim); 0 of 28 pairs head-to-head." },
        ],
        codeTitle: "Translation claim + typed assumption + targeted open defeater",
        code: `// Claim (kind: "translation")
{
  "id": "capecitabine-effect-carries-over-after-io",
  "situation": { "...RESIDUAL_AFTER_IO": true, "neoadjuvantImmunotherapy": ["given"] },
  "premises": [
    "capecitabine-os-residual-tnbc-without-io",
    "capecitabine-dfs-residual-tnbc-without-io",
    "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab"
  ],
  "assumptions": [{
    "id": "ratio-holds-after-io", "kind": "effect-homogeneity",
    "bridges": ["neoadjuvantImmunotherapy"],
    "carries": "relative-effect", "failsTo": "no-effect",
    "untestedPer": "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab"
  }]
}

// Defeater (aimed at the assumption itself)
{
  "id": "capecitabine-after-io-extrapolation-untested",
  "kind": "undercutting", "status": "open",
  "target": { "claim": "capecitabine-effect-carries-over-after-io", "assumption": "ratio-holds-after-io" },
  "basis": { "claim": "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab" }
}`,
        sources: [
          { label: "claims-capecitabine.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L39-L55") },
          { label: "claims-capecitabine.ts (translation)", href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L149-L189") },
          { label: "tnbc-residual/defeaters.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L85-L92") },
          { label: "tnbc-residual/decision.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/decision.ts", "L38-L73") },
        ],
      },
      kernel: {
        irType: "lineGaps + doubts + gradeClaim ledger + standing + projection",
        headline: "Direct RCT claim drops High → Very low; translation stays Very low with contested assumption",
        explanation: "The kernel compares CREATE-X's binding against the claim (flagging clinicalStage broader: claim II|III vs result any), raises subgroup and interaction-untested doubts, and grades capecitabine-os-residual-tnbc-without-io from high down three steps to very-low. The translation claim cannot outrank its weakest premise or observational lines, staying very-low with ratio-holds-after-io marked contested.",
        claimId: "capecitabine-os-residual-tnbc-without-io",
        startTier: "high",
        finalTier: "very-low",
        ledger: [
          { domain: "design", steps: 0, reason: "randomized evidence starts high" },
          { domain: "risk-of-bias", steps: 1, reason: "every primary line: post-hoc analysis; subgroup not stated as prespecified", status: "residual" },
          { domain: "indirectness", steps: 1, reason: "every primary line departs from the claim (clinicalStage, pathologicResponse, phase)", status: "residual" },
          { domain: "inconsistency", steps: 1, reason: "1 disputing line(s) of the same or stronger design (geicam-ciboma-os-hr-itt)", status: "residual" },
        ],
        extraTitle: "Translation claim standing (capecitabine-effect-carries-over-after-io)",
        extraItems: [
          { label: "Start → Final tier", value: "low (4 observational lines) → very-low (−1 indirectness; premises also reach very-low)", tone: "amber" },
          { label: "Assumption status", value: "ratio-holds-after-io: contested · dfs-benefit-points-to-survival: unchallenged", tone: "rose" },
          { label: "Doubts counted", value: "3 open doubts (1 own + 2 inherited), 32 accepted residual doubts across claim & premises" },
          { label: "Option pairs", value: "0 of 28 pairs in tnbc-residual-adjuvant-decision have a head-to-head trial (all 28 unranked)" },
        ],
        codeTitle: "ClaimProjection + standing (projection.ts / argument.ts)",
        code: `{
  "id": "capecitabine-effect-carries-over-after-io",
  "start": "low", "tier": "very-low", "independentCohorts": 4,
  "openDefeaters": [{
    "id": "capecitabine-after-io-extrapolation-untested",
    "kind": "undercutting"
  }],
  "openDoubts": 3, "acceptedDoubts": 32,
  "assumptions": [
    { "id": "ratio-holds-after-io", "status": "contested", "failsTo": "no-effect" },
    { "id": "dfs-benefit-points-to-survival", "status": "unchallenged", "failsTo": "source-does-not-apply" }
  ]
}`,
        sources: [
          { label: "reasoner.ts", href: oncoBlob("src/lib/reasoning/reasoner.ts") },
          { label: "transferability.ts", href: oncoBlob("src/lib/reasoning/transferability.ts") },
          { label: "projection.ts", href: oncoBlob("src/lib/reasoning/projection.ts", "L125-L151") },
        ],
      },
      compiler: {
        irType: "CompileConfig (CardSpecs) → ToolCard + CardEvidenceMeta + EligibilityProgram",
        headline: "Compiled aid replaces hand-written tool with 24/24 parity and verbatim CREATE-X quotes",
        explanation: "tnbc-after-chemotherapy is one of 9 aids compiled with CardSpecs to replace a legacy hand-written aid. The compiler checks every quote verbatim against the graph (even rewording rounded \"79 in 100\" to CREATE-X's exact \"78.8%\"), proves all 11 cards reachable, and attaches CardEvidenceMeta surfacing all 4 open defeaters.",
        aidId: "tnbc-after-chemotherapy",
        stats: [
          { label: "Questions", value: "3 (response, brca, pembro)" },
          { label: "Cards / answer sets", value: "11 cards · 24 combinations" },
          { label: "Program size", value: "2,323 bytes JSON" },
          { label: "Cited papers on card", value: "12 PubMed papers · 4 open defeaters" },
        ],
        cardTitle: "Residual disease without a BRCA variant: capecitabine is the usual offer",
        cardTier: "very-low",
        cardTierRule: "weakest-claim",
        cardQuote: "Among patients with triple-negative disease, the rate of disease-free survival was 69.8% in the capecitabine group versus 56.1% in the control group (hazard ratio for recurrence, second cancer, or death, 0.58; 95% CI, 0.39 to 0.87), and the overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90).",
        cardQuoteSource: "Masuda et al., CREATE-X, N Engl J Med 2017 (DOI 10.1056/NEJMoa1612645)",
        witness: "{ response: \"rcb1\", brca: \"none\", pembro: \"yes\" }",
        programRel: "dmmmdmdmmmmm",
        codeTitle: "Compiled card metadata + witness + EligibilityProgram entry",
        code: `{
  "toolId": "tnbc-after-chemotherapy",
  "card": "capecitabine",
  "witness": { "response": "rcb1", "brca": "none", "pembro": "yes" },
  "programOption": { "card": 4, "companion": true, "branches": [{ "rel": "dmmmdmdmmmmm", "fixed": [] }] },
  "cardEvidenceMeta": {
    "tier": "very-low", "tierRule": "weakest-claim",
    "claims": 7, "papers": 12,
    "openDefeaters": [
      "foxc1-points-both-ways",
      "create-x-subgroup-rates-have-no-time-point",
      "lee-lvi-rcb3-observational-confounding",
      "capecitabine-after-io-extrapolation-untested"
    ]
  }
}`,
        sources: [
          { label: "compiled-tools/tnbc-after-chemotherapy.ts", href: oncoBlob("src/data/compiled-tools/tnbc-after-chemotherapy.ts", "L74-L127") },
          { label: "decision-compiler.ts", href: oncoBlob("src/lib/reasoning/decision-compiler.ts", "L217-L224") },
        ],
      },
    },
  },
  {
    id: "pacific",
    shortTitle: "PACIFIC → Stage III NSCLC",
    title: "Stage III unresectable NSCLC (PACIFIC 5-year → durvalumab)",
    contrastTag: "Full-text span · supersedes chain · 3-valued eligibility · m/d/o program",
    summary: "Traces a full-text PMC9015199 result that supersedes an earlier data cut through a multi-option clinical decision model with three-valued PD-L1 eligibility, incomparable trial pairs, an ILD safety gate, and a 1,618-byte browser program.",
    stages: {
      ingestion: {
        irType: "Full-text PMC span + context span + span verifier",
        headline: "Full-text Results span verified against PMC9015199 (Spigel et al., JCO 2022)",
        explanation: "Unlike CREATE-X's abstract-only row, PACIFIC's 5-year update was extracted from full text (PMC9015199 Results), carrying both the verbatim estimate sentence and a separate context span for follow-up duration. verify-fulltext-spans.ts refetches the article independently to confirm every quote.",
        paperId: "paper-spigel-pacific-five-year-survival-jco-2022",
        citation: "Spigel et al., J Clin Oncol 2022",
        identifiers: ["PMID 35108059", "PMC9015199", "DOI 10.1200/JCO.21.01308", "section: full-text (Results)"],
        sectionLabel: "Results (verbatim full-text span)",
        quote: "Updated OS was consistent with the primary analysis, with a 28% reduction in the risk of death with durvalumab versus placebo (stratified HR, 0.72; 95% CI, 0.59 to 0.89; Fig 2A).",
        verifiedNumbers: ["0.72", "0.59", "0.89", "34.2", "61.6"],
        checks: [
          "Full-text location \"Results\" verified against PMC9015199; context span records 34.2-month all-patient and 61.6-month censored follow-up.",
          "Merged in paper-results.ts with id \"wave9h-pacific-os-hr\" and supersedes link to earlier 3-year cut \"siii-pacific-update\" (HR 0.69).",
        ],
        codeTitle: "Full-text source + context spans (PMID 35108059)",
        code: `{
  "entity": "paper-spigel-pacific-five-year-survival-jco-2022",
  "pmid": "35108059",
  "source": {
    "section": "full-text", "location": "Results",
    "url": "https://pmc.ncbi.nlm.nih.gov/articles/PMC9015199/",
    "text": "Updated OS was consistent with the primary analysis, with a 28% reduction in the risk of death with durvalumab versus placebo (stratified HR, 0.72; 95% CI, 0.59 to 0.89; Fig 2A)."
  },
  "context": {
    "location": "Results",
    "text": "Median duration of follow-up was 34.2 months (range, 0.2-74.7 months) for all randomly assigned patients and 61.6 months (0.4-74.7 months) for censored patients"
  }
}`,
        sources: [
          { label: "paper-results-lung.json", href: oncoBlob("src/data/paper-results-lung.json", "L1-L50") },
          { label: "lung-evidence-papers-immunotherapy.ts", href: oncoBlob("src/data/spikes/lung-evidence-papers-immunotherapy.ts", "L70-L81") },
        ],
      },
      evidence: {
        irType: "PaperResult (with supersedes) + ResultBinding + Cohort",
        headline: "Superseding 5-year cut with randomization clock and Cox stratification metadata",
        explanation: "wave9h-pacific-os-hr explicitly declares supersedes: \"siii-pacific-update\" (HR 0.69, 95% CI 0.55–0.86) so the graph knows which data cut is current and gates fail any claim resting only on replaced figures. Its ResultBinding records a qualified drug intervention and leaves PD-L1 and EGFR open because PACIFIC enrolled all-comers.",
        facts: [
          { label: "PaperResult", value: "wave9h-pacific-os-hr · HR 0.72 (95% CI 0.59–0.89) · timeOrigin: randomization · analysis: exploratory" },
          { label: "Supersedes chain", value: "supersedes: \"siii-pacific-update\" (earlier HR 0.69, 95% CI 0.55–0.86)" },
          { label: "ResultBinding", value: "nsclc · clinicalStage: III · drug: durvalumab(consolidation-after-concurrent-chemoradiotherapy) vs placebo" },
          { label: "Cohort", value: "wave9h-pacific-itt (n = 713 randomized without progression after concurrent CRT, trial: pacific)" },
        ],
        codeTitle: "PaperResult + ResultBinding + Cohort (PACIFIC 5-year)",
        code: `// PaperResult (wave9h-pacific-os-hr)
{
  "id": "wave9h-pacific-os-hr", "kind": "relative-effect", "measure": "hazard-ratio",
  "cohort": "wave9h-pacific-itt", "timeOrigin": "randomization",
  "supersedes": "siii-pacific-update",
  "analysis": "exploratory", "analysisSet": "intention-to-treat",
  "model": { "type": "cox", "stratifiedBy": ["age", "sex", "smoking history"] },
  "estimate": 0.72, "confidenceInterval": { "levelPercent": 95, "lower": 0.59, "upper": 0.89 }
}

// ResultBinding
{
  "result": "wave9h-pacific-os-hr", "endpoint": "overall-survival",
  "population": { "cancer": "nsclc", "clinicalStage": ["III"], "lungStage": ["IIIB"] },
  "intervention": [{ "kind": "drug", "id": "durvalumab", "qualifier": "consolidation-after-concurrent-chemoradiotherapy" }],
  "comparatorKind": "placebo"
}`,
        sources: [
          { label: "paper-results.ts (merge)", href: oncoBlob("src/data/paper-results.ts", "L305-L315") },
          { label: "nsclc-stage3/inputs.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/inputs.ts", "L23-L45") },
        ],
      },
      graph: {
        irType: "Claim + overlapNote + residual Defeaters + Practice Claim + DecisionModel",
        headline: "Trial claim, guideline restriction, and 11-option stage III decision model",
        explanation: "wave9h-pacific-os-hr-claim cites the 5-year HR plus companion median and 5-year landmark lines (with overlapNotes flagging shared participants). Three residual undercutting defeaters record schedule, EGFR subgroup, and exploratory limits. Option siii-pacific combines it with NICE NG122 (PD-L1 ≥ 1%) inside the 11-option nsclc-stage3-decision model.",
        highlights: [
          { badge: "Effect claim", tone: "accent", title: "wave9h-pacific-os-hr-claim", detail: "1 randomized-comparison + 2 rate-description lines from the same 713-patient cohort (independentCohorts: 1)." },
          { badge: "Residual defeaters (3)", tone: "amber", title: "siii-egfr-limit · siii-pacific-schedule · wave9h-pacific-os-hr-limitation", detail: "All status: residual — accepted, stated limits on EGFR subgroup uncertainty, concurrent-only schedule, and exploratory 5-year cutoff." },
          { badge: "Practice claim", tone: "teal", title: "nsclc-ng122-durvalumab-after-chemoradiotherapy", detail: "Quotes NICE NG122 rec 1.6.18 requiring PD-L1 ≥ 1%; contrasts with siii-low (FDA all-comers via ESMO guideline)." },
          { badge: "Decision model", tone: "violet", title: "nsclc-stage3-decision (11 options)", detail: "55 option pairs: only 1 head-to-head (siii-standard vs siii-high radiation dose, RTOG 0617); 54 pairs incomparable." },
        ],
        codeTitle: "DecisionOption siii-pacific in nsclc-stage3-decision",
        code: `{
  "id": "siii-pacific",
  "label": "Durvalumab after concurrent platinum chemoradiotherapy within the NICE indication",
  "appliesTo": {
    "cancer": "nsclc", "clinicalStage": ["III"],
    "resectability": ["locally-advanced"],
    "nsclcCrt": ["after-concurrent-stable"],
    "driverAlteration": ["no-egfr-alk"],
    "pdl1TumourCells": ["1-to-49", "50-or-more"]
  },
  "conflictsWith": ["siii-gem"],
  "argumentsFor": [
    { "claim": "wave9h-pacific-os-hr-claim", "summary": "Survival improved versus placebo in the overall trial." },
    { "claim": "wave9h-pacific-pfs-hr-claim", "summary": "Progression or death occurred later." },
    { "claim": "nsclc-ng122-durvalumab-after-chemoradiotherapy", "summary": "NICE requires tumour staining at or above its threshold." }
  ],
  "argumentsAgainst": ["siii-pacific-symptomatic", "siii-egfr-os", "siii-low-os"]
}`,
        sources: [
          { label: "nsclc-stage3/decision.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L9-L50") },
          { label: "nsclc-stage3/defeaters.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/defeaters.ts", "L7-L34") },
          { label: "nsclc-stage3/claims.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/claims.ts", "L44-L95") },
        ],
      },
      kernel: {
        irType: "gradeClaim + eligibilityOf (3-valued) + compareOptions + SAFETY_GATES",
        headline: "High → Low (no double-counting), PD-L1 unknown stays undetermined, ILD triggers warning gate",
        explanation: "wave9h-pacific-os-hr-claim starts high, drops −1 for exploratory analysis and −1 for indirectness (siii-egfr-limit); the other two indirectness defeaters log 0 steps because no domain counts twice. For an unresectable, concurrent-CRT, EGFR/ALK-negative patient with unknown PD-L1, siii-pacific returns undetermined (waiting on PD-L1), never silently applies or ineligible.",
        claimId: "wave9h-pacific-os-hr-claim",
        startTier: "high",
        finalTier: "low",
        ledger: [
          { domain: "design", steps: 0, reason: "randomized evidence starts high" },
          { domain: "risk-of-bias", steps: 1, reason: "every primary line: exploratory analysis", status: "residual" },
          { domain: "indirectness", steps: 1, reason: "undercutting defeater siii-egfr-limit (post hoc EGFR subgroup)", status: "residual" },
          { domain: "indirectness", steps: 0, reason: "siii-pacific-schedule & wave9h-pacific-os-hr-limitation (domain already lowered)", status: "residual" },
        ],
        extraTitle: "Three-valued eligibility, pairs & safety gates",
        extraItems: [
          { label: "PD-L1 unknown scenario", value: "siii-pacific & siii-low → undetermined (dependsOn: [\"PD-L1 tumour proportion score\"]) · siii-gem & siii-review-pathway → applies", tone: "amber" },
          { label: "Metadata doubt raised", value: "crossover-imbalance (advisory, open): subsequent immunotherapy 9.7% vs 26.6% (16.9 pts)" },
          { label: "Head-to-head pairs", value: "1 of 55 pairs (siii-standard vs siii-high via siii-dose-os); 54 pairs left incomparable", tone: "accent" },
          { label: "Safety gate (separate)", value: "priorIld: [\"history-of-ild\"] fires ild-checkpoint (warning) on durvalumab without altering its evidence verdict", tone: "rose" },
        ],
        codeTitle: "Three-valued status + safety gate definition",
        code: `// status({ surgery: "no", treatment: "together", driver: "neither", pdl1: "unknown" })
{
  "siii-review-pathway": { "eligibility": "applies",      "dependsOn": [] },
  "siii-gem":            { "eligibility": "applies",      "dependsOn": [] },
  "siii-pacific":        { "eligibility": "undetermined", "dependsOn": ["PD-L1 tumour proportion score"] },
  "siii-low":            { "eligibility": "undetermined", "dependsOn": ["PD-L1 tumour proportion score"] }
}

// SAFETY_GATES entry (src/lib/reasoning/patient-safety.ts)
{
  "id": "ild-checkpoint", "kind": "contraindication",
  "dimension": "priorIld", "when": ["history-of-ild"],
  "severity": "warning", "drugs": ["durvalumab", "...CHECKPOINT_INHIBITORS"]
}`,
        sources: [
          { label: "decision.ts (eligibilityOf)", href: oncoBlob("src/lib/reasoning/decision.ts") },
          { label: "patient-safety.ts (ild-checkpoint)", href: oncoBlob("src/lib/reasoning/patient-safety.ts", "L610-L618") },
        ],
      },
      compiler: {
        irType: "compileDecisionModelToTool → EligibilityProgram (m/d/o) + Witness + ToolCard",
        headline: "11-card aid lowered into a 1,618-byte m/d/o program with 6 verbatim quotes per card",
        explanation: "Every card in nsclc-stage3-decision is compiled directly from its model option (no CardSpecs). The compiler verifies all 11 cards across 240 answer combinations, proves siii-pacific reachable via its witness, flags 3 incomparable pairs when alternatives co-occur, and emits a 16-character branch string (mdodmddoddmommdo) the browser evaluates without loading the graph.",
        aidId: "nsclc-stage3-decision",
        stats: [
          { label: "Questions", value: "4 (surgery, treatment, driver, pdl1)" },
          { label: "Cards / answer sets", value: "11 cards · 240 combinations" },
          { label: "Program size", value: "1,618 bytes JSON (0 graph imports)" },
          { label: "Incomparable pairs", value: "3 alternative pairs flagged to reader" },
        ],
        cardTitle: "Durvalumab after concurrent platinum chemoradiotherapy within the NICE indication",
        cardTier: "low",
        cardTierRule: "strongest-argument-for",
        cardQuote: "Updated OS was consistent with the primary analysis, with a 28% reduction in the risk of death with durvalumab versus placebo (stratified HR, 0.72; 95% CI, 0.59 to 0.89; Fig 2A).",
        cardQuoteSource: "PubMed 35108059, Results (PMC9015199) · For: low certainty",
        witness: "{ surgery: \"no\", treatment: \"together\", driver: \"neither\", pdl1: \"high\" }",
        programRel: "mdodmddoddmommdo",
        codeTitle: "Compiled EligibilityProgram option + witness + CardEvidenceMeta",
        code: `{
  "toolId": "nsclc-stage3-decision",
  "space": 240, "programBytes": 1618,
  "card": "siii-pacific",
  "witness": { "surgery": "no", "treatment": "together", "driver": "neither", "pdl1": "high" },
  "programOption": {
    "card": 2, "requiresPrior": [],
    "branches": [{ "rel": "mdodmddoddmommdo", "fixed": [] }]
  },
  "cardEvidenceMeta": {
    "tier": "low", "tierRule": "strongest-argument-for",
    "quotes": 6, "papers": ["35108059", "36841540", "38455595"]
  }
}`,
        sources: [
          { label: "compiled-decision-tools.ts", href: oncoBlob("src/lib/compiled-decision-tools.ts", "L2427-L2469") },
          { label: "decision-tool-core.ts", href: oncoBlob("src/lib/decision-tool-core.ts", "L80-L109") },
        ],
      },
    },
  },
];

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

// Real compiled PACIFIC card (siii-pacific) program row from nsclc-stage3-decision:
// rel = "mdodmddoddmommdo" across the 4 questions (3 + 5 + 4 + 4 = 16 answers).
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
