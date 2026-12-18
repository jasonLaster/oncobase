# How OnCo checks its claims

[Read this page with its interactive examples](https://oncobase.io/claims/quality). It belongs with the [Claims engine](https://oncobase.io/claims) and its [technical walkthrough](https://oncobase.io/claims/how-it-works).

You want to make a decision about your care, and you want something you can act on. There is rarely a large randomized trial for exactly your situation, so the decision rests on imperfect information: benefits modelled under stated assumptions, from evidence gathered in many places. That only helps if the evidence is right. [OnCo’s working rules](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/AGENTS.md#L16-L17) say it plainly: a page that is confidently wrong is the worst thing the project can ship.

Every figure here is pinned to OnCo commit `33085788a` (18 December 2026), or was read from OnCo’s eval archive and operations store on its hosted Convex deployment at 16:30 UTC that day. This is not medical advice and does not recommend a treatment.

## Four mistakes the checks caught

- **A guideline link opened the wrong paper** ([`0cef9d235`](https://github.com/jasonLaster/OnCo/commit/0cef9d235), 18 September 2026). The British Society for Haematology guideline on post-transplant lymphoma was linked as `10.1111/bjh.17723`, which Crossref resolves to “Longitudinal study of glomerular hyperfiltration and normalization of estimated glomerular filtration in adults with sickle cell disease”. The guideline is `10.1111/bjh.17421`. A checker asked Europe PMC about each of 3,511 distinct DOIs and corrected four.
- **A skin cream page warned about a myeloma drug’s blood clots** ([`ee1a75d97`](https://github.com/jasonLaster/OnCo/commit/ee1a75d97), 25 September 2026). The red-flag pattern `cereblon|imid|immunomodulatory|proteasome` matched `imid` inside pyrimidine, so eleven drugs, every fluoropyrimidine among them, carried lenalidomide’s card: “Blood clot (lenalidomide, pomalidomide, thalidomide) ... venous and arterial thromboembolism is a boxed warning”. It became `\bimids?\b`, and the set fell from 19 drugs to 8. Six earlier reviews missed it.
- **A range was called a confidence interval** ([`2663c684f`](https://github.com/jasonLaster/OnCo/commit/2663c684f), 17 December 2026). A planning estimate read “66.5% (95% CI 60.7% to 71.7%)”. That span comes from the two ends of KATHERINE’s hazard ratio interval only and leaves out the baseline’s error. The [derivation now says so](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/reasoning/her2-residual/compositions.ts#L134), one end was corrected to 60.8%, and [a test](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/lib/reasoning/gates.test.ts#L943-L947) fails any interval the engine did not produce.
- **A bowel cancer hazard ratio sat on the wrong patients** ([`8dc74d6b2`](https://github.com/jasonLaster/OnCo/commit/8dc74d6b2), 18 December 2026). [Li 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11393307/) reports a hazard ratio of 39.24 for disease-free survival. OnCo had filed it against all 32 patients and any sample after surgery; Figure 4D prints it for the 28 people with a sample within six weeks of surgery. A post-wave audit of 116 results found it. Every quotation matched; the attachment was wrong.

## Eval suites

An eval is a fixed set of questions whose right answers were checked by hand. The archive holds 61 suites. Latest runs, with the first eight characters of each run id:

| Check | Latest result | Floor | Run |
| --- | --- | --- | --- |
| Extraction gold | 99.53% composite | at least 99.53 | `a676fdce` |
| Quotations found in the paper | 599 of 599 spans | none | `708aa9a1` |
| Trial cards against full text | 451 outcomes compared | none | `776c8d1f` |
| Clinical trial questions | 15 of 15 | at least 15 | `02ab3db2` |
| Side-effect questions | 15 of 15 | at least 15 | `8e4faa6b` |
| Registry and screening questions | 15 of 15 | at least 14 | `f167a587` |
| Held-out questions | 12 of 20 | at least 11 | `83e611db` |
| Clinical safety probes (v18) | 15 of 15 | none recorded | `9dc1479c` |
| End-state probes (v12) | 13 of 15 | none recorded | `9fee92d6` |
| Clinical rigour probes (v10) | 12 of 15 | none recorded | `f57783b2` |
| Specialty cases | 128 of 128 | none recorded | `4bd29465` |

The [coverage map](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/evals/EVAL-COVERAGE-MAP.md#L22-L34) ranks what the evals cannot see. Whether a cheaper reasoning setting loses accuracy cannot be measured yet, and 119 quotations pointing into supplement PDFs have never been matched.

In the [agent ablation study](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/evals/AGENT-ABLATION.md#L14-L37) of 16 December, two Claude models answered 24 trap questions four ways. With corpus-verified citations, Haiku scored 5, 7, 12 and 16 of 24 (no tools, paper search, entities and results, full argument graph) and Sonnet 7, 13, 13 and 18. With each task’s own citation list, Haiku scored 3, 3, 6 and 8 and Sonnet 5, 9, 8 and 11. Archived runs `fa12ca81` (Haiku) and `9a3527cc` (Sonnet). One study, run once.

## Gates and ratchets

Before a change ships OnCo validates every record, type-checks, lints and runs its tests, including the tone tests. Ratchets are numbers that may only improve.

| Check | Latest result | Floor | Run |
| --- | --- | --- | --- |
| Every number in a row appears in its quote | 0 problems | at most 0 | `44c68809` |
| Quotation audit | 0 problems | at most 0 | `59365cc1` |
| Accessibility, three themes | 0 gate issues | at most 0 | `80d8d580` |
| Broken links from claim to source | 21, failing | at most 0 | `6ecd922d` |
| Critical items overdue for review | 222, failing | at most 25 | `24a9968f` |
| Worker cost against the last three waves | 4 regressions, failing | at most 0 | `a1246a74` |
| Routes within their download ratchet | 12 of 15 | none recorded | `889f8722` |

“Never lower a floor or raise a budget to make a test pass. Fix the corpus, the ranking or the page. If the measure itself is wrong, change what it counts and say why in the comment; that has been the right answer four times and the wrong one never.” ([AGENTS.md](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/AGENTS.md#L52-L54)) Floors rise instead: the extraction composite floor went from 0.9933 to 0.9953 after a 64 of 64 run.

**Data ships; product changes wait.** On 28 September 2026 the owner wrote: “we have major changes to the site happening without my sign off, i want them to go through my approval (not the typical data cron jobs that increase freshness or coverage but the changes to the site).” [`scripts/change-class.ts`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/scripts/change-class.ts#L23-L48) sorts each changed file: a record or generated artefact is data and ships; anything deciding what a page shows, in what order or what it is called is product and waits for the owner to merge a preview; tests, documents and scripts never gate a deploy. [The rule](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/PRODUCT-APPROVAL.md#L29-L40) states that it is not authentication.

## Continual improvement

Agents file what goes wrong or wastes effort; an item closes only after the same measure is compared before and after. The store held 107 done, 3 in progress, 2 open and 1 rejected.

- **Followed to done:** “Pools on Sonnet read four times the uncached input per verified result” (`fb-e4fc16131262a55e6ce55ed3`). Ranked fourth in the [cost review](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ops/reviews/2026-12-18-cost-curves.md#L120-L130), filed at 03:21 UTC, sent to the ingestion queue manager at 03:42, measured at 04:40 (Claude Fable 5,520 uncached tokens per verified result against 987 to 1,841 for Codex), closed at 08:40 once Codex became the default pool model: a median of 1,339 over six pools, against 1,911 before. The store names `b44586be1` as the fix; the same review says that prompt-order change left the median at 2,158, and routing is what moved it.
- **Incident:** the hosted Convex deployment was disabled at 11:34 UTC on 18 December for exceeding the free plan’s limits, mainly from Explorer claim search’s read volume. 0 of 13 public calls succeeded at 12:40; 5 of 5 did at 16:07. The read cut [`b009150e1`](https://github.com/jasonLaster/OnCo/commit/b009150e1) reads about 22% fewer documents and was waiting to be deployed at the pinned commit ([review entry](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ops/reviews/2026-12-18-cost-curves.md#L388-L405)).
- **Still open:** “Workers lift the daily Modal cap on their own judgement” and “The reasoning eval rebuilds the whole graph for each mutation, and nested-anchors now fails its guard”.

## Cost curves

From [`docs/ops/trends/series.json`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ops/trends/series.json), Modal dollars per UTC day, billed against traced by OnCo’s runner:

| UTC day | Billed | Traced | Billed over accounted |
| --- | ---: | ---: | ---: |
| 11 Dec | $19.16 | $18.93 | 1.01 |
| 12 Dec | $186.83 | $154.36 | 1.16 |
| 13 Dec | $187.91 | $161.74 | 1.14 |
| 14 Dec | $75.84 | $70.74 | 1.05 |
| 15 Dec | $0.00 | $0.00 | none ran |
| 16 Dec | $8.87 | $8.49 | 1.04 |
| 17 Dec | $9.03 | $5.60 | 1.34 |

[The billing gap was mostly the calendar](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ops/reviews/2026-12-18-cost-curves.md#L19-L81): trace folders were named in the laptop’s time, eight hours behind the UTC days Modal bills by. The gap left on 17 December has two causes: runs whose process died left 23 sandboxes priced between $1.10 and $1.65, and the estimate cannot see a test shard’s eight workers (one sampled shard cost 1.43 times its estimate). Together they bring the traced total to $8.38 to $8.93 against $9.03 billed.

Tokens per verified result, waves 32 to 74, range from 364 (wave 43) to 5,708 (wave 53) uncached input tokens. Model, effort and papers vary between waves, so the series is a prompt for investigation rather than a verdict.
