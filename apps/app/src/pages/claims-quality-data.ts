// Text for /claims/quality. Every string quoted here is copied from the OnCo commit or paper it cites; the
// numbers that come from a run or a series live in claims-quality-snapshot.json with the command for each.
export const sha = "33085788ae81cb294c227434490a7b5d82313398";
export const ref = (path: string, lines?: string) => `https://github.com/jasonLaster/OnCo/blob/${sha}/${path}${lines ? `#L${lines.replace("-", "-L")}` : ""}`;
export const commit = (id: string) => `https://github.com/jasonLaster/OnCo/commit/${id}`;
export const review = "docs/ops/reviews/2026-12-18-cost-curves.md";

export type Catch = {
  id: string; date: string; commit: string; title: string; plain: string;
  before: [string, string]; after: [string, string];
  caught: string; holds: string; tech: string; links: [string, string][];
};

export const catches: Catch[] = [{
  id: "doi",
  date: "18 September 2026",
  commit: "0cef9d235",
  title: "A guideline link opened a paper about kidneys in sickle cell disease",
  plain: "A citation that looks right can still point at the wrong paper. The link for the British Society for Haematology guideline on post-transplant lymphoma resolved to a different paper in the same journal and year.",
  before: ["doi.org/10.1111/bjh.17723", "Longitudinal study of glomerular hyperfiltration and normalization of estimated glomerular filtration in adults with sickle cell disease"],
  after: ["doi.org/10.1111/bjh.17421", "Front‐line management of post‐transplantation lymphoproliferative disorder in adult solid organ recipient patients — A British Society for Haematology Guideline"],
  caught: "A DOI checker asked Europe PMC what each of 3,511 distinct DOIs in the corpus is, and compared the title, journal, year and authors with the link’s label. It corrected four.",
  holds: "Every DOI and PubMed id is now resolved through Crossref or Europe PMC before it is cited. An identifier recalled from memory is usually a real paper, just the wrong one.",
  tech: "scripts/check-link-dois.ts compares by lenient token overlap and prints confirmed, not-indexed, label-drift and suspect lists. With --fix it rewrites a URL only when exactly one candidate fits and resolves. Titles above are Crossref’s, read on 18 December 2026.",
  links: [["The rule in AGENTS.md", ref("AGENTS.md", "28-34")]],
}, {
  id: "imid",
  date: "25 September 2026",
  commit: "ee1a75d97",
  title: "A skin cream page warned about a myeloma drug’s blood clots",
  plain: "A safety card for one family of myeloma drugs appeared on pages about fluorouracil, including a page for a skin patch usually treated with a cream. Six earlier reviews missed it.",
  before: ["modalityRe: \"cereblon|imid|immunomodulatory|proteasome\"", "\"Blood clot (lenalidomide, pomalidomide, thalidomide) ... venous and arterial thromboembolism is a boxed warning\", headed \"Emergency services now\""],
  after: ["modalityRe: \"cereblon|\\\\bimids?\\\\b|immunomodulatory|proteasome\"", "The immunomodulator set fell from 19 drugs to the 8 it is for"],
  caught: "A review of the skin cancer pages. On pages with twenty drugs, a six-card limit had pushed the warning out of sight; on a page where a cream is the only drug, it was the first card.",
  holds: "“A fragment in a pattern needs word boundaries” is now a standing rule for every agent working in OnCo.",
  tech: "The pattern in src/data/red-flags.ts matched imid inside pyrimidine, imidazole and benzimidazole. Eleven drugs carried the lenalidomide, bortezomib and carfilzomib cards, among them every fluoropyrimidine, so every colorectal, gastric, pancreatic, anal, oesophageal and head-and-neck page.",
  links: [["The fixed pattern", ref("src/data/red-flags.ts", "502")], ["The rule in AGENTS.md", ref("AGENTS.md", "67-68")]],
}, {
  id: "interval",
  date: "17 December 2026",
  commit: "2663c684f",
  title: "A planning estimate called a range a confidence interval",
  plain: "When OnCo combines a baseline rate from one source with a trial’s hazard ratio, it can show what happens at both ends of the ratio’s interval. That range leaves out the baseline’s own uncertainty, so calling it a 95% confidence interval overstated how much is known.",
  before: ["derivation", "Under proportional hazards, 100 × 0.47 ^ 0.54 = 66.5% (95% CI 60.7% to 71.7%; 47.0% if T-DM1 has no effect in RCB-II); no RCB-specific KATHERINE estimate has been read."],
  after: ["derivation", "Under proportional hazards, 100 × 0.47 ^ 0.54 = 66.5%. At the two ends of KATHERINE's 95% interval for the ratio (0.44 to 0.66) the figure is 71.7% and 60.8%; that span holds the ratio's sampling error only, not the baseline's, and is not a confidence interval for the composed rate. 47.0% if T-DM1 has no effect in RCB-II; no RCB-specific KATHERINE estimate has been read."],
  caught: "The same change found one end off by rounding (60.8%, not 60.7%) and named the assumption the estimate rests on: that the hazards kept one proportion to ten years, which the KATHERINE abstract does not say.",
  holds: "A test now fails any derivation that prints a confidence interval, or a percentage, that the engine did not produce.",
  tech: "Three ratchets came with it: no composed ratio without a hazard-shape assumption (5 before), no derivation printing an interval or percentage composeEstimate did not produce (2 before), and at most 14 cross-trial inputs with neither a checked composition nor a checked refusal. The four central figures did not change.",
  links: [["The corrected derivation", ref("src/data/reasoning/her2-residual/compositions.ts", "134")], ["The test", ref("src/lib/reasoning/gates.test.ts", "943-947")]],
}, {
  id: "panel",
  date: "18 December 2026",
  commit: "8dc74d6b2",
  title: "A bowel cancer hazard ratio sat on the wrong group of patients",
  plain: "A study of a blood test after bowel cancer surgery reported a hazard ratio of 39.24. OnCo had filed it against all 32 patients and any sample after surgery. The paper prints it for the 28 people with a sample within six weeks of surgery.",
  before: ["claim 39164471-crc-dfs", "In Li’s colorectal cancer cohort after surgery, disease-free survival was shorter in people with a positive postoperative AccuScan test than in those with negative tests (hazard ratio 39.24, 95% confidence interval 8.00 to 192.61)."],
  after: ["claim 39164471-crc-dfs", "In Li’s colorectal cancer cohort, disease-free survival was shorter in people with a positive AccuScan test within six weeks of surgery than in those with a negative test then (hazard ratio 39.24, 95% confidence interval 8.00 to 192.61). The comparison covered the 28 people with a sample in that window."],
  caught: "A post-wave audit read every quotation in 116 results again against the PubMed Central XML and the supplements. All the quotations matched; the problem was which panel of Figure 4D the number belonged to.",
  holds: "The quotation was right and the attachment was wrong. That is why OnCo audits what a number is attached to, not only whether it appears in the source.",
  tech: "Li 2024, EMBO Molecular Medicine, PMID 39164471, PMC11393307. Figure 4D prints the 39.24 ratio on the landmark panel (plasma within 6 weeks of surgery) and an infinite ratio on the panel for all samples. The same audit changed eight results and two claims, and dropped none.",
  links: [["The result record", ref("src/data/paper-results-fulltext-pool455-mrd-2026-12.json", "1128")], ["The paper", "https://pmc.ncbi.nlm.nih.gov/articles/PMC11393307/"]],
}];

// scripts/change-class.ts lines 23 to 48 at the pinned commit, in order: the first rule that matches decides.
export const rules: [RegExp, "product" | "data" | "neither"][] = [
  [/\.test\.tsx?$/, "neither"], [/^docs\//, "neither"],
  [/^(README|CHANGELOG|CONTRIBUTING|AGENTS|CODE_OF_CONDUCT|LICENCE|LICENSE)/, "neither"], [/^\.github\//, "neither"],
  [/^src\/lib\/i18n\//, "product"], [/^src\/lib\/record-sections\.ts$/, "product"],
  [/^src\/lib\/(kinds|nav|seo|search-rank|kind-browser|tables|edge|timeline)/, "product"],
  [/^src\/(components|app)\//, "product"], [/^src\/lib\/github-stars\.json$/, "data"], [/^src\/lib\//, "product"],
  [/^src\/data\/decision-tools\//, "product"], [/^src\/data\/compiled-tools\//, "product"],
  [/^src\/data\/reasoning\/[^/]+\/decision\.ts$/, "product"], [/^src\/data\//, "data"], [/^public\//, "data"],
  [/^scripts\//, "neither"], [/^package-lock\.json$/, "neither"], [/^(tsconfig|next\.config|vercel|eslint|vitest)/, "product"],
];

export const paths = [
  "src/data/paper-results-fulltext-pool455-mrd-2026-12.json",
  "src/data/reasoning/her2-residual/compositions.ts",
  "src/data/reasoning/her2-residual/decision.ts",
  "src/data/red-flags.ts",
  "src/lib/i18n/ui.ts",
  "src/components/SurvivalDisclosure.tsx",
  "src/lib/reasoning/gates.test.ts",
  "docs/ops/CONTINUAL-IMPROVEMENT.md",
];

export const followed = [
  ["Review", "The cost review ranks it fourth of five: routing pools to the model setting that reads fewer uncached tokens per verified result, worth up to 879,802 tokens a week.", "120-130"],
  ["03:21", "Filed as a medium-severity item with that expected saving.", ""],
  ["03:42", "Sent to the Ingestion Queue Manager, the agent that assigns paper pools to models.", "222-243"],
  ["04:40", "The next measurement: Claude Fable read 5,520 uncached tokens per verified result in Pool 449, against 987 to 1,841 for Codex.", "265-288"],
  ["08:40", "Codex is the default pool model from Wave 81. Six Codex pools had a median of 1,339 against 1,911 before. Closed with that effect.", "343-362"],
] as const;

export const outage = [
  ["11:07", "The ops store answers for the last time."],
  ["11:34", "Convex disables the hosted deployment for exceeding the free plan’s limits. Explorer claim search’s read volume is the main contributor."],
  ["12:40", "The review finds 0 of 13 public calls succeeding and files the item. The store is down, so it waits in the local queue."],
  ["16:07", "5 of 5 calls succeed. The queued item reaches the store. The read cut, b009150e1, is on main but not yet deployed."],
] as const;
