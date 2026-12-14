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
    intro: "Two trials support this claim. Why is certainty so low?",
    background: "A patient had chemotherapy without immunotherapy. At surgery, the team still found triple-negative breast cancer.",
    question: "Does adding capecitabine after surgery help people in this group live longer?",
  },
  olaparib: {
    label: "Olaparib", key: "olaparib",
    intro: "One trial, three estimates. Which group matches the patient?",
    background: "A patient with an inherited BRCA1 or BRCA2 mutation has residual triple-negative breast cancer after chemotherapy without immunotherapy.",
    question: "Does olaparib after surgery improve survival compared with placebo for this group?",
  },
  carboplatin: {
    label: "Carboplatin", key: "carboplatin",
    intro: "Which of three comparisons isolates carboplatin?",
    background: "A patient with stage II or III triple-negative breast cancer is about to start chemotherapy before surgery.",
    question: "Does adding carboplatin to paclitaxel improve event-free survival?",
  },
} as const;
export type ExampleId = keyof typeof examples;
export type ExampleProps = { example: ExampleId; onChange: (id: ExampleId) => void };
export function exampleQuery(example: ExampleId, result?: string, data?: Example) {
  if (result) return `?example=${example}&result=${result}`;
  if (data === cases.dfs) return "?outcome=dfs";
  return example === "capecitabine" ? "" : `?example=${example}`;
}
const olympia = "https://pmc.ncbi.nlm.nih.gov/articles/PMC13729705/";
const brightness = "https://pubmed.ncbi.nlm.nih.gov/35093516/";

const studies: Record<string, { name: string; population: string; href: string; os: string; dfs: string }> = {
  "create-x-tnbc": {
    name: "CREATE-X", population: "Triple-negative subgroup", href: paper,
    os: "A ratio of 0.52 means the estimated hazard of death was about half as high with capecitabine in this subgroup. It can’t predict one person’s survival.",
    dfs: "The trial counted recurrence, a second cancer or death. The estimate favors capecitabine in this subgroup.",
  },
  "sysucc-001-fas": {
    name: "SYSUCC-001", population: "10-year follow-up", href: "https://pubmed.ncbi.nlm.nih.gov/41308674/",
    os: "OnCo labels this result as supporting. The survival difference at ten years was not statistically significant.",
    dfs: "This post-hoc analysis found longer disease-free survival with low-dose capecitabine.",
  },
  "geicam-ciboma-itt": {
    name: "GEICAM/CIBOMA", population: "Full trial", href: geicam,
    os: "The survival difference was not statistically significant. OnCo treats this as a challenge to the claim.",
    dfs: "The primary analysis found no statistically significant difference in disease-free survival.",
  },
  "geicam-ciboma-neoadjuvant": {
    name: "GEICAM/CIBOMA", population: "Preoperative subgroup", href: `${geicam}#f3`,
    os: "",
    dfs: "Figure 3 groups patients by prior chemotherapy, regardless of residual disease. These patients also count in the full trial.",
  },
};

const comparisons: Record<string, [string, string]> = {
  "olympia-itt": ["Full trial", "This estimate includes both subgroups below and people with hormone receptor-positive disease."],
  "olympia-tnbc": ["Triple-negative subgroup", "This subgroup in Figure 2C includes chemotherapy before or after surgery."],
  "olympia-neoadjuvant": ["Preoperative chemotherapy", "This subgroup in Figure 2C includes hormone receptor-positive disease. Its interval includes 1."],
  "brightness-efs-hr-carbo-veliparib-vs-paclitaxel": ["Both drugs added", "Adding two drugs to paclitaxel leaves each drug’s contribution unclear."],
  "brightness-efs-hr-carboplatin-vs-paclitaxel-posthoc": ["Carboplatin added", "Researchers compared paclitaxel with and without carboplatin after the fact."],
  "brightness-efs-hr-carbo-veliparib-vs-carboplatin": ["Veliparib added", "Both groups received carboplatin and paclitaxel. Only veliparib changed."],
};

const gap = "no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab";
export const translation = {
  id: "capecitabine-effect-carries-over-after-io",
  kind: "translation",
  premises: [snapshot.os.claim.id, snapshot.dfs.claim.id, gap],
};

const olaparibTranslation = {
  id: "olaparib-effect-carries-over-after-io", kind: "translation",
  premises: ["olaparib-idfs-gbrca-residual-without-io", snapshot.olaparib.claim.id, "no-reported-rct-adjuvant-pembrolizumab-in-residual-disease-after-io"],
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
      evidence, result, impact, binding,
    };
  });
  const question = endpoint === "dfs"
    ? "Does adding capecitabine after surgery help people live longer without recurrence or a second cancer?"
    : examples[endpoint === "os" ? "capecitabine" : endpoint].question;
  const effect = {
    id: "claim",
    label: "Effect claim",
    title: brca ? "Lower hazard of death with olaparib" : carbo ? "Lower event hazard with added carboplatin" :
      endpoint === "os" ? "Lower hazard of death with capecitabine" : "Lower hazard of recurrence, second cancer or death",
    subtitle: brca ? "OlympiA · Inherited BRCA variant" : carbo ? "BrighTNess · Event-free survival" : "CREATE-X · Residual TNBC",
    detail: brca ? "OlympiA reports on triple-negative disease and preoperative chemotherapy separately. What about people who meet both criteria?"
      : carbo ? "Only the post-hoc comparison isolates carboplatin. The authors treated survival results as descriptive."
      : endpoint === "os"
      ? "CREATE-X comes closest because it required residual disease. Both broader trials have intervals that include no difference."
      : "Four estimates come from three trials. Counting the GEICAM/CIBOMA subgroup separately would count those patients twice.",
    href: brca ? `${slice}/claims-olaparib.ts#L52-L72` : carbo ? carboplatinSource : `${slice}/claims-capecitabine.ts#${endpoint === "os" ? "L38-L55" : "L18-L37"}`,
  };
  const outputs = [
    carbo ? {
      id: "overlap", label: "Shared control", title: "One paclitaxel arm", subtitle: "Overlapping comparisons",
      detail: "Counting these comparisons as independent would give the trial extra weight.",
      href: carboplatinSource,
    } : {
      id: "translation", label: "Translation", title: "Prior immunotherapy", subtitle: "Requires an assumption",
      detail: "Using this result after pembrolizumab assumes the relative effect carries over. The trial didn’t test that sequence.",
      href: brca ? `${slice}/claims-olaparib.ts#L74-L81` : translationSource,
    },
    {
      id: "option", label: "Decision option", title: brca ? "Adjuvant olaparib" : carbo ? "Preoperative regimen" : "Adjuvant capecitabine", subtitle: "Arguments for and against",
      detail: brca ? "The model weighs possible benefit against concerns about toxicity during radiotherapy."
        : carbo ? "The model flags the post-hoc comparison and tracks tumor response separately."
        : "The model links benefits, harms and open questions, including toxicity alongside pembrolizumab.",
      href: `${slice}/decision.ts#${brca ? "L75-L95" : carbo ? "L170-L189" : "L36-L75"}`,
    },
  ];
  const dependency = carbo ? null : brca ? olaparibTranslation : translation;
  // Start the guided example with the comparison that isolates carboplatin.
  const firstResult = trials[carbo ? 1 : 0];
  return { trials, firstResult, effect, outputs, grade, claim, dependency, brca, carbo, question, endpoint: firstResult.result.endpoint };
}

export type Example = ReturnType<typeof caseFor>;
export const cases = { os: caseFor("os"), dfs: caseFor("dfs"), olaparib: caseFor("olaparib"), carboplatin: caseFor("carboplatin") };

export type Trial = Example["trials"][number];

export function resolveTrace(example: ExampleId, result: string | null, outcome: string | null) {
  const dfs = result ? cases.dfs.trials.some(t => t.result.id === result) : outcome === "dfs";
  const data = example === "capecitabine" && dfs ? cases.dfs : cases[examples[example].key];
  const trial = data.trials.find(t => t.result.id === result);
  return { data, trial, query: exampleQuery(example, trial?.result.id, data) };
}

export function stepsQuery(query: string) {
  return query + (query ? "&" : "?") + "view=steps";
}

export type TraceProps = ExampleProps & ReturnType<typeof resolveTrace> & {
  steps: boolean;
  chooseResult: (id?: string, data?: Example) => void;
};
