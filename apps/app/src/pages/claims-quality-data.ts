// Text for /claims/quality (Evals). Every string quoted here is copied from the OnCo commit or paper it cites; the
// run figures live in claims-quality-snapshot.json, and the command for each is in claims-quality-provenance.json.
export const sha = "49af03d02432be8b8d74f305b08f19ea49f93534";
export const ref = (path: string, lines?: string) => `https://github.com/jasonLaster/OnCo/blob/${sha}/${path}${lines ? `#L${lines.replace("-", "-L")}` : ""}`;
export const commit = (id: string) => `https://github.com/jasonLaster/OnCo/commit/${id}`;
export const explorer = "https://onco.jlast.io/evals";
export const runUrl = (suite: string, key: string) => `${explorer}/${suite}?run=${key}`;

export type Catch = {
  id: string; date: string; commit: string; title: string; plain: string;
  before: string; after: string; caught: string; tech: string; links: [string, string][];
};

export const catches: Catch[] = [{
  id: "imid",
  date: "25 September 2026",
  commit: "ee1a75d97",
  title: "A skin cream page warned about a myeloma drug’s blood clots.",
  plain: "A blood clot warning for one family of myeloma drugs, headed “Emergency services now”, appeared on pages for fluorouracil and related drugs, including a page about a skin patch usually treated with a cream.",
  before: "cereblon|imid|immunomodulatory|proteasome",
  after: "cereblon|\\bimids?\\b|immunomodulatory|proteasome",
  caught: "A review of the skin cancer pages. The drug pattern matched “imid” inside “pyrimidine”. Six earlier reviews missed it because a page lists at most six cards; on a skin page, a cream is sometimes the only drug.",
  tech: "src/data/red-flags.ts matched imid inside pyrimidine, imidazole and benzimidazole, so every fluoropyrimidine carried the lenalidomide, bortezomib and carfilzomib cards: every colorectal, gastric, pancreatic, anal, oesophageal and head-and-neck page.",
  links: [["The fixed pattern", ref("src/data/red-flags.ts", "502")], ["The rule it left", ref("docs/ops/AGENT-WORKFLOWS.md", "13-14")]],
}, {
  id: "panel",
  date: "18 December 2026",
  commit: "8dc74d6b2",
  title: "A bowel cancer hazard ratio was filed against the wrong patients.",
  plain: "A study of a blood test after bowel cancer surgery reports a hazard ratio of 39.24. OnCo had it for all 32 patients and any sample after surgery. The paper prints it for the 28 with a sample within six weeks of surgery.",
  before: "disease-free survival was shorter in people with a positive postoperative AccuScan test than in those with negative tests (hazard ratio 39.24…)",
  after: "disease-free survival was shorter in people with a positive AccuScan test within six weeks of surgery than in those with a negative test then (hazard ratio 39.24…). The comparison covered the 28 people with a sample in that window.",
  caught: "An audit that read every quotation in 116 results again against the full text. The quotation was right; the group it was attached to was not.",
  tech: "Li 2024, EMBO Molecular Medicine, PMID 39164471. Figure 4D prints 39.24 on the landmark panel (plasma within 6 weeks of surgery) and an infinite ratio on the panel for all samples. The audit changed eight results and two claims.",
  links: [["The corrected record", ref("src/data/paper-results-fulltext-pool455-mrd-2026-12.json", "1128")], ["The paper", "https://pmc.ncbi.nlm.nih.gov/articles/PMC11393307/"]],
}, {
  id: "doi",
  date: "18 September 2026",
  commit: "0cef9d235",
  title: "A guideline link opened a paper about kidneys in sickle cell disease.",
  plain: "The link for the British Society for Haematology guideline on lymphoma after an organ transplant resolved to a different paper in the same journal and year.",
  before: "doi.org/10.1111/bjh.17723: “Longitudinal study of glomerular hyperfiltration and normalization of estimated glomerular filtration in adults with sickle cell disease”",
  after: "doi.org/10.1111/bjh.17421: “Front‐line management of post‐transplantation lymphoproliferative disorder in adult solid organ recipient patients — A British Society for Haematology Guideline”",
  caught: "A checker that asked Europe PMC what each of 3,511 DOIs in the corpus is, and compared it with the link’s label. It corrected four.",
  tech: "scripts/check-link-dois.ts compares title, journal, year and authors by token overlap. With --fix it rewrites a link only when exactly one candidate fits. Titles above are Crossref’s, read on 18 December 2026.",
  links: [["The rule it left", ref("AGENTS.md", "34-36")]],
}];
