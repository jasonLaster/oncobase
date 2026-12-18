// What /claims/reasoning renders. Every figure and record here is copied from
// claims-reasoning-snapshot.json, which the OnCo engine produced at the pinned
// commit (scripts/claims-reasoning-snapshot.onco.mjs). claims-reasoning-data.test.ts
// fails if the two disagree. The page imports this small module, not the snapshot.
export const commit = "49af03d02432be8b8d74f305b08f19ea49f93534";
export const onco = `https://github.com/jasonLaster/OnCo/blob/${commit}`;
const data = `${onco}/src/data/reasoning`;
export const pubmed = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;

// The live Explorer. Edition 23 was synced from 6d316a602, an ancestor of the pinned commit.
export const explorer = "https://onco.jlast.io/claims";
export const claimUrl = (id: string) => `${explorer}?claimId=${encodeURIComponent(id)}`;
export const typedUrl = `${explorer}?transfer=typed`;
export const contestedUrl = `${explorer}?transfer=contested`;

// Counted the way claims-hub-snapshot.json counts them, so the two pages agree.
export const counts = { claims: 26481, typedAssumptions: 105, typedClaims: 80, defeatersAimedAtAssumption: 24, composedInputs: 4 };

// Typed assumptions by kind, largest first, each with OnCo's own definition (TRANSFER_KINDS in argument-schema.ts).
export const assumptionKinds = [
  ["effect-homogeneity", 50, "the relative effect is the same in the claim's people as in the source's"],
  ["baseline-exchangeability", 18, "the source's absolute risk stands for the claim's people"],
  ["endpoint-equivalence", 10, "one endpoint stands for another"],
  ["exposure-equivalence", 9, "one dose, schedule, drug or assay stands for another"],
  ["mechanism", 6, "a shared mechanism, not a measured effect, carries it"],
  ["hazard-shape", 5, "the source's survival curve has the shape the claim needs (proportional hazards, a plateau)"],
  ["clock-shift", 4, "moving the time origin does not change what is carried"],
  ["modifier-independence", 3, "two modifiers act independently, so their ratios multiply"],
] as const;
export const kindsHref = `${onco}/src/lib/reasoning/argument-schema.ts#L246-L256`;

export type Tier = "high" | "moderate" | "low" | "very-low";

// The worked translation: CREATE-X carried to people who had pembrolizumab before surgery.
export const transfer = {
  claim: "capecitabine-effect-carries-over-after-io",
  href: `${data}/tnbc-residual/claims-capecitabine.ts#L148-L189`,
  source: {
    claim: "capecitabine-dfs-residual-tnbc-without-io", trial: "CREATE-X", pmid: "28564564",
    estimate: 0.58, lower: 0.39, upper: 0.87,
    quote: "Among patients with triple-negative disease, the rate of disease-free survival was 69.8% in the capecitabine group versus 56.1% in the control group (hazard ratio for recurrence, second cancer, or death, 0.58; 95% CI, 0.39 to 0.87), and the overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90).",
  },
  assumptions: [
    {
      id: "ratio-holds-after-io", kind: "effect-homogeneity", bridges: "neoadjuvantImmunotherapy",
      carries: "relative-effect", failsTo: "no-effect", status: "contested",
      statement: "Capecitabine's relative effect measured after chemotherapy alone holds after chemotherapy with pembrolizumab, and alongside or after adjuvant pembrolizumab. No randomized result tests this; the effect could be smaller, the same, or larger, and the slice holds nothing that decides which.",
    },
    {
      id: "dfs-benefit-points-to-survival", kind: "endpoint-equivalence", bridges: "endpoint",
      carries: "direction-only", failsTo: "source-does-not-apply", status: "unchallenged",
      statement: "The disease-free survival premise is read for the direction of capecitabine's effect on survival only: a lower hazard of recurrence, second cancer or death is taken to point the same way as the overall survival ratio, not to give its size.",
    },
  ],
  untestedPer: "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab",
  defeater: {
    id: "capecitabine-after-io-extrapolation-untested",
    href: `${data}/tnbc-residual/defeaters.ts#L84-L91`,
    statement: "No randomized trial has tested adjuvant capecitabine after neoadjuvant pembrolizumab; retrospective cohorts where prior pembrolizumab was absent, unrecorded, or unspecified show mixed overall survival estimates across settings.",
  },
  // impactOfAssumption on ratio-holds-after-io.
  impact: {
    claims: ["capecitabine-effect-carries-over-after-io", "capecitabine-ratio-carried-to-rcb2-event-free-survival"],
    inputs: ["capecitabine-rcb2-efs-36m-composed"], cards: ["tnbc-after-chemotherapy#capecitabine"],
    options: ["tnbc-residual-adjuvant-decision/opt-tnbc-adjuvant-capecitabine"],
  },
};

// The planning figure built on that translation, and its value when each assumption fails.
export const composition = {
  input: "capecitabine-rcb2-efs-36m-composed",
  claim: "capecitabine-ratio-carried-to-rcb2-event-free-survival",
  href: `${data}/tnbc-residual/compositions.ts#L79-L118`,
  baseline: { id: "keynote-522-efs-36m-rcb2", pmid: "38369015", value: 75.7, n: 145 },
  ratio: { id: "create-x-dfs-hr-tnbc", pmid: "28564564", value: 0.58 },
  central: 85.1,
  cases: [
    { assumption: "ratio-holds-after-io", failsTo: "no-effect", value: "75.7%" },
    { assumption: "ratio-reads-as-efs", failsTo: "smaller-effect", value: "75.7–85.1%" },
    { assumption: "rcb2-rate-stands-for-patient", failsTo: "source-does-not-apply", value: "No figure" },
    { assumption: "ratio-holds-in-rcb2", failsTo: "unknown-direction", value: "No figure" },
    { assumption: "ratio-holds-from-randomization", failsTo: "unknown-direction", value: "No figure" },
    { assumption: "create-x-ratio-constant-over-follow-up", failsTo: "unknown-direction", value: "No figure" },
  ],
  interval: { lower: 89.7, upper: 78.5 },
};

export const compositions = [
  { id: "capecitabine-rcb2-efs-36m-composed", use: "transferability-worked-example", central: 85.1, standing: "contested" },
  { id: "her2-tdm1-effect-constant-by-rcb", use: "her2-residual-adjuvant-plan", central: 66.5, standing: "conditional" },
  { id: "her2-tdxd-effect-in-ypn0-operable", use: "her2-residual-adjuvant-plan", central: 94.3, standing: "contested" },
  { id: "hrpos-input-cdk46-after-olaparib-gbrca", use: "hr-positive-cdk46-model#choice-and-sequencing", central: 87.3, standing: "contested" },
];

// The one defeater aimed at an assumption whose resolution changes its claim's grade.
export const adc = {
  claim: "mhrpos-adc-translation",
  href: `${data}/metastatic-hrpos/claims-adc.ts#L60-L71`,
  statement: "The separate survival gains against chemotherapy do not establish the benefit of giving these two antibody-drug conjugates in either order.",
  assumption: { id: "sensitivity-unchanged-after-first-conjugate", statement: "Using a trial estimate for the second conjugate assumes that exposure to the first leaves sensitivity unchanged despite both payloads inhibiting topoisomerase I." },
  defeater: {
    id: "mhrpos-shared-payload-class",
    href: `${data}/metastatic-hrpos/defeaters.ts#L34-L40`,
    quote: "Both carry topoisomerase-1-inhibiting payloads, and it is unknown whether these drugs retain activity when used sequentially.",
    source: pubmed("40440568"),
  },
  start: "moderate" as Tier,
  open: { tier: "very-low" as Tier, steps: 2 },
  resolved: { tier: "low" as Tier, steps: 1 },
};
