# OnCo Explorer

The text version of [oncobase.io/claims/explorer](https://oncobase.io/claims/explorer). Part of the [Claims engine](https://oncobase.io/claims.md) pages. Figures come from [OnCo at 33085788a](https://github.com/jasonLaster/OnCo/tree/33085788ae81cb294c227434490a7b5d82313398) and from read-only calls to the live Explorer on 18 December 2026. This is not medical advice, and the Explorer does not recommend treatment.

## The problem

You want to make a decision about your care, and you want something you can act on. There is rarely an obvious choice, because there is rarely a large randomized trial for exactly your situation. Even when there is one, you may be weighing other options that have none. So you decide on imperfect information, modelling benefits under stated assumptions and drawing on evidence from many places, as openly and with as much structure as you can.

The [OnCo Explorer](https://onco.jlast.io) is where that evidence can be read today.

## Search in plain words

In the Claims viewer, the question “overall survival with pembrolizumab in triple-negative breast cancer” became four filters: Cancer: Breast cancer (all types), Subtype: Triple-negative (TNBC), Drug: Pembrolizumab, Endpoint: Overall survival (OS). The model was google/gemini-2.5-flash through the AI Gateway. The search found 21 claims from 8 study groups. 3 are cited by decision models and 4 have an open objection. [Run the search](https://onco.jlast.io/claims?cancer=breast-cancer&subtype=triple-negative&drug=pembrolizumab&endpoint=overall-survival).

The model only proposes filters. [`aiSearch.js`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/packages/convex-mirror/convex/aiSearch.js#L1-L14) checks every value against the live facet list and drops anything that is not a real facet. Without the model, a rule-based parser fills in the same fields. The filters narrow a list of sourced statements. They do not rank treatments.

## Every number keeps its sentence

- Claim [`pembrolizumab-os-5y-whole-trial`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/reasoning/tnbc-residual/claims-pembrolizumab.ts#L23-L40): “In KEYNOTE-522, estimated overall survival at 60 months was 86.6% (95% CI 84.0 to 88.8) with pembrolizumab plus chemotherapy and 81.7% (95% CI 77.5 to 85.2) with placebo plus chemotherapy (P = 0.002), counted across everyone randomized, complete response and residual disease together, so it does not show what pembrolizumab adds in residual disease alone.”
- It cites paper result [`keynote-522-os-60m-itt`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/paper-results.json#L40848-L40889) as `supports`, by `randomized-comparison`.
- The result keeps its source passage from the abstract of [Schmid et al., NEJM 2024 (PMID 39282906)](https://pubmed.ncbi.nlm.nih.gov/39282906/): “The estimated overall survival at 60 months was 86.6% (95% confidence interval [CI], 84.0 to 88.8) in the pembrolizumab-chemotherapy group, as compared with 81.7% (95% CI, 77.5 to 85.2) in the placebo-chemotherapy group (P = 0.002)”
- The same result is the basis of the open objection [`kn522-pcr-no-os`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/reasoning/tnbc-residual/defeaters-perioperative.ts#L16-L23) to a neighbouring claim: “The overall survival report gives no figure for the complete-response group.”

“Read in article” opens the abstract at that sentence. Entity pages cover each drug, trial, paper and biomarker. [Pembrolizumab](https://onco.jlast.io/entity/pembrolizumab) has 1,297 connections.

## Cite the edition you read

Each sync publishes a numbered edition with SHA-256 fingerprints. [`editions.js`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/packages/convex-mirror/convex/editions.js#L59-L96) refuses to record the same number with a different hash, and the published pointer only moves forward. Rolling back is a separate action that needs an administrator. Each row keeps its revisions, marked with the sequence that created and replaced them.

On 18 December 2026 the published edition was:

```
OnCo Explorer, edition 21 (parent 20)
content SHA-256 af6e9373a650d622ebcb0fecaeed87a79ee07549146aa4568e784e547f8e7bd9
manifest SHA-256 8427ffe4d5e9c43a5d3a701fe5a32cc7dcfe36c4435f30998ba04844c6fca08a
synced 2026-12-18 16:09 UTC from OnCo c009b9c9c
Explorer build 2b21bf950
```

The data came from OnCo commit c009b9c9c. The Explorer app was built from 2b21bf950, which it serves at [/build-id.txt](https://onco.jlast.io/build-id.txt). 21 editions are recorded. Rows grew from 148,843 in edition 1 to 152,693 in edition 21.

| Evidence kind | Rows |
| --- | ---: |
| Paper results | 68,587 |
| Claims | 25,899 |
| Bindings | 25,510 |
| Defeaters (13,478 open) | 25,183 |
| Cohorts | 6,281 |
| Model inputs | 920 |
| Consumers | 141 |
| Decision models | 77 |
| Slices | 72 |
| Cohort protocols | 23 |

The catalogue holds 26,741 entities with 394,563 connections. 1,543 papers were read in full, and 2,436 results in 562 papers carry a recorded source conflict.

## Research board

The [research board](https://onco.jlast.io/research) keeps 36 reviewed questions (5 editorial bets and 31 attributed hypotheses) in 10 themes. On 18 December 2026 OnCo pinned 20 forecasts, two per theme. A forecast is published on its issue date with its wording, probability, resolver and rules, and a later release cannot change those terms or drop it ([`researchBoard.js`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/packages/convex-mirror/convex/researchBoard.js#L10-L35)). After the deadline an editor can add one decision. Scores use the Brier score.

One forecast, from the theme “Blood tests and treatment decisions” ([read it](https://onco.jlast.io/research/ctdna?view=themes)):

- **Will BR.36 publish randomized second-stage outcomes?** 65%, by 31 December 2028, issued 18 December 2026, checked against PubMed and registry results.
- Yes: “By the deadline an indexed paper or posted results table reports stage-two progression-free or overall survival by randomized group.”
- No: “No qualifying public comparison by the deadline. A new concordance analysis alone is insufficient.”
- Unresolved: “A posted result cannot be assigned to a stage or an arm.”
- Why: “The registry lists an active study closed to recruitment and defined clinical endpoints. The earlier publication only reports stage one.”
- Evidence, 9 October 2023: [ctDNA response after pembrolizumab in non-small cell lung cancer (Nature Medicine, PMID 37814061)](https://pubmed.ncbi.nlm.nih.gov/37814061/). Limit: “This stage measured agreement. It could not show that changing treatment in response to the test made anyone live longer.”
- Evidence, 31 July 2026: [NCT04093167 on ClinicalTrials.gov](https://clinicaltrials.gov/study/NCT04093167), with no results posted.

These are editorial judgments about public events, not treatment recommendations.

## Evaluations

Product evaluations are archived in Convex and browsed at [onco.jlast.io/evals](https://onco.jlast.io/evals). In [one study](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/evals/AGENT-ABLATION.md) on 16 December 2026, two Claude models answered the same 24 oncology trap questions with four tool sets. Questions passed out of 24:

| Tools | Sonnet | Haiku | Sonnet, task allowlist | Haiku, task allowlist |
| --- | ---: | ---: | ---: | ---: |
| No tools | 7 | 5 | 5 | 3 |
| Simple paper RAG | 13 | 7 | 9 | 3 |
| Entities and extracted results | 13 | 12 | 8 | 6 |
| Full OnCo graph | 18 | 16 | 11 | 8 |

The first two columns check citations against the whole OnCo collection. The last two use each task’s original allowlist. This was one run of 24 questions.

## Platform

OnCo’s public site is a static Next.js export built from records kept in Git under `src/data/`. On 16 December 2026 the owner decided that Convex becomes the source of truth. [The cutover is in progress](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/convex/CUTOVER.md).

- Landed: Convex validates entities, paper results and graph rows. Git pins edition 2 (175,109 rows from commit a1dd43e90) in `convex-edition.lock.json`, and an opt-in build reads it. Validation and 57 loader and Ask tests passed in that mode.
- Waiting: a verified independent backup, a hosted restore drill, the complete static export from an edition, and owner approval to make the edition the default and retire the content modules.

The Explorer reads only public queries in [`packages/convex-mirror/convex/`](https://github.com/jasonLaster/OnCo/tree/33085788ae81cb294c227434490a7b5d82313398/packages/convex-mirror/convex): `explorer.js` (read model), `editions.js`, `aiSearch.js`, `researchBoard.js` and `evals.js`.

On 18 December 2026 the hosted deployment was disabled for several hours for exceeding its free plan’s limits, and claim search was the main reader. [Commit b009150e1](https://github.com/jasonLaster/OnCo/commit/b009150e178f40460013bd152bdce43f60b1f1d1) reads less while keeping results in the same order. [OnCo’s cost review](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ops/reviews/2026-12-18-cost-curves.md#L388-L404) puts the cut at about 22% fewer documents read and records it as merged but not yet deployed. The commit itself carries no measurement.
