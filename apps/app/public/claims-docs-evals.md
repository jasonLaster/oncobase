# Evaluation registry

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/evals/README.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/evals/README.md). Page: https://oncobase.io/claims/docs/evals


Open **Evals** in [Explorer](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/README.md) to browse current inputs, scores,
case results and earlier runs. The [archive guide](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/evals/ARCHIVE.md) covers capture, recovery and verification.

Use this table to find a check, its inputs and the minimum it enforces. The [coverage map](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/evals/EVAL-COVERAGE-MAP.md)
records earlier runs and the gaps they exposed. A floor is a requirement, even when the latest run falls short.

## What an evaluation is here

An evaluation is a fixed set of probes run against the real corpus and the real
[reasoning kernel](https://oncobase.io/claims/docs/kernel), with a floor the score may not fall below. No evaluation calls a
language model to judge an answer. Each compares what the program returns with what a fixture says it
must return.

```mermaid
flowchart LR
  F[Fixture: probes with expected answers] --> R[Run against the corpus and kernel]
  R --> S[Score and case results]
  S -->|below the floor| X[Check fails]
  S --> A[Archive in Convex: inputs, runs, cases]
  A --> E[Explorer, Evals page]
```

- **Probes and controls.** A probe expects a behaviour. A control is a near miss that must not trigger
  it, so a check cannot pass by always firing.
- **Floors only rise.** A floor is the best score already reached. Lowering one to pass a test is not
  allowed. A measure that is wrong is corrected in the code, with the reason stated.
- **Declared gaps.** A known failure is declared with its reason and still counts against the score.
  A declaration that no longer fails is stale and fails the check until it is removed.
- **Held-out sets.** Two suites keep their cases out of the public archive so they cannot be tuned to.

The suites fall into five families: extraction against gold cases, consistency of the corpus with
itself, [Ask](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ASK.md) question sets, reasoning and safety probes over the decision models, and
provenance checks such as the lineage audit.

## Registry

At `bcbf381d0` (16 December 2026) there are **25 evaluation commands** in `scripts/reasoning/`, counting
`eval.ts` and `eval-*.ts` once each and excluding `*.test.ts`. The **31 rows** below include six other checks.
Only **10** appear on `/admin/ops/`. [scoreboard](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/ops-snapshot.ts) (lines 93 to 155) measures
seven when it builds a snapshot. It reads three more floors from test source without running those tests.
An unavailable score means the snapshot could not make the comparison. A floor alone tells you nothing about
the latest result.

**Checked again at `056486323` on 18 December 2026.** The count of 25 commands still holds
(`ls scripts/reasoning/eval*.ts | grep -v test | wc -l`). The floors for extraction gold, corpus
consistency, the four Ask suites and the Ask benchmark were compared with the source and are unchanged.
The other floors were not rechecked. Every evaluation script gained a few lines for archive capture
after the pinned commit, so the line numbers in the table refer to `bcbf381d0` and are a few lines
off at the newer commit. The lineage audit does not meet its requirement at `056486323`: it reported
21 broken hops, all figures it could not find in a source, in claims added by ingestion pools 440 to 442.

## How to read the table

Run commands from the repository root. Use the [Modal runner](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/TESTING.md#running-checks-on-modal) for
corpus work. Where a row lists a report and a test, run the test to enforce all the listed assertions.
The report alone may check only for new defects. A declared gap still counts as a failure in the score.
A stale gap means the check now passes and the declaration needs review. The meaning of `--strict`
varies by script.

Bare fixture names ending in `.json` are in `scripts/reasoning/`. Bare TypeScript fixture and test names
are in `src/lib/reasoning/`. Source line numbers refer to the pinned commit. Read **Ask counts** in order as
passes, targets retrieved, answers with all figures, specified errors avoided and required caveats stated.
Only questions with an applicable check contribute to the last two counts.

| Suite | Command | Fixture or input | Floor source | Requirement at `bcbf381d0` | Ops | What it misses |
| --- | --- | --- | --- | --- | --- | --- |
| Extraction gold | `npx tsx scripts/reasoning/eval-extraction-gold.ts --check` | `gold-extraction-cases.json` | Fixture lines 6 to 10 and `scripts/reasoning/eval-extraction-gold.test.ts:22-25,48-50` | Composite at least 0.9953 and zero silent arm swaps. At least 12 distinct papers including 2 phase-3 and 3 observational cases. | Measured | Omissions outside the gold endpoints. Use `--strict` to require every primary endpoint too. |
| Corpus consistency | `npx tsx scripts/reasoning/eval-corpus-consistency.ts --check` | `src/data/paper-results.ts` and trial and paper records from `src/lib/graph.ts` | `scripts/reasoning/eval-corpus-consistency.ts:997-1002,1103-1107` | At least 451 outcomes compared and 1,483 fields. See [all coverage minima](#consistency-limits). Zero trial differences, paper differences, stale caveats or unreferenced conflicts. | Measured | Skipped analyses and whether an eligible notice appears in an answer. |
| Observational Ask | `npx tsx scripts/reasoning/eval-observational-ask.ts --check` | `observational-ask-probes.json` | Fixture lines 6 to 9 and `scripts/reasoning/eval-observational-ask.test.ts:14` | 14 of 15 passes. No component floors. | Measured | A change in the mix of failures at the same pass count. |
| Clinical trial Ask | `npx tsx scripts/reasoning/eval-clinical-ask.ts --check` | `clinical-ask-probes.json` | Fixture line 5 and `scripts/reasoning/eval-clinical-ask.test.ts:14` | 15 questions. Ask counts 15, 15, 15, 4, 4. | Measured | Arm or population errors outside the specified checks. |
| Safety and toxicity Ask | `npx tsx scripts/reasoning/eval-safety-ask.ts --check` | `safety-ask-probes.json` | Fixture line 4 and `scripts/reasoning/eval-safety-ask.test.ts:32-39` | 15 questions. Ask counts 15, 15, 15, 15, 6. | Measured | Untested events, grades or wordings. |
| Held out Ask | `npx tsx scripts/reasoning/eval-ask-holdout.ts --check > /dev/null` | Frozen `ask-holdout-probes.json` | Fixture lines 2 to 31 and `scripts/reasoning/eval-ask-holdout.test.ts:39-41,103-107` | **11 of 20 passes**. Ask counts 11, 19, 12, 20, 1. Clinical (7) requires 6, 7, 7, 7, 0. Safety (7) requires 4, 6, 4, 7, 0. Observational (6) requires 1, 6, 1, 6, 1. | Measured | General accuracy on new reader questions. |
| Worker efficiency | `npx tsx scripts/reasoning/eval-efficiency.ts --check` | `docs/ingestion/ledger.jsonl` | `scripts/reasoning/eval-efficiency.ts:92-132,192` | Zero regressions against the previous 3 waves at that setting. Allow up to 25% more input, uncached or output tokens per verified result, 25 percentage points less first-batch success, 1 extra Modal batch per pool, 5 points more failed commands and 15 points more file reading. | Measured | Settings with no baseline and changes in extraction quality. |
| Breast reasoning | `npx tsx scripts/reasoning/eval-real-world.ts`<br>`npx vitest run src/lib/reasoning/eval-real-world.test.ts` | `eval-real-world.ts` | `eval-real-world.test.ts:13-30,54-73` | Mean at least 0.983, every baseline success retained and no new defects. | Floor only | A high mean can include an incomplete case. |
| Multi-cancer reasoning | `npx tsx scripts/reasoning/eval-real-world-multicancer.ts`<br>`npx vitest run src/lib/reasoning/eval-real-world-multicancer.test.ts` | `eval-real-world-multicancer.ts` | `eval-real-world-multicancer.test.ts:21-40,71-96` | Mean at least 0.999, every baseline success retained and no leaks. | Floor only | Failures on other combinations of conditions. |
| Clinical safety v18 | `npx tsx scripts/reasoning/eval-v18.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v18.test.ts` | `eval-v18.ts` | `eval-v18.test.ts:43-48,66-90` | 15 of 15 probes and controls, all 96 observations including 42 controls. | Floor only | Other exposures and treatment histories. |
| Reasoning composite | `npx tsx scripts/reasoning/eval.ts --strict` | `eval.ts:12-16`, `eval-v3.ts` and `eval-v4-*.ts` | `scripts/reasoning/eval.ts:16-22` | Every selected check must pass. Without a filter this covers all axes, including the [v4 checks](#checks-within-the-reasoning-suites). | No | Whether the underlying evidence was extracted correctly. |
| Trajectories v6 | `npx tsx scripts/reasoning/eval-v6.ts --strict` | `eval-v6-trajectories.ts` | `scripts/reasoning/eval-v6.ts:4-7,32` and `eval-v6.test.ts:155-163` | Zero unexpected failures. Soft checks and declared gaps still affect the score. Tests also require house tone and no stale declarations. | No | Histories outside the scripted sequences. |
| Preferences, jurisdiction and proof v7 | `npx tsx scripts/reasoning/eval-v7.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v7.test.ts` | `eval-v7.ts` and `src/data/recheck/source-snapshots.json` | `eval-v7.test.ts:21-46,61-74` | No unexpected failures or stale gaps. At least 6 preference scenarios, 8 jurisdiction scenarios reading a record and 8 proof checks. At least 2 gated scenarios and 4 checks that missing facts keep an option undetermined. | No | Rules outside the sampled jurisdictions. |
| Clinical blind spots v8 | `npx tsx scripts/reasoning/eval-v8.ts --strict` | `eval-v8-clinical-blindspots.ts` | `scripts/reasoning/eval-v8.ts:22` and `eval-v8-clinical-blindspots.test.ts:15-30` | 16 of 16 in strict mode. | No | Unmodelled clinical circumstances. |
| Clinical frontier v9 | `npx tsx scripts/reasoning/eval-v9.ts --strict` | `eval-v9-clinical-frontier.ts` | `scripts/reasoning/eval-v9.ts:23` and `eval-v9-clinical-frontier.test.ts:17-32,86-96` | 15 of 15 in strict mode, no stale gaps. Tests require at least 50 slices and 55 models and check the 9 aids that began as hand-written, each now served compiled. | No | Other treatment sequences and evidence gaps. |
| Clinical rigour v10 | `npx tsx scripts/reasoning/eval-v10.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v10.test.ts` | `eval-v10-clinical-rigor.ts`, live routes and `src/data/page-weight.json` | `eval-v10.test.ts:19-39,51-60` and fixture lines 246 to 276 and 437 to 464 | No unexpected failures or stale gaps. Of 15 probes, 2 declare gaps, so 13 must pass. Verified enrolment criteria for at least half the phase 3 and 2/3 trials behind decision options. Under 15 seconds after loading. | No | Unmeasured routes and missing assay details. |
| Source fidelity v11 | `npx tsx scripts/reasoning/eval-v11.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v11.test.ts` | `eval-v11-source-fidelity.ts` | `eval-v11.test.ts:17-23,38-52` | 12 of 12 probes and controls, zero false alarms, under 15 seconds. | No | Errors unlike the injected mutations. |
| End state v12 | `npx tsx scripts/reasoning/eval-v12.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v12.test.ts` | `eval-v12-end-state.ts` | `eval-v12.test.ts:70-78,96-112` | 15 of 15 probes and controls, all observations pass, at least 89 observations, under 20 seconds. See [yield floors](#checks-within-the-reasoning-suites). | No | Behaviour outside the pinned examples. |
| Clinical safety v13 | `npx tsx scripts/reasoning/eval-v13.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v13.test.ts` | `eval-v13-clinical-safety.ts` | `eval-v13.test.ts:33-37,54-71` | 15 of 15 probes and controls, all 62 observations. | No | Other clinical histories and replay paths. |
| Clinical safety v14 | `npx tsx scripts/reasoning/eval-v14.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v14.test.ts` | `eval-v14-clinical-safety.ts` | `eval-v14.test.ts:43-47,64-81` | 15 of 15 probes and controls, all 88 observations. | No | Other combinations of warnings. |
| Clinical safety v15 | `npx tsx scripts/reasoning/eval-v15.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v15.test.ts` | `eval-v15-clinical-safety.ts` | `eval-v15.test.ts:43-48,65-88` | 15 of 15 probes and controls, all 131 observations including 49 controls. | No | Eligibility boundaries outside the fixtures. |
| Clinical safety v16 | `npx tsx scripts/reasoning/eval-v16.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v16.test.ts` | `eval-v16-clinical-safety.ts` | `eval-v16.test.ts:43-48,66-89` | 15 of 15 probes and controls, all 97 observations including 38 controls. | No | Other age and cohort boundaries. |
| Clinical safety v17 | `npx tsx scripts/reasoning/eval-v17.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-v17.test.ts` | `eval-v17.ts` | `eval-v17.test.ts:43-48,66-89` | 15 of 15 probes and controls, all 99 observations including 40 controls. | No | Unlisted combinations of medicines. |
| Specialties | `npx tsx scripts/reasoning/eval-multicancer-specialty.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-multicancer-specialty.test.ts` | `eval-multicancer-specialty.ts` | `eval-multicancer-specialty.test.ts:10-16,103-111,124-147` | All 128 cases in 8 groups of 16. At least 53 specialties and 70 models. All alerts agree across more than 213 comparisons. At least 4 unmet drug, 6 screen and 16 challenge checks. Zero critical misses. | No | How often those situations occur in practice. |
| Vignettes | `npx tsx scripts/reasoning/eval-vignettes.ts --strict`<br>`npx vitest run src/lib/reasoning/eval-vignettes.test.ts` | `eval-vignettes.ts` | `eval-vignettes.test.ts:6-31,40-44` | No failed checks. Cover every model, at least 30 models and 29 slices. At least 10 missing, 10 boundary, 8 comparison, 8 sequencing and 6 journey cases. | No | Real patient outcomes. |
| Ask benchmark and natural questions | `npx vitest run src/lib/ask.test.ts` | `src/data/benchmark.ts` and `src/data/ask-eval.ts` | `src/lib/ask.test.ts:521-550,746,759-790` | Rubric then recall. Benchmark 0.76 and 0.90, natural 0.88 and 0.85, second natural 0.90 and 0.90, extractive 0.66 and 0.4293. | No | A missing caveat can escape a retrieval check. Curated pairs help the full pipeline. |
| Lineage | `npx tsx scripts/reasoning/trace-lineage.ts --audit` | `src/data/reasoning/index.ts`, `src/lib/decision-tools.ts` and the corpus | `scripts/reasoning/trace-lineage.ts:62-85` | Zero broken hops. | No | Whether the source supports the interpretation. |
| Trial prose freshness | `npx tsx scripts/reasoning/check-freshness-ratchet.ts` | `src/data/reasoning/index.ts` and trial records in `src/lib/graph.ts` | `scripts/reasoning/check-freshness-ratchet.ts:53-66,81-92,137-145` | Zero stale or mixed rows for root headlines in `result`. Use `--strict-all-fields` to gate the expanded audit. | No | Missing prose can pass. The default excludes subcohort headlines. |
| Review deadlines | `npm run freshness:check` | `src/lib/review-due.ts`, `src/data/calendar.ts` and the corpus | `scripts/freshness.ts:28-35,45-70` and `.github/workflows/ci.yml:38-40` | At most 25 critical overdue items by default and in CI, including calendar events over 30 days old. | No | An in-date record can still be wrong. |
| Page weight | `npx tsx scripts/page-weight.ts --check` | [Route ceilings](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/page-weight.json) and deployed metadata | `scripts/page-weight.ts:43-63,121-133` | HTTP 200 and total bytes at most `round(1.005 × total × currentCount / basisCount)` per route. Use `round(1.005 × total)` for fixed or absent counts. | No | Other routes, later requests and rendering time. |
| Full-text spans | `npx tsx scripts/reasoning/verify-fulltext-spans.ts --strict` | Full-text rows in `src/data/*paper-results*.json` and refetched articles | `scripts/reasoning/verify-fulltext-spans.ts:269-280,375-380,424` | Nonempty selection, every requested paper present and every span matched. | No | Reversed arms or missing endpoints despite a matching quotation. |

## Consistency limits

These are independent minima in [the consistency scorer](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/eval-corpus-consistency.ts)
(lines 997 to 1002). They are not a count of everything in the graph.

- Trial comparisons require `linkedTrials` 597, `outcomes` 1,321, `withFullText` 565, `compared` 451 and `fields` 1,483.
- Access and notices require `fullTextPapers` 1,518, `conflictPmids` 515, `conflictRows` 2,251, `paperPmids` 515
  and `askPmids` 268. A paper counts towards `paperPmids` when every conflict is attached. A single eligible
  [Ask notice](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ASK.md#when-a-paper-gives-two-values) suffices for `askPmids`.
- Paper checks require `prosePapers` 1,518, `proseConflictPmids` 514, `proseConflictRows` 2,250,
  `bodyConflictRows` 2,220, `comparableConflicts` 115 and `participantChecks` 5.

## Checks within the reasoning suites

The composite includes the v4 checks. The following tests in `src/lib/reasoning/` pin their scope.

- `eval-v4-bias.test.ts:11-17` and `eval-v4-tumor-board.test.ts:16-19` each require 10 passes.
- `eval-v4-surfaces-stress.test.ts:22-38` requires all 9 surface and 6 stress checks to pass.
  `eval-v4-surfaces-stress.ts:577-591,852-854` allows no defeaters and at most 12 input labels
  with an unsourced figure.
- `eval-v4-tool-safety.test.ts:107-112` requires zero mismatches across 9 tools and 1,086 inputs.

The v12 extraction check rounds to one decimal place. `eval-v12-end-state.ts:1031-1036,1050-1067`
sets minima of 68.3 for the corpus and 76.4 for papers cited by claims. Checklist minima are 74.6 for
primary efficacy, 60.7 for survival, 50.1 for safety, 16.4 for subgroups, 72.8 for typing, 76.5 for
supersession, 82.9 for provenance and 82.5 for defeaters. Lines 1080 to 1083 also require all specialty
families to pass, with at least 128 families and no critical safety miss.

## Raising a floor

[AGENTS.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/AGENTS.md) rules out lowering a floor or raising a budget to pass a test. Reproduce the
failure on the same inputs, inspect the differences and fix the data, ranking or page. If a check counts
the wrong thing, explain the correction in its code. After a verified improvement, record the command,
commit, date and result. Tighten the owning fixture or assertion and rerun both the scorer and its tests.
Remove a closed gap declaration so the next regression fails.

For example, `npx tsx scripts/ask-recall.ts` prints the extractive measurement. The entry for 15 December
2026 in [ask.test.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/ask.test.ts) (line 733, recorded in `932269679`) lists recall 0.4310 and
rubric 0.6840. The enforced values come from the last row of `EXTRACTIVE_FLOORS`. Append measurements to
`EXTRACTIVE_RECALL_MEASURED` and any higher thresholds to the separate floor history. Neither threshold
may fall. Recall must be at or below the latest measurement and within 0.0101 of it (lines 759 to 768).

Keep the held out set frozen. Its scorer checks the overall and group minima independently
(`scripts/reasoning/eval-ask-holdout.ts:157-161`). The command hides individual results and keeps the exit status.
Keep raw reports away from developers. Share aggregate counts only.
If the cases inform a change, use fresh questions for an independent assessment.

Lineage and freshness were **not measured here**. The commands above produce separate totals. Lineage
reports claims, decision options, claim-backed inputs and tool cards separately. Trial prose counts
alignment rows. Review deadlines count overdue records and calendar events.
