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

// The reasoning kernel, from docs/KERNEL.md at 36f4e04d4. Its figures were measured at 056486323, a later commit
// than the rest of this page, so the page labels them with that commit.
const kernelDocCommit = "36f4e04d47e05e76a63b8727974ad7c6ec5d7f08";
const lib = `https://github.com/jasonLaster/OnCo/blob/${kernelDocCommit}/src/lib/reasoning`;
// Copied from the doc's "Measured at the tip" table.
export const measured = {
  doubts: 20173, high: 296, moderate: 4792, low: 9058, veryLow: 10775, untested: 1958, ledger: 90077,
  pairs: 4825, headToHead: 171, incomparable: 4654, gates: 95,
};
const n = (value: number) => value.toLocaleString("en-US");
const m = measured;
export const kernel = {
  measuredAt: "056486323fbcdb912168b004e0b5ec84ffcca7f9",
  doc: `https://github.com/jasonLaster/OnCo/blob/${kernelDocCommit}/docs/KERNEL.md`,
  table: `https://github.com/jasonLaster/OnCo/blob/${kernelDocCommit}/docs/KERNEL.md#L194-L225`,
  projection: `${lib}/projection.ts#L11`,
  modules: [
    { name: "ArgumentGraph", files: [["argument.ts", `${lib}/argument.ts`]], does: "Compares each claim with its evidence one dimension at a time and raises its own doubts from each result’s metadata.",
      figure: `${n(m.doubts)} doubts raised` },
    { name: "Reasoner", files: [["reasoner.ts", `${lib}/reasoner.ts`]], does: "Grades each claim to a GRADE-style tier and writes a ledger entry, with its cause, for every step down.",
      figure: `${n(m.high)} high · ${n(m.moderate)} moderate · ${n(m.low)} low · ${n(m.veryLow)} very low · ${n(m.untested)} untested, over ${n(m.ledger)} ledger entries` },
    { name: "Eligibility", files: [["decision.ts", `${lib}/decision.ts`]], does: "Decides whether an option applies to a person. A dimension nobody stated gives undetermined, never ineligible.",
      figure: "applies · ineligible · undetermined" },
    { name: "Board and safety gates", files: [["tumor-board.ts", `${lib}/tumor-board.ts`], ["patient-safety.ts", `${lib}/patient-safety.ts`]],
      does: "Decide what may be offered: options are ordered only where a claim compares them head to head, and a gate can withhold one from this person.",
      figure: `${n(m.headToHead)} of ${n(m.pairs)} option pairs head to head · ${n(m.gates)} safety gates` },
  ],
} as const;
