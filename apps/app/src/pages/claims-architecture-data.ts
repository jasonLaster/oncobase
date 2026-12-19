// Verified architecture data for /claims/docs/architecture.
// Every ID, quote, figure, file path, and count comes from OnCo at commit
// 36f4e04d47e05e76a63b8727974ad7c6ec5d7f08 (measured scale at 056486323).

import type { JsonValueRef } from "./JsonCode";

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

export const PSEUDOCODE_RUN_PROGRAM = `// Branch string for siii-pacific: "mdodmddoddmommdo" (16 answer buttons)
//   m = inside branch  |  d = disqualifies  |  o = leaves dimension open
function runProgram(branchRel, selectedButtonIndices):
  sawOpen = false
  for idx of selectedButtonIndices:
    code = branchRel[idx]
    if code == "d": return "ineligible"     // one contradiction rules it out
    if code == "o": sawOpen = true          // wait for missing test (e.g. PD-L1)
  return sawOpen ? "undetermined" : "applies"`;

export type LedgerRow = { domain: string; steps: number; reason: string; status?: string };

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
      facts: { label: string; value: string }[];
      codeTitle: string;
      code: string;
      sources: { label: string; href: string }[];
    };
    graph: {
      headline: string;
      highlights: { badge: string; tone: Tone; title: string; detail: string }[];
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
    stages: {
      ingestion: {
        headline: "Abstract span anchored to Masuda et al., NEJM 2017",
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
        headline: "Typed result row, situation binding, and parent protocol envelope",
        facts: [
          { label: "PaperResult", value: "create-x-os-hr-tnbc · HR 0.52 (95% CI 0.30–0.90) · groupBasis: assigned-treatment" },
          { label: "ResultBinding", value: "breast-cancer · triple-negative · post-neoadjuvant · neoadjuvantImmunotherapy: not-given" },
          { label: "Cohort nesting", value: "create-x-tnbc ⊂ create-x-itt (n = 910, trial: create-x)" },
          { label: "Protocol envelope", value: "ECOG ≤ 1 · age 20–74 · CNS excluded · CrCl > 50 mL/min (quoted from UMIN000000843 & NEJM)" },
        ],
        codeTitle: "PaperResult + ResultBinding + inherited EnrolmentEnvelope",
        code: `// PaperResult (create-x-os-hr-tnbc)
{
  "id": "create-x-os-hr-tnbc",
  "kind": "relative-effect",
  "measure": "hazard-ratio",
  "cohort": "create-x-tnbc",
  "timeOrigin": "not-stated",
  "groupBasis": "assigned-treatment",
  "subgroup": {
    "basis": "measured-characteristic",
    "formedAt": "before-randomization",
    "containedIn": "create-x-itt"
  },
  "estimate": 0.52,
  "confidenceInterval": {
    "levelPercent": 95,
    "lower": 0.3,
    "upper": 0.9
  }
}

// ResultBinding
{
  "result": "create-x-os-hr-tnbc",
  "endpoint": "overall-survival",
  "population": {
    "cancer": "breast-cancer",
    "receptorStatus": [
      "triple-negative"
    ],
    "phase": [
      "post-neoadjuvant"
    ],
    "pathologicResponse": [
      "rcb-i",
      "rcb-ii",
      "rcb-iii",
      "residual-class-not-stated"
    ],
    "neoadjuvantImmunotherapy": [
      "not-given"
    ]
  },
  "intervention": [
    "capecitabine"
  ],
  "comparatorKind": "observation"
}`,
        sources: [
          { label: "tnbc-residual/bindings.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/bindings.ts", "L80-L92") },
          { label: "paper-result.ts", href: oncoBlob("src/lib/paper-result.ts", "L19-L72") },
        ],
      },
      graph: {
        headline: "Direct claim feeds a translation claim with typed assumptions and an open defeater",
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
  "situation": {
    "...RESIDUAL_AFTER_IO": true,
    "neoadjuvantImmunotherapy": [
      "given"
    ]
  },
  "premises": [
    "capecitabine-os-residual-tnbc-without-io",
    "capecitabine-dfs-residual-tnbc-without-io",
    "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab"
  ],
  "assumptions": [
    {
      "id": "ratio-holds-after-io",
      "kind": "effect-homogeneity",
      "bridges": [
        "neoadjuvantImmunotherapy"
      ],
      "carries": "relative-effect",
      "failsTo": "no-effect",
      "untestedPer": "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab"
    }
  ]
}

// Defeater (aimed at the assumption itself)
{
  "id": "capecitabine-after-io-extrapolation-untested",
  "kind": "undercutting",
  "status": "open",
  "target": {
    "claim": "capecitabine-effect-carries-over-after-io",
    "assumption": "ratio-holds-after-io"
  },
  "basis": {
    "claim": "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab"
  }
}`,
        sources: [
          { label: "claims-capecitabine.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L39-L55") },
          { label: "claims-capecitabine.ts (translation)", href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L149-L189") },
          { label: "tnbc-residual/defeaters.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L85-L92") },
          { label: "tnbc-residual/decision.ts", href: oncoBlob("src/data/reasoning/tnbc-residual/decision.ts", "L38-L73") },
        ],
      },
      kernel: {
        headline: "Direct RCT claim drops High → Very low; translation stays Very low with contested assumption",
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
  "start": "low",
  "tier": "very-low",
  "independentCohorts": 4,
  "openDefeaters": [
    {
      "id": "capecitabine-after-io-extrapolation-untested",
      "kind": "undercutting"
    }
  ],
  "openDoubts": 3,
  "acceptedDoubts": 32,
  "assumptions": [
    {
      "id": "ratio-holds-after-io",
      "status": "contested",
      "failsTo": "no-effect"
    },
    {
      "id": "dfs-benefit-points-to-survival",
      "status": "unchallenged",
      "failsTo": "source-does-not-apply"
    }
  ]
}`,
        sources: [
          { label: "reasoner.ts", href: oncoBlob("src/lib/reasoning/reasoner.ts") },
          { label: "transferability.ts", href: oncoBlob("src/lib/reasoning/transferability.ts") },
          { label: "projection.ts", href: oncoBlob("src/lib/reasoning/projection.ts", "L125-L151") },
        ],
      },
      compiler: {
        headline: "Compiled aid replaces hand-written tool with 24/24 parity and verbatim CREATE-X quotes",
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
  "witness": {
    "response": "rcb1",
    "brca": "none",
    "pembro": "yes"
  },
  "programOption": {
    "card": 4,
    "companion": true,
    "branches": [
      {
        "rel": "dmmmdmdmmmmm",
        "fixed": []
      }
    ]
  },
  "cardEvidenceMeta": {
    "tier": "very-low",
    "tierRule": "weakest-claim",
    "claims": 7,
    "papers": 12,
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
    stages: {
      ingestion: {
        headline: "Full-text Results span verified against PMC9015199 (Spigel et al., JCO 2022)",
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
    "section": "full-text",
    "location": "Results",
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
        headline: "Superseding 5-year cut with randomization clock and Cox stratification metadata",
        facts: [
          { label: "PaperResult", value: "wave9h-pacific-os-hr · HR 0.72 (95% CI 0.59–0.89) · timeOrigin: randomization · analysis: exploratory" },
          { label: "Supersedes chain", value: "supersedes: \"siii-pacific-update\" (earlier HR 0.69, 95% CI 0.55–0.86)" },
          { label: "ResultBinding", value: "nsclc · clinicalStage: III · drug: durvalumab(consolidation-after-concurrent-chemoradiotherapy) vs placebo" },
          { label: "Cohort", value: "wave9h-pacific-itt (n = 713 randomized without progression after concurrent CRT, trial: pacific)" },
        ],
        codeTitle: "PaperResult + ResultBinding + Cohort (PACIFIC 5-year)",
        code: `// PaperResult (wave9h-pacific-os-hr)
{
  "id": "wave9h-pacific-os-hr",
  "kind": "relative-effect",
  "measure": "hazard-ratio",
  "cohort": "wave9h-pacific-itt",
  "timeOrigin": "randomization",
  "supersedes": "siii-pacific-update",
  "analysis": "exploratory",
  "analysisSet": "intention-to-treat",
  "model": {
    "type": "cox",
    "stratifiedBy": [
      "age",
      "sex",
      "smoking history"
    ]
  },
  "estimate": 0.72,
  "confidenceInterval": {
    "levelPercent": 95,
    "lower": 0.59,
    "upper": 0.89
  }
}

// ResultBinding
{
  "result": "wave9h-pacific-os-hr",
  "endpoint": "overall-survival",
  "population": {
    "cancer": "nsclc",
    "clinicalStage": [
      "III"
    ],
    "lungStage": [
      "IIIB"
    ]
  },
  "intervention": [
    {
      "kind": "drug",
      "id": "durvalumab",
      "qualifier": "consolidation-after-concurrent-chemoradiotherapy"
    }
  ],
  "comparatorKind": "placebo"
}`,
        sources: [
          { label: "paper-results.ts (merge)", href: oncoBlob("src/data/paper-results.ts", "L305-L315") },
          { label: "nsclc-stage3/inputs.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/inputs.ts", "L23-L45") },
        ],
      },
      graph: {
        headline: "Trial claim, guideline restriction, and 11-option stage III decision model",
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
    "cancer": "nsclc",
    "clinicalStage": [
      "III"
    ],
    "resectability": [
      "locally-advanced"
    ],
    "nsclcCrt": [
      "after-concurrent-stable"
    ],
    "driverAlteration": [
      "no-egfr-alk"
    ],
    "pdl1TumourCells": [
      "1-to-49",
      "50-or-more"
    ]
  },
  "conflictsWith": [
    "siii-gem"
  ],
  "argumentsFor": [
    {
      "claim": "wave9h-pacific-os-hr-claim",
      "summary": "Survival improved versus placebo in the overall trial."
    },
    {
      "claim": "wave9h-pacific-pfs-hr-claim",
      "summary": "Progression or death occurred later."
    },
    {
      "claim": "nsclc-ng122-durvalumab-after-chemoradiotherapy",
      "summary": "NICE requires tumour staining at or above its threshold."
    }
  ],
  "argumentsAgainst": [
    "siii-pacific-symptomatic",
    "siii-egfr-os",
    "siii-low-os"
  ]
}`,
        sources: [
          { label: "nsclc-stage3/decision.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L9-L50") },
          { label: "nsclc-stage3/defeaters.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/defeaters.ts", "L7-L34") },
          { label: "nsclc-stage3/claims.ts", href: oncoBlob("src/data/reasoning/nsclc-stage3/claims.ts", "L44-L95") },
        ],
      },
      kernel: {
        headline: "High → Low (no double-counting), PD-L1 unknown stays undetermined, ILD triggers warning gate",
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
  "siii-review-pathway": {
    "eligibility": "applies",
    "dependsOn": []
  },
  "siii-gem": {
    "eligibility": "applies",
    "dependsOn": []
  },
  "siii-pacific": {
    "eligibility": "undetermined",
    "dependsOn": [
      "PD-L1 tumour proportion score"
    ]
  },
  "siii-low": {
    "eligibility": "undetermined",
    "dependsOn": [
      "PD-L1 tumour proportion score"
    ]
  }
}

// SAFETY_GATES entry (src/lib/reasoning/patient-safety.ts)
{
  "id": "ild-checkpoint",
  "kind": "contraindication",
  "dimension": "priorIld",
  "when": [
    "history-of-ild"
  ],
  "severity": "warning",
  "drugs": [
    "durvalumab",
    "...CHECKPOINT_INHIBITORS"
  ]
}`,
        sources: [
          { label: "decision.ts (eligibilityOf)", href: oncoBlob("src/lib/reasoning/decision.ts") },
          { label: "patient-safety.ts (ild-checkpoint)", href: oncoBlob("src/lib/reasoning/patient-safety.ts", "L610-L618") },
        ],
      },
      compiler: {
        headline: "11-card aid lowered into a 1,618-byte m/d/o program with 6 verbatim quotes per card",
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
  "space": 240,
  "programBytes": 1618,
  "card": "siii-pacific",
  "witness": {
    "surgery": "no",
    "treatment": "together",
    "driver": "neither",
    "pdl1": "high"
  },
  "programOption": {
    "card": 2,
    "requiresPrior": [],
    "branches": [
      {
        "rel": "mdodmddoddmommdo",
        "fixed": []
      }
    ]
  },
  "cardEvidenceMeta": {
    "tier": "low",
    "tierRule": "strongest-argument-for",
    "quotes": 6,
    "papers": [
      "35108059",
      "36841540",
      "38455595"
    ]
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

/** Linked JSON values + hover/focus tooltips across all 5 IR stages for both worked examples. */
export const ARCHITECTURE_JSON_REFS: Readonly<Record<string, JsonValueRef>> = {
  // Stage 1: Paper entities & ingestion spans
  "paper-create-x-adjuvant-capecitabine-nejm-2017": {
    href: oncoBlob("src/data/spikes/tnbc-evidence-papers-treatment.ts", "L100-L115"),
    kind: "Catalogue Entity · paper",
    title: "CREATE-X (Masuda et al., NEJM 2017)",
    detail: "Phase III trial of adjuvant capecitabine vs observation in 910 HER2-negative patients with residual disease after neoadjuvant chemotherapy.",
    dest: "View paper entity in OnCo 36f4e04d4 ↗",
  },
  "28564564": {
    href: oncoBlob("src/data/paper-results-tnbc-residual-2026-12.json", "L1-L15"),
    kind: "PubMed ID",
    title: "PMID 28564564 (CREATE-X)",
    detail: "Result rows in OnCo are keyed by PubMed ID and merged by paper-results.ts before the argument graph binds them.",
    dest: "Open PMID 28564564 results JSON ↗",
  },
  "10.1056/NEJMoa1612645": {
    href: oncoBlob("src/data/spikes/tnbc-evidence-papers-treatment.ts", "L104"),
    kind: "DOI",
    title: "N Engl J Med 2017; 376:2147-2159",
    detail: "Resolved via Crossref/Europe PMC before recording; cited by compiled decision aid cards under citeAs.",
    dest: "View paper citation in OnCo ↗",
  },
  abstract: {
    href: "/claims/docs/ingestion",
    kind: "Source section",
    title: "Abstract-only extraction",
    detail: "3,975 of 70,579 results are read from abstracts; the span verifier refetches the abstract and requires an exact contiguous match.",
    dest: "Read Ingestion docs →",
  },
  "paper-spigel-pacific-five-year-survival-jco-2022": {
    href: oncoBlob("src/data/spikes/lung-evidence-papers-immunotherapy.ts", "L70-L81"),
    kind: "Catalogue Entity · paper",
    title: "PACIFIC 5-year update (Spigel et al., JCO 2022)",
    detail: "Five-year exploratory survival update of PACIFIC (713 randomized stage III NSCLC patients after concurrent chemoradiotherapy).",
    dest: "View paper entity in OnCo 36f4e04d4 ↗",
  },
  "35108059": {
    href: oncoBlob("src/data/paper-results-lung.json", "L1-L50"),
    kind: "PubMed ID",
    title: "PMID 35108059 (PACIFIC 5-year)",
    detail: "Full-text extraction from PMC9015199, merged with id wave9h-pacific-os-hr and supersedes metadata in paper-results.ts.",
    dest: "Open PMID 35108059 results JSON ↗",
  },
  "full-text": {
    href: "/claims/docs/ingestion",
    kind: "Source section",
    title: "Full-text verified extraction",
    detail: "66,604 of 70,579 result rows come from full-text articles, tables, or open-access supplement text layers (never OCR).",
    dest: "Read Ingestion docs →",
  },
  "https://pmc.ncbi.nlm.nih.gov/articles/PMC9015199/": {
    href: oncoBlob("src/data/paper-results-lung.json", "L37-L42"),
    kind: "Full-text PMC source",
    title: "PMC9015199 (Results section)",
    detail: "verify-fulltext-spans.ts independently refetches PMC9015199 to verify both the estimate quote and follow-up context span.",
    dest: "Inspect source span record in OnCo ↗",
  },

  // Stage 2: Evidence IR (PaperResult, ResultBinding, Cohort)
  "create-x-os-hr-tnbc": {
    href: oncoBlob("src/data/paper-results-tnbc-residual-2026-12.json", "L181-L209"),
    kind: "PaperResult",
    title: "CREATE-X TNBC overall survival HR",
    detail: "Hazard ratio 0.52 (95% CI 0.30–0.90) for capecitabine vs observation in the triple-negative subgroup.",
    dest: "Open PaperResult JSON ↗",
  },
  "create-x-tnbc": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/cohorts.ts"),
    kind: "Cohort",
    title: "CREATE-X triple-negative subgroup",
    detail: "Nested inside create-x-itt via containedIn; inherits the parent cohort's protocol enrolment envelope.",
    dest: "Open cohorts.ts in OnCo ↗",
  },
  "create-x-itt": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/cohorts.ts"),
    kind: "Parent Cohort · n = 910",
    title: "CREATE-X intention-to-treat cohort",
    detail: "Carries quoted protocol EnrolmentEnvelope: ECOG ≤ 1, age 20–74, CNS excluded, CrCl > 50 mL/min.",
    dest: "Inspect cohort & envelope in OnCo ↗",
  },
  "not-stated": {
    href: "/claims/docs/argument-graph",
    kind: "Time origin",
    title: "Clock start not stated in source",
    detail: "Recorded explicitly rather than assumed, so the kernel can flag clock shifts between randomization and surgery.",
    dest: "Read Argument graph docs →",
  },
  "assigned-treatment": {
    href: oncoBlob("src/lib/paper-result.ts", "L58-L72"),
    kind: "Group basis",
    title: "Randomized treatment allocation",
    detail: "Establishes a randomized comparison basis in PaperResultSchema (eligible to start High in GRADE grading).",
    dest: "View GROUP_BASES schema ↗",
  },
  "overall-survival": {
    href: oncoBlob("src/lib/reasoning/argument-schema.ts", "L10-L60"),
    kind: "Typed Endpoint",
    title: "overall-survival (death family)",
    detail: "One of 70 typed endpoints in ENDPOINTS; lines only answer doubts on other lines within the same endpoint family.",
    dest: "View ENDPOINTS in argument-schema.ts ↗",
  },
  capecitabine: {
    href: oncoBlob("src/data/reasoning/tnbc-residual/bindings.ts", "L80-L92"),
    kind: "Intervention · drug",
    title: "Capecitabine (adjuvant)",
    detail: "Corpus drug id referenced by ResultBinding, Claim, DecisionOption, and compiled card capecitabine.",
    dest: "View CREATE-X binding ↗",
  },
  "wave9h-pacific-os-hr": {
    href: oncoBlob("src/data/paper-results.ts", "L305-L315"),
    kind: "PaperResult",
    title: "PACIFIC 5-year OS hazard ratio",
    detail: "Stratified Cox HR 0.72 (95% CI 0.59–0.89), exploratory 5-year update superseding the earlier cut siii-pacific-update.",
    dest: "View result merge in paper-results.ts ↗",
  },
  "wave9h-pacific-itt": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/cohorts.ts"),
    kind: "Cohort · n = 713",
    title: "PACIFIC ITT cohort",
    detail: "713 participants randomized 2:1 to durvalumab or placebo without progression after concurrent chemoradiotherapy.",
    dest: "Open nsclc-stage3/cohorts.ts ↗",
  },
  "siii-pacific-update": {
    href: "/claims/docs/argument-graph",
    kind: "Supersedes link",
    title: "Earlier PACIFIC OS cut (HR 0.69)",
    detail: "450 result rows declare supersedes; graph gates fail any claim resting solely on a superseded data cut.",
    dest: "Read Argument graph docs →",
  },
  randomization: {
    href: oncoBlob("src/lib/paper-result.ts"),
    kind: "Time origin",
    title: "Clock starts at randomization",
    detail: "Randomization occurred after concurrent CRT completed without progression — tracked separately from treatment-start clocks.",
    dest: "View paper-result.ts schema ↗",
  },
  durvalumab: {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/bindings.ts"),
    kind: "Intervention · drug",
    title: "Durvalumab consolidation",
    detail: "Qualified in ResultBinding as consolidation-after-concurrent-chemoradiotherapy and screened by safety gate ild-checkpoint.",
    dest: "View nsclc-stage3/bindings.ts ↗",
  },
  exploratory: {
    href: "/claims/docs/kernel",
    kind: "Analysis role",
    title: "Exploratory follow-up analysis",
    detail: "Causes the kernel's doubts() pass to raise a risk-of-bias concern (−1 step in GRADE grading).",
    dest: "Read Reasoning kernel docs →",
  },

  // Stage 3: Argument Graph IR (Claims, Assumptions, Defeaters, Models)
  "capecitabine-effect-carries-over-after-io": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L149-L189"),
    kind: "Translation Claim",
    title: "Extrapolation after neoadjuvant pembrolizumab",
    detail: "Bridges CREATE-X/SYSUCC-001 (no IO) into post-KEYNOTE-522 residual TNBC via two typed transferability assumptions.",
    dest: "Open translation claim in OnCo ↗",
  },
  "capecitabine-os-residual-tnbc-without-io": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L39-L55"),
    kind: "Effect Claim (premise)",
    title: "Capecitabine OS without prior immunotherapy",
    detail: "Combines CREATE-X & SYSUCC-001 (supporting) with GEICAM/CIBOMA (disputing); grades High → Very low.",
    dest: "Open direct OS claim in OnCo ↗",
  },
  "capecitabine-dfs-residual-tnbc-without-io": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L19-L37"),
    kind: "Effect Claim (premise)",
    title: "Capecitabine DFS without prior immunotherapy",
    detail: "CREATE-X DFS HR 0.58 (95% CI 0.39–0.87) vs GEICAM/CIBOMA neoadjuvant HR 1.006; bridged to OS by endpoint-equivalence.",
    dest: "Open direct DFS claim in OnCo ↗",
  },
  "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/claims-absence.ts"),
    kind: "Absence Claim",
    title: "Dated PubMed & ClinicalTrials.gov search",
    detail: "Records that no RCT has tested capecitabine after neoadjuvant pembrolizumab; tracks ongoing NCT07869628 & NCT05973864.",
    dest: "Open claims-absence.ts ↗",
  },
  "ratio-holds-after-io": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L159-L168"),
    kind: "Typed TransferAssumption",
    title: "effect-homogeneity across neoadjuvant IO",
    detail: "Bridges neoadjuvantImmunotherapy; carries relative-effect; if false, failsTo no-effect. Marked contested by open defeater.",
    dest: "Inspect assumption in OnCo ↗",
  },
  "effect-homogeneity": {
    href: oncoBlob("src/lib/reasoning/transferability.ts"),
    kind: "Transfer kind",
    title: "Relative effect carries to target population",
    detail: "One of 10 typed transfer kinds audited by assumptionAudit() — prevents carrying absolute rates across relative assumptions.",
    dest: "Open transferability.ts ↗",
  },
  "capecitabine-after-io-extrapolation-untested": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L85-L92"),
    kind: "Open Defeater · undercutting",
    title: "Targets assumption ratio-holds-after-io",
    detail: "Aims at the assumption itself rather than the retrospective lines, surfacing as an open defeater on the compiled card.",
    dest: "Open defeater in defeaters.ts ↗",
  },
  undercutting: {
    href: "/claims/docs/argument-graph",
    kind: "Defeater kind",
    title: "Undercutting defeater",
    detail: "Challenges the link from evidence/assumption to conclusion without claiming the opposite effect (25,320 of 26,220 defeaters).",
    dest: "Read Argument graph docs →",
  },
  "siii-pacific": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L27-L36"),
    kind: "DecisionOption",
    title: "Durvalumab (NICE PD-L1 ≥ 1% indication)",
    detail: "Applies when locally-advanced, after-concurrent-stable, no-egfr-alk, and pdl1TumourCells 1-to-49 or 50-or-more.",
    dest: "Open option in decision.ts ↗",
  },
  "siii-gem": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L79-L84"),
    kind: "DecisionOption (conflict)",
    title: "Sugemalimab (GEMSTONE-301)",
    detail: "Listed in conflictsWith on siii-pacific — alternative consolidation checkpoint inhibitor never compared head-to-head.",
    dest: "Open siii-gem in decision.ts ↗",
  },
  "wave9h-pacific-os-hr-claim": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L30"),
    kind: "Effect Claim",
    title: "PACIFIC 5-year OS: 42.9% vs 33.4%",
    detail: "Grades High → Low (−1 exploratory analysis, −1 indirectness via siii-egfr-limit; 0 extra steps for duplicate indirectness).",
    dest: "View claim citation in decision.ts ↗",
  },
  "wave9h-pacific-pfs-hr-claim": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L31"),
    kind: "Effect Claim",
    title: "PACIFIC 5-year PFS: 33.1% vs 19.0%",
    detail: "Stratified HR 0.55 (95% CI 0.45–0.68); carries residual defeater siii-ema noting the ≥ 1% European restriction.",
    dest: "View claim citation in decision.ts ↗",
  },
  "nsclc-ng122-durvalumab-after-chemoradiotherapy": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L32"),
    kind: "Practice Claim",
    title: "NICE NG122 recommendation 1.6.18",
    detail: "Quoted guideline text requiring PD-L1 ≥ 1% on tumour cells; graded untested because it rests on a guideline quote.",
    dest: "View practice claim in decision.ts ↗",
  },
  "siii-pacific-symptomatic": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/claims.ts", "L47-L48"),
    kind: "Safety Claim",
    title: "Pneumonitis rates in PACIFIC",
    detail: "Symptomatic pneumonitis 19.8% vs 14.1%; grade ≥ 3 events 4.6% vs 4.7%.",
    dest: "Open claim in nsclc-stage3/claims.ts ↗",
  },
  "siii-egfr-os": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/claims.ts", "L53-L54"),
    kind: "Effect Claim (against)",
    title: "PACIFIC EGFR-mutant subgroup OS",
    detail: "Post hoc subgroup HR 1.02 (95% CI 0.39–2.63); warns against extrapolating overall benefit without molecular testing.",
    dest: "Open claim in nsclc-stage3/claims.ts ↗",
  },
  "siii-low-os": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/claims.ts", "L49-L50"),
    kind: "Effect Claim (against)",
    title: "PACIFIC PD-L1 < 1% subgroup OS",
    detail: "Post hoc subgroup HR 1.15 (95% CI 0.75–1.75); drives the NICE/EMA ≥ 1% restriction.",
    dest: "Open claim in nsclc-stage3/claims.ts ↗",
  },

  // Stage 4: Reasoning Kernel IR
  "very-low": {
    href: "/claims/docs/kernel",
    kind: "GRADE Certainty Tier",
    title: "Very low certainty",
    detail: "10,775 of 26,879 claims grade very-low; every step down is recorded with its domain and cause in the ledger.",
    dest: "Read Reasoning kernel docs →",
  },
  low: {
    href: "/claims/docs/kernel",
    kind: "GRADE Certainty Tier",
    title: "Low certainty",
    detail: "9,058 of 26,879 claims grade low (including single-arm bodies capped at low and RCTs downgraded two domains).",
    dest: "Read Reasoning kernel docs →",
  },
  contested: {
    href: oncoBlob("src/lib/reasoning/transferability.ts"),
    kind: "Assumption status",
    title: "Contested by open defeater",
    detail: "An open defeater targets this typed assumption; whatIfFails() propagates its fallback across downstream options.",
    dest: "Open transferability.ts ↗",
  },
  "dfs-benefit-points-to-survival": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/claims-capecitabine.ts", "L169-L177"),
    kind: "Typed TransferAssumption",
    title: "endpoint-equivalence (DFS → OS direction)",
    detail: "Bridges endpoint; carries direction-only (not magnitude); status unchallenged.",
    dest: "Inspect assumption in OnCo ↗",
  },
  "siii-review-pathway": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L15-L20"),
    kind: "DecisionOption",
    title: "Review suitability for durvalumab",
    detail: "Scoped to stage III broadly so it applies immediately even before PD-L1 staining returns.",
    dest: "Open option in decision.ts ↗",
  },
  "siii-low": {
    href: oncoBlob("src/data/reasoning/nsclc-stage3/decision.ts", "L37-L43"),
    kind: "DecisionOption",
    title: "Durvalumab below 1% PD-L1 (US/FDA path)",
    detail: "Wait-listed as undetermined until PD-L1 is known; contrasts FDA all-comers approval against NICE/EMA ≥ 1%.",
    dest: "Open siii-low in decision.ts ↗",
  },
  applies: {
    href: oncoBlob("src/lib/reasoning/decision.ts"),
    kind: "3-Valued Eligibility",
    title: "applies (all branch criteria met)",
    detail: "Every dimension the option requires is satisfied by the stated patient situation.",
    dest: "Open decision.ts ↗",
  },
  undetermined: {
    href: oncoBlob("src/lib/reasoning/decision.ts"),
    kind: "3-Valued Eligibility",
    title: "undetermined (unknown is never no)",
    detail: "No stated fact rules out the option, but at least one deciding dimension is unknown — returns minimalMissingDimensions.",
    dest: "Open decision.ts ↗",
  },
  "ild-checkpoint": {
    href: oncoBlob("src/lib/reasoning/patient-safety.ts", "L610-L613"),
    kind: "Safety Gate · warning",
    title: "Checkpoint inhibitor pneumonitis gate",
    detail: "One of 95 SAFETY_GATES; warns on priorIld: history-of-ild for durvalumab without altering its evidence verdict.",
    dest: "Inspect ild-checkpoint in patient-safety.ts ↗",
  },
  priorIld: {
    href: oncoBlob("src/lib/reasoning/patient-safety.ts", "L908"),
    kind: "Situation dimension",
    title: "Interstitial lung disease or pneumonitis",
    detail: "Read by safety gates even when no decision option mentions it, so stated safety facts are never silently dropped.",
    dest: "Inspect priorIld in patient-safety.ts ↗",
  },

  // Stage 5: Compiled Decision Aid IR
  "tnbc-after-chemotherapy": {
    href: oncoBlob("src/data/compiled-tools/tnbc-after-chemotherapy.ts"),
    kind: "Compiled Decision Aid",
    title: "TNBC after chemotherapy (CardSpec aid)",
    detail: "One of 9 compiled aids replacing a hand-written reference with proved 24/24 parity (11 cards, 2,323-byte program).",
    dest: "Open compile config in OnCo ↗",
  },
  dmmmdmdmmmmm: {
    href: oncoBlob("src/lib/decision-tool-core.ts", "L80-L109"),
    kind: "EligibilityProgram row",
    title: "12-char m/d/o branch string",
    detail: "Encodes response (dmmm), brca (dmd), pembro (mm), plus 3 derived io slots (mmm) for browser-side evaluation.",
    dest: "Read EligibilityProgram spec ↗",
  },
  "weakest-claim": {
    href: oncoBlob("src/lib/reasoning/decision-compiler.ts", "L210-L224"),
    kind: "Card tier rule",
    title: "CardSpec tier = weakest cited claim",
    detail: "buildCardEvidenceMeta assigns a CardSpec card the weakest tier among its linked claims from projection.ts.",
    dest: "View buildCardEvidenceMeta ↗",
  },
  "foxc1-points-both-ways": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L18-L25"),
    kind: "Open Defeater · rebutting",
    title: "GEICAM/CIBOMA vs SYSUCC-001 FOXC1 split",
    detail: "Two trials read FOXC1 basal-like status in opposite directions; surfaced directly in CardEvidenceMeta.",
    dest: "Open defeater in defeaters.ts ↗",
  },
  "create-x-subgroup-rates-have-no-time-point": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L34-L41"),
    kind: "Open Defeater · undermining",
    title: "CREATE-X abstract omits landmark time",
    detail: "Flags that 78.8% vs 70.3% OS is printed without a time point in the abstract, preventing silent assumptions.",
    dest: "Open defeater in defeaters.ts ↗",
  },
  "lee-lvi-rcb3-observational-confounding": {
    href: oncoBlob("src/data/reasoning/tnbc-residual/defeaters.ts", "L68-L75"),
    kind: "Open Defeater · undercutting",
    title: "Non-randomized Lee et al. risk cohort",
    detail: "Unadjusted observational assignment with risk groups derived on the same dataset (P = 0.066).",
    dest: "Open defeater in defeaters.ts ↗",
  },
  "nsclc-stage3-decision": {
    href: oncoBlob("src/lib/compiled-decision-tools.ts", "L2427-L2469"),
    kind: "Compiled Decision Aid",
    title: "Stage III NSCLC model-compiled aid",
    detail: "4 questions, 11 cards, 240 answer sets, 1,618-byte EligibilityProgram JSON, 3 incomparable alternative pairs flagged.",
    dest: "Open compile config in OnCo ↗",
  },
  mdodmddoddmommdo: {
    href: "/claims/docs/compiler#decision-compiler",
    kind: "EligibilityProgram row",
    title: "16-char m/d/o branch string (siii-pacific)",
    detail: "surgery (mdo) + treatment (dmddo) + driver (ddmo) + pdl1 (mmdo) — try it live in the compiler evaluator.",
    dest: "Open live m/d/o evaluator on Compiler →",
  },
  "strongest-argument-for": {
    href: oncoBlob("src/lib/reasoning/decision-compiler.ts", "L210-L224"),
    kind: "Card tier rule",
    title: "Model-card tier = strongest argument for",
    detail: "For a model-compiled card, CardEvidenceMeta reports the highest tier among its supporting argumentsFor claims.",
    dest: "View buildCardEvidenceMeta ↗",
  },
};
