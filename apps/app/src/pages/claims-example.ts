import snapshot from "./claims-snapshot.json";

// The public example is pinned to the same revision as its source links.
// The snapshot projects four claims, their result bindings, gradeClaim ledgers
// and impactOfResult output. No engine or patient data is needed at runtime.
export const onco = "https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5";
const slice = `${onco}/src/data/reasoning/tnbc-residual`;
export const schema = `${onco}/src/lib/reasoning/argument.ts`;
export const checks = `${onco}/src/lib/reasoning/gates.test.ts`;
export const gradeSource = `${onco}/src/lib/reasoning/reasoner.ts#L119-L139`;
export const paper = "https://pubmed.ncbi.nlm.nih.gov/28564564/";
const geicam = "https://pmc.ncbi.nlm.nih.gov/articles/PMC6968797/";
export const endpoints = { os: "Overall survival", dfs: "Disease-free survival" };
export type Endpoint = keyof typeof endpoints;
export const examples = {
  capecitabine: {
    label: "Capecitabine", key: "os",
    intro: "Compare three trials of capecitabine. See which findings support a claim, which challenge it, and how OnCo grades the evidence.",
  },
  olaparib: {
    label: "Olaparib", key: "olaparib",
    intro: "Follow one trial from the full population to two overlapping subgroups. See what changes when the survival estimate gets less precise.",
  },
  carboplatin: {
    label: "Carboplatin", key: "carboplatin",
    intro: "Explore three comparisons from a single trial. Change the comparison arm to see which drug each result can tell you about.",
  },
} as const;
export type ExampleId = keyof typeof examples;
export type ExampleProps = { example: ExampleId; onChange: (id: ExampleId) => void };
export function exampleQuery(example: ExampleId) {
  return example === "capecitabine" ? "" : `?example=${example}`;
}
const olympia = "https://pmc.ncbi.nlm.nih.gov/articles/PMC13729705/";
const brightness = "https://pubmed.ncbi.nlm.nih.gov/35093516/";

const studies: Record<string, { name: string; population: string; href: string; os: string; dfs: string }> = {
  "create-x-tnbc": {
    name: "CREATE-X", population: "Triple-negative subgroup", href: paper,
    os: "In the triple-negative subgroup with residual disease, the authors report “hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90”. The abstract leaves open whether this analysis was planned.",
    dfs: "The subgroup had residual invasive disease after chemotherapy. This endpoint counts recurrence, a second cancer or death. The abstract leaves open whether this analysis was planned.",
  },
  "sysucc-001-fas": {
    name: "SYSUCC-001", population: "10-year follow-up", href: "https://pubmed.ncbi.nlm.nih.gov/41308674/",
    os: "OnCo labels this line as supporting, but the 10-year interval includes 1. The trial found no statistically significant overall survival difference. Its population was broader than the CREATE-X subgroup.",
    dfs: "This post-hoc follow-up found longer disease-free survival with metronomic capecitabine. The trial enrolled people with early triple-negative disease regardless of residual disease at surgery.",
  },
  "geicam-ciboma-itt": {
    name: "GEICAM/CIBOMA", population: "Full trial", href: geicam,
    os: "The trial found no statistically significant survival difference. OnCo records a challenge to the claim. The trial included people who received chemotherapy before or after surgery.",
    dfs: "The primary analysis found no statistically significant difference in disease-free survival. It includes the patients shown in the smaller subgroup, so the two estimates overlap.",
  },
  "geicam-ciboma-neoadjuvant": {
    name: "GEICAM/CIBOMA", population: "Preoperative subgroup", href: `${geicam}#f3`,
    os: "",
    dfs: "Figure 3 shows an exploratory subgroup who had chemotherapy before surgery. The paper doesn’t separate people by residual disease here. These patients also count in the full trial.",
  },
};

const comparisons: Record<string, [string, string]> = {
  "olympia-itt": ["Full trial", "OlympiA compared olaparib with placebo for high-risk, HER2-negative early breast cancer with an inherited BRCA1 or BRCA2 variant. The overall estimate includes both subgroups shown here."],
  "olympia-tnbc": ["Triple-negative subgroup", "Figure 2C groups people by receptor status. This estimate includes chemotherapy given either before or after surgery."],
  "olympia-neoadjuvant": ["Preoperative chemotherapy", "Figure 2C groups people by timing of chemotherapy. The interval extends past 1. This subgroup includes hormone receptor-positive disease."],
  "brightness-efs-hr-carbo-veliparib-vs-paclitaxel": ["Both drugs added", "Both carboplatin and veliparib were added to paclitaxel. The comparison alone cannot isolate the contribution of either drug."],
  "brightness-efs-hr-carboplatin-vs-paclitaxel-posthoc": ["Carboplatin added", "This comparison isolates the addition of carboplatin to paclitaxel. The researchers made the comparison after the fact."],
  "brightness-efs-hr-carbo-veliparib-vs-carboplatin": ["Veliparib added", "Both arms already received carboplatin and paclitaxel. The difference tests veliparib. OnCo flags this line because it changes the comparison."],
};

const gap = "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab";
export const translation = {
  id: "capecitabine-effect-carries-over-after-io",
  kind: "translation",
  premises: [snapshot.os.claim.id, snapshot.dfs.claim.id, gap],
  assumption: "Capecitabine's relative effect measured after chemotherapy alone holds after chemotherapy with pembrolizumab, and alongside or after adjuvant pembrolizumab. No randomized result tests this; the effect could be smaller, the same, or larger, and the slice holds nothing that decides which.",
};

const option = {
  id: "opt-tnbc-adjuvant-capecitabine",
  label: "Add adjuvant capecitabine",
  argumentsFor: [{ claim: snapshot.dfs.claim.id }, { claim: snapshot.os.claim.id }, { claim: translation.id }],
  argumentsAgainst: [{ claim: "capecitabine-plus-pembrolizumab-toxicity" }, { claim: "capecitabine-benefit-non-basal" }],
  uncertainties: [gap],
};

const olaparibTranslation = {
  id: "olaparib-effect-carries-over-after-io", kind: "translation",
  premises: ["olaparib-idfs-gbrca-residual-without-io", snapshot.olaparib.claim.id, "no-reported-rct-adjuvant-pembrolizumab-in-residual-disease-after-io"],
};
const olaparibOption = {
  id: "opt-tnbc-adjuvant-olaparib",
  argumentsFor: [{ claim: snapshot.olaparib.claim.id }, { claim: olaparibTranslation.id }],
  argumentsAgainst: [{ claim: "olaparib-with-radiotherapy-skin" }],
  uncertainties: ["no-rct-olaparib-vs-capecitabine-gbrca", "no-rct-olaparib-with-pembrolizumab", "no-rct-olaparib-after-neoadjuvant-io"],
};
const carboplatinOption = {
  id: "opt-tnbc-neoadjuvant-anthracycline",
  argumentsFor: [{ claim: "carboplatin-raises-pcr" }],
  argumentsAgainst: [{ claim: snapshot.carboplatin.claim.id }],
};
const carboplatinSource = `${slice}/claims-perioperative.ts#L224-L235`;
const translationSource = `${slice}/claims-capecitabine.ts#L146-L166`;

function caseFor(endpoint: keyof typeof snapshot) {
  const brca = endpoint === "olaparib";
  const carbo = endpoint === "carboplatin";
  const { claim, lines, grade } = snapshot[endpoint];
  const trials = lines.map(({ result, binding, impact }) => {
    // BrighTNess has three comparisons in one cohort, each with its own result ID.
    const id = carbo ? result.id : result.cohort;
    const study = studies[id];
    const comparison = comparisons[id];
    const evidence = claim.evidence.find(line => line.result === result.id)!;
    const { lower, upper } = result.confidenceInterval;
    const digits = Math.max(2, String(result.estimate).split(".")[1]?.length ?? 0);
    return {
      id,
      label: brca ? "OlympiA" : carbo ? "BrighTNess" : study.name,
      title: comparison?.[0] ?? study.population,
      detail: brca || carbo ? comparison[1] : study[endpoint],
      href: brca ? (id === "olympia-itt" ? olympia : `${olympia}#F2`) : carbo ? brightness : study.href,
      interval: `${lower.toFixed(digits)}–${upper.toFixed(digits)}`,
      evidence, result, impact,
      fields: { result, binding: { result: result.id, ...binding }, evidence },
    };
  });
  const effect = {
    id: "claim",
    label: "Effect claim",
    title: brca ? "Lower hazard of death with olaparib" : carbo ? "Lower event hazard with added carboplatin" :
      endpoint === "os" ? "Lower hazard of death with capecitabine" : "Lower hazard of recurrence, second cancer or death",
    subtitle: brca ? "OlympiA · Inherited BRCA variant" : carbo ? "BrighTNess · Event-free survival" : "CREATE-X · Residual TNBC",
    detail: brca ? "The full trial favored olaparib. The subgroup who had chemotherapy before surgery has a wider interval that includes no difference. These three estimates come from the same trial."
      : carbo ? "The trial compared three regimens before surgery for triple-negative breast cancer. Only the post-hoc comparison isolates carboplatin. The authors treated the survival results as descriptive."
      : endpoint === "os"
      ? "CREATE-X reported a lower hazard of death in the subgroup with residual triple-negative breast cancer (TNBC). Both other trials studied broader populations, and their intervals include no difference. Select a study to see how OnCo interprets it."
      : "CREATE-X counted recurrence, a second cancer or death. Four estimates come from three trials. The GEICAM/CIBOMA subgroup belongs to the full trial and cannot count as an independent replication.",
    href: brca ? `${slice}/claims-olaparib.ts#L52-L72` : carbo ? carboplatinSource : `${slice}/claims-capecitabine.ts#${endpoint === "os" ? "L38-L55" : "L18-L37"}`,
    fields: claim,
  };
  const outputs = [
    carbo ? {
      id: "overlap", label: "Shared control", title: "One paclitaxel arm", subtitle: "Overlapping comparisons",
      detail: "Two estimates use the same control patients. Counting them as independent studies would give this trial extra weight.",
      href: carboplatinSource,
      fields: { result: lines[0].result.id, overlapNote: "The post hoc carboplatin-alone comparison below shares the same paclitaxel control arm; it is cited to show the effect without veliparib, not as a second trial." },
    } : {
      id: "translation", label: "Translation", title: "Prior immunotherapy", subtitle: "Requires an assumption",
      detail: brca ? "No participant in OlympiA received pembrolizumab. Using the estimate after pembrolizumab assumes olaparib’s relative effect carries over." : "Applying the estimate after pembrolizumab assumes the relative effect carries over. CREATE-X didn’t test that comparison. The graph stores the assumption separately from the measured result.",
      href: brca ? `${slice}/claims-olaparib.ts#L74-L81` : translationSource, fields: brca ? olaparibTranslation : translation,
    },
    {
      id: "option", label: "Decision option", title: brca ? "Adjuvant olaparib" : carbo ? "Preoperative regimen" : "Adjuvant capecitabine", subtitle: "Arguments for and against",
      detail: brca ? "The olaparib option separates evidence for benefit, concerns about toxicity during radiotherapy and unanswered questions about combining treatments."
        : carbo ? "The decision model lists the post-hoc analysis as a limitation when weighing chemotherapy options. It tracks the tumor response claim separately."
        : "The decision option links benefits, harms and unanswered questions. The model also records concerns about toxicity alongside pembrolizumab. A reviewer has to weigh those arguments.",
      href: `${slice}/decision.ts#${brca ? "L75-L95" : carbo ? "L170-L189" : "L36-L75"}`, fields: brca ? olaparibOption : carbo ? carboplatinOption : option,
    },
  ];
  return { trials, effect, outputs, grade, claim, brca, carbo, endpoint: trials[0].result.endpoint };
}

export type Example = ReturnType<typeof caseFor>;
export const cases = { os: caseFor("os"), dfs: caseFor("dfs"), olaparib: caseFor("olaparib"), carboplatin: caseFor("carboplatin") };
