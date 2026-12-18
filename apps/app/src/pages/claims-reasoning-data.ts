// What /claims/reasoning renders. Every figure and record here is copied from
// claims-reasoning-snapshot.json, which the OnCo engine produced at the pinned
// commit (scripts/claims-reasoning-snapshot.onco.mjs). claims-reasoning-data.test.ts
// fails if the two disagree. The page imports this small module, not the snapshot.
export const commit = "33085788ae81cb294c227434490a7b5d82313398";
export const onco = `https://github.com/jasonLaster/OnCo/blob/${commit}`;
export const pubmed = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;

export const counts = {
  claims: 25899, effect: 4510, translation: 102, practice: 1753,
  typedAssumptions: 81, typedClaims: 57, untypedTranslations: 45, defeatersAimedAtAssumption: 8,
  supersededResults: 436, composedInputs: 4,
};
// Claim kinds, largest first.
export const kinds = [
  ["safety", 9754], ["rate", 7427], ["effect", 4510], ["prognosis", 2190], ["practice", 1753], ["absence", 163], ["translation", 102],
] as const;

// Commits 8121c677a and 3a992d9e7, measured on their local merge (18d501010). Not published.
export const pending = { untyped: 2, aimed: 24, typed: 23, aimedAdded: 16, rekinded: 20, doubts: 17, doubtClaims: 7, left: ["bone-sarcoma-map-choice", "gbpolyp-scope"] };

export type Tier = "high" | "moderate" | "low" | "very-low";
export type Entry = { domain: string; steps: number; reason: string };

export const transfer = {
  claim: "capecitabine-effect-carries-over-after-io",
  href: `${onco}/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L149-L192`,
  assumption: {
    id: "ratio-holds-after-io", kind: "effect-homogeneity", bridges: "neoadjuvantImmunotherapy",
    carries: "relative-effect", failsTo: "no-effect", untestedPer: "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab",
    statement: "Capecitabine's relative effect measured after chemotherapy alone holds after chemotherapy with pembrolizumab, and alongside or after adjuvant pembrolizumab. No randomized result tests this; the effect could be smaller, the same, or larger, and the slice holds nothing that decides which.",
  },
  defeater: {
    id: "capecitabine-after-io-extrapolation-untested",
    href: `${onco}/src/data/reasoning/tnbc-residual/defeaters.ts#L75-L81`,
    statement: "No randomized trial has tested adjuvant capecitabine after neoadjuvant pembrolizumab; retrospective cohorts where prior pembrolizumab was absent, unrecorded, or unspecified show mixed overall survival estimates across settings.",
  },
  impact: {
    claims: ["capecitabine-effect-carries-over-after-io", "capecitabine-ratio-carried-to-rcb2-event-free-survival"],
    inputs: ["capecitabine-rcb2-efs-36m-composed"], cards: ["tnbc-after-chemotherapy#capecitabine"],
    options: ["tnbc-residual-adjuvant-decision/opt-tnbc-adjuvant-capecitabine"],
  },
};

const premise = "rests on premises; the weakest, mhrpos-tdxd-low-os, is moderate";
const carried = "effect-homogeneity assumption sensitivity-unchanged-after-first-conjugate across her2LowStatus";
export const adc = {
  claim: "mhrpos-adc-translation",
  href: `${onco}/src/data/reasoning/metastatic-hrpos/claims-adc.ts#L60-L71`,
  statement: "The separate survival gains against chemotherapy do not establish the benefit of giving these two antibody-drug conjugates in either order.",
  assumption: "Using a trial estimate for the second conjugate assumes that exposure to the first leaves sensitivity unchanged despite both payloads inhibiting topoisomerase I.",
  defeater: {
    id: "mhrpos-shared-payload-class",
    href: `${onco}/src/data/reasoning/metastatic-hrpos/defeaters.ts#L34-L40`,
    statement: "Different payloads inhibit the same enzyme. Cross-resistance is plausible, but observational outcomes on a later line cannot identify its cause or establish that the second drug will fail.",
    quote: "Both carry topoisomerase-1-inhibiting payloads, and it is unknown whether these drugs retain activity when used sequentially.",
    source: pubmed("40440568"),
  },
  open: { tier: "very-low" as Tier, entries: [
    { domain: "premise", steps: 0, reason: premise },
    { domain: "indirectness", steps: 2, reason: `contested by ${carried}` },
  ] },
  resolved: { tier: "low" as Tier, entries: [
    { domain: "premise", steps: 0, reason: premise },
    { domain: "indirectness", steps: 1, reason: `carried by ${carried}` },
  ] },
};

export const certainty = {
  claim: "capecitabine-dfs-residual-tnbc-without-io",
  href: `${onco}/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L18-L37`,
  entries: [
    { domain: "design", steps: 0, reason: "randomized evidence starts high" },
    { domain: "risk-of-bias", steps: 1, reason: "every primary line: post-hoc analysis; subgroup not stated as prespecified" },
    { domain: "indirectness", steps: 1, reason: "every primary line departs from the claim (clinicalStage, pathologicResponse, phase)" },
    { domain: "inconsistency", steps: 1, reason: "2 disputing line(s) of the same or stronger design" },
  ] as Entry[],
};

// OlympiA, invasive disease-free survival in the neoadjuvant subgroup: each later cut supersedes the one before.
export const cuts = [
  { id: "olympia-idfs-hr-neoadjuvant-2021", pmid: "34081848", year: 2021, estimate: 0.56, lower: 0.41, upper: 0.75, followUp: 2.5 },
  { id: "olympia-idfs-hr-neoadjuvant-2022", pmid: "36228963", year: 2022, estimate: 0.622, lower: 0.473, upper: 0.813, followUp: 3.5 },
  { id: "olympia-idfs-hr-neoadjuvant-2026", pmid: "42636977", year: 2026, estimate: 0.648, lower: 0.508, upper: 0.823, followUp: 6.1 },
];
export const citedCut = { claim: "olaparib-idfs-gbrca-residual-without-io", result: "olympia-idfs-hr-neoadjuvant-2026" };

// The worked composition and its named cases, as composeEstimate returns them.
export const composition = {
  input: "capecitabine-rcb2-efs-36m-composed",
  href: `${onco}/src/data/reasoning/tnbc-residual/compositions.ts#L79-L118`,
  baseline: { id: "keynote-522-efs-36m-rcb2", pmid: "38369015", value: 75.7 },
  ratio: { id: "create-x-dfs-hr-tnbc", pmid: "28564564", value: 0.58, lower: 0.39, upper: 0.87 },
  central: 85.1,
  scenarios: [
    { assumption: "ratio-holds-after-io", failsTo: "no-effect", value: 75.7 },
    { assumption: "ratio-reads-as-efs", failsTo: "smaller-effect", range: [75.7, 85.1] },
    { assumption: "ratio-interval, upper end (0.87)", failsTo: "", value: 78.5 },
    { assumption: "ratio-interval, lower end (0.39)", failsTo: "", value: 89.7 },
    { assumption: "rcb2-rate-stands-for-patient", failsTo: "source-does-not-apply" },
    { assumption: "ratio-holds-in-rcb2", failsTo: "unknown-direction" },
    { assumption: "ratio-holds-from-randomization", failsTo: "unknown-direction" },
    { assumption: "create-x-ratio-constant-over-follow-up", failsTo: "unknown-direction" },
  ] as { assumption: string; failsTo: string; value?: number; range?: number[] }[],
};

export const compositions = [
  { id: "capecitabine-rcb2-efs-36m-composed", use: "transferability-worked-example", central: 85.1, standing: "contested" },
  { id: "her2-tdm1-effect-constant-by-rcb", use: "her2-residual-adjuvant-plan", central: 66.5, standing: "conditional" },
  { id: "her2-tdxd-effect-in-ypn0-operable", use: "her2-residual-adjuvant-plan", central: 94.3, standing: "contested" },
  { id: "hrpos-input-cdk46-after-olaparib-gbrca", use: "hr-positive-cdk46-model#choice-and-sequencing", central: 87.3, standing: "contested" },
];

export const refusals = [
  "non-proportional-hazards", "time-specific-ratio", "surrogate-to-survival", "interaction-unidentified",
  "mechanism-overlap", "assumption-source-mismatch", "assumption-scale-mismatch",
];

export const backtest = { ratios: 3470, rebuilt: 3324, refused: 146, triangles: 4, inside: 4, seMin: 1.19, seMax: 1.37, across: 0, pairs: 6 };

// Real output of `npx tsx scripts/reasoning/report.ts --impact <id>` at the pinned commit.
export const impact = {
  "create-x-dfs-hr-tnbc": {
    label: "CREATE-X · triple-negative disease-free survival",
    direct: ["capecitabine-dfs-residual-tnbc-without-io"],
    transitive: ["capecitabine-effect-carries-over-after-io", "capecitabine-ratio-carried-to-rcb2-event-free-survival"],
    defeaters: [], cards: ["tnbc-after-chemotherapy#capecitabine"],
    inputs: ["tnbc-card-capecitabine-dfs", "capecitabine-rcb2-efs-36m-composed"], trials: ["create-x"],
  },
  "olympia-idfs-hr-neoadjuvant-2026": {
    label: "OlympiA 2026 · neoadjuvant subgroup",
    direct: ["olaparib-idfs-gbrca-residual-without-io"],
    transitive: ["olaparib-effect-carries-over-after-io", "hrpos-cdk46-after-olaparib-gbrca", "hrpos-olaparib-plus-abemaciclib-idfs-7y-gbrca"],
    defeaters: [], cards: ["tnbc-after-chemotherapy#olaparib"],
    inputs: ["tnbc-card-olaparib-idfs-4y", "hrpos-input-cdk46-after-olaparib-gbrca"], trials: ["olympia"],
  },
  "mhrpos-tropics-os": {
    label: "TROPiCS-02 · overall survival",
    direct: ["mhrpos-sg-os"], transitive: ["mhrpos-adc-translation"],
    defeaters: [], cards: [], inputs: ["mhrpos-input-sg-os"], trials: ["tropics-02"],
  },
} as const;
export type ImpactId = keyof typeof impact;
