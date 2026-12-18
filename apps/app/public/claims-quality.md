# Evals: how OnCo checks its claims

[Read this page on oncobase.io](https://oncobase.io/claims/quality). It belongs with the [Claims engine](https://oncobase.io/claims) and the [OnCo Explorer](https://oncobase.io/claims/explorer).

A decision built on imperfect evidence only helps if the evidence is right, so a page that is confidently wrong is the worst thing OnCo can ship.

So every change is tested against 61 eval suites: fixed sets of questions with hand-checked answers. They check that results are extracted and quoted from the right place, that answers about trials, side effects and registries hold up, that OnCo does as well on questions its builders never see, and that safety probes catch unsafe advice. Browse them all at [onco.jlast.io/evals](https://onco.jlast.io/evals).

## Latest results

The latest run of each eval, read from OnCo’s eval archive at 19:33 UTC on 18 December 2026. Each run links to the OnCo Explorer.

| What it asks | Latest result | Floor | Run |
| --- | --- | --- | --- |
| **Results extracted and quoted from the right place** | | | |
| Extraction gold: Are the right numbers taken from the right arm of each paper? | 99.53% | Floor 99.53% | [`a676fdce`](https://onco.jlast.io/evals/extraction-gold?run=a676fdce8474a7add37c30c7321b42c2499195ee87503d13251f606291a03349) |
| Quotations: Is every quotation found where it says it is in the paper? | 364 of 364 | None recorded | [`680bb5f7`](https://onco.jlast.io/evals/verify-fulltext-spans?run=680bb5f7fdc0bd8b998421bf1f28464b19a763ab7648aca76fb65075f8286d29) |
| Result checks: Does every number in a result appear in its quotation? | 0 problems | Must be none | [`a4ce6f6a`](https://onco.jlast.io/evals/check-results?run=a4ce6f6a9096ddb213de299a516b413e6784b8312e643903c130c10c80516f11) |
| **Answers about trials, side effects and registries** | | | |
| Trial questions: Does an answer about a trial cite the right study, arms and figures? | 15 of 15 | Floor 15 | [`02ab3db2`](https://onco.jlast.io/evals/clinical-ask?run=02ab3db2926f7ca0076ed36370a4144a5aa4440fb4306c095567e6ad544084ce) |
| Side-effect questions: Are side effects given the right grade, group and denominator? | 15 of 15 | Floor 15 | [`8e4faa6b`](https://onco.jlast.io/evals/safety-ask?run=8e4faa6b9c3ad29b9ba5d6e8ff94591f84610aef91d246143781bc74ac92363b) |
| Registry questions: Do answers from registries and population studies keep their caveats? | 15 of 15 | Floor 14 | [`f167a587`](https://onco.jlast.io/evals/observational-ask?run=f167a587ad4c619a2f15a74db0c0f66fd2576ce291bc8b5fc74fa38db50065e3) |
| **Questions its builders never see** | | | |
| Held-out questions: How does it do on questions its builders never see? | 12 of 20 | Floor 11 | [`83e611db`](https://onco.jlast.io/evals/ask-holdout?run=83e611db8bd26024b727a7f96d72a68f33520d1faec02cef9e60390be4b42ce9) |
| **Clinical safety probes** | | | |
| Clinical safety probes: Does it flag unsafe situations, and stay quiet when nothing is wrong? | 15 of 15 | None recorded | [`9dc1479c`](https://onco.jlast.io/evals/v18?run=9dc1479c86c859e42de54c88aa8dd3816de176c9b55a3f363f4909f0b0317d4f) |
| **Failing today** | | | |
| Evidence lineage: Does every claim trace back to a primary source? | 21 broken links | Must be none (not met) | [`6ecd922d`](https://onco.jlast.io/evals/trace-lineage?run=6ecd922def736eb3fb3e7f4564daaef0ef73adea2a6ca4c75d6788301c48dc77) |
| Review deadlines: Are critical records reviewed before they go stale? | 222 overdue critical | Limit 25 (not met) | [`24a9968f`](https://onco.jlast.io/evals/freshness?run=24a9968f3ff4ff803264cfd4541fe3f9d02f54d8dbde54c70ee266d929032235) |

The held-out set shows totals only, so no one can tune OnCo to its questions. The two failing checks stay red until the records are fixed. Among the things OnCo’s rules say never to do: [“Lower a floor or raise a budget to pass a test.”](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/AGENTS.md#L39-L40).

## Three mistakes the checks caught

- **A skin cream page warned about a myeloma drug’s blood clots** ([`ee1a75d97`](https://github.com/jasonLaster/OnCo/commit/ee1a75d97), 25 September 2026). A warning headed “Emergency services now” appeared on pages for fluorouracil and related drugs, including a page about a skin patch usually treated with a cream. The drug pattern `cereblon|imid|immunomodulatory|proteasome` matched `imid` inside “pyrimidine”; it is now [`cereblon|\bimids?\b|immunomodulatory|proteasome`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/red-flags.ts#L502). Six earlier reviews missed it because a page lists at most six cards. [The rule it left](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/ops/AGENT-WORKFLOWS.md#L13-L14): match fragments at word boundaries.
- **A bowel cancer hazard ratio was filed against the wrong patients** ([`8dc74d6b2`](https://github.com/jasonLaster/OnCo/commit/8dc74d6b2), 18 December 2026). [Li 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11393307/) reports a hazard ratio of 39.24 for disease-free survival. OnCo had it for all 32 patients and any sample after surgery; Figure 4D prints it for the 28 people with a sample within six weeks of surgery. An audit that read every quotation in 116 results again found it: the quotation was right, the group it was attached to was not. [The corrected record](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/paper-results-fulltext-pool455-mrd-2026-12.json#L1128).
- **A guideline link opened a paper about kidneys in sickle cell disease** ([`0cef9d235`](https://github.com/jasonLaster/OnCo/commit/0cef9d235), 18 September 2026). The British Society for Haematology guideline on lymphoma after an organ transplant was linked as `10.1111/bjh.17723`, which Crossref resolves to “Longitudinal study of glomerular hyperfiltration and normalization of estimated glomerular filtration in adults with sickle cell disease”. The guideline is `10.1111/bjh.17421`. A checker asked Europe PMC about each of 3,511 DOIs in the corpus and corrected four. [The rule it left](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/AGENTS.md#L34-L36): resolve every DOI and PubMed ID with Crossref or Europe PMC before using it.

## Sources

Run figures come from one read of the public `evals:catalog` query on OnCo’s hosted Convex deployment; each run id above is the first eight characters of its archived key. Files are pinned to OnCo commit [`49af03d02`](https://github.com/jasonLaster/OnCo/tree/49af03d02432be8b8d74f305b08f19ea49f93534). The [eval registry](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/evals/README.md) lists each suite’s command and floor. Not medical advice.
