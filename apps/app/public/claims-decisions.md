# Claims engine: from evidence to a care conversation

[Open the interactive page](https://oncobase.io/claims/decisions). This is its text version. It follows one real decision model in [OnCo](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/REASONING.md) at commit `33085788a` (18 December 2026). It uses public trial, guideline and regulatory records only. It does not read patient records, give medical advice or recommend treatment.

You want to make a decision about your care, and you want something you can act on. There is rarely an obvious answer, because there is rarely a large randomised trial for exactly your situation. Even when there is one, the other options may have none. So the decision rests on imperfect information: OnCo models benefits under stated assumptions, draws on evidence from many places and shows its structure.

## Decision models

A decision model is a set of options. Each option names the situations its trials covered (`appliesTo`, one branch or several), the claims for and against it, the questions no trial has answered, the treatments it needs first (`requiresPrior`) and the options it cannot be combined with (`conflictsWith`). See [decision-schema.ts](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/lib/reasoning/decision-schema.ts#L32-L87).

At this commit OnCo has 77 decision models with 834 options. 93 options are written on more than one situation branch, 359 exclude another option, 47 need an earlier treatment and 267 name an unanswered question. All 76 decision aids OnCo serves are compiled from these models.

The worked example is [`nsclc-stage3-decision`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/reasoning/nsclc-stage3/decision.ts#L9-L90), chemotherapy and radiotherapy for stage III non-small-cell lung cancer, with 11 options. Its aid asks four questions:

1. Can surgery remove the cancer? (No, the team says it is locally advanced and cannot be removed; Yes, it can be removed; Not known yet)
2. Where are you with chemotherapy and radiotherapy? (Planning to have them together; Finished both together, with no growth or spread; Finished one after the other, with no growth or spread; The cancer grew or spread; Not known yet)
3. EGFR or ALK result (EGFR exon 19 deletion or L858R; ALK rearrangement; Tested, neither found; Not tested or not known)
4. PD-L1 tumour proportion score (50% or more; 1% to 49%; Below 1%; Not known yet)

## Eligibility with three answers

Every option comes back as `applies`, `ineligible` or `undetermined`. An undetermined option names the questions that would decide it, and only those, in schema order ([eligibility.ts](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/lib/reasoning/eligibility.ts#L255-L271)).

The page holds the aid's compiled lookup table, built with [`compileLookupTable`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/lib/reasoning/eligibility.ts#L351-L362) over all 240 answer sets (45 distinct results). It agrees with the eligibility program OnCo's own aid page sends to the browser on all 240. The answers never leave the page.

Example, from the press release's scenario: the cancer cannot be removed, chemotherapy and radiotherapy were given together with no growth since, EGFR and ALK were tested and neither found, and there is no PD-L1 report.

- Applies: "Review suitability for durvalumab after definitive chemoradiotherapy" and "Sugemalimab after concurrent or sequential chemoradiotherapy in the Chinese trial".
- Undetermined, depends on the PD-L1 tumour proportion score: "Durvalumab after concurrent platinum chemoradiotherapy within the NICE indication" and "Durvalumab after concurrent chemoradiotherapy below the European tumour staining threshold".
- Ineligible: the other 7 options.

## Safety checks on a plan

Evidence describes what an option did in a trial. Safety gates check a plan against facts about the person.

- A plan check that fired: a synthetic history from OnCo's [test suite](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/lib/reasoning/care-timeline.test.ts#L339-L361) records a doxorubicin course with a cumulative 450 mg/m², then a second course with no recorded dose. `contextSafetyFindings` returns gate `anthracycline-cumulative`, severity `hold`: "Recorded cumulative anthracycline exposure meets the review threshold. Recorded totals include 450 mg/m² doxorubicin-equivalent. Review heart risk and consider an anthracycline-free alternative before giving doxorubicin." The 450 is a floor, because the second course has no dose.
- [`validatePlan`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/lib/reasoning/reasoner.ts#L845-L900) on the stage III model, for durvalumab (`siii-pacific`) and sugemalimab (`siii-gem`) in one plan: invalid, "siii-pacific and siii-gem exclude each other", with an open defeater on each.
- In the browser, a stated history of interstitial lung disease makes the mirror (`safetyAlertsLite`) warn on every option of this model that gives durvalumab or sugemalimab (`ild-checkpoint`) or osimertinib (`ild-labelled`).

Where each check runs:

- In the browser: gates on stated facts (44 gate ids in the lists the mirror screens), on OnCo's /reasoning/ page.
- Mirrored but not wired: measured values such as a typed cumulative dose. The mirror accepts them; no page passes them yet ([ReasoningWorkbench.tsx line 370](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/components/ReasoningWorkbench.tsx#L370)).
- Plan checks only: adding up a care history, conflicts and prerequisites across a plan, and drug interactions from the interaction corpus.
- The decision aids at /tools/ do not run safety gates.

## Local guidance and labels

PACIFIC enrolled people whatever their PD-L1 level. Europe and England set a threshold of 1% of tumour cells; a guideline records US approval without one. The trial result does not change. What is available locally does. These are OnCo StatementRecords, each identified by the SHA-256 of its normalised text:

- NICE TA798 (UK appraisal, checked 2026-12-11, `7270c819484f859d401cf51e4c1eb7c99027c7c5554435edf5cc568906ac9707`): "on 1% or more of cells and whose disease has not progressed after platinum-based chemoradiation, only if: they have had concurrent platinum-based chemoradiation". [Source](https://www.nice.org.uk/guidance/ta798/chapter/1-Recommendations).
- EMA Imfinzi EPAR (EU label, checked 2026-12-12, `af7b6d731676e5d19b70eeb75af7d680673c2eaf0f3b068f0a9a05211bd101a7`): "whose tumours express PD-L1 on ≥ 1% of tumour cells and whose disease has not progressed following platinum based chemoradiation therapy". [Source](https://www.ema.europa.eu/en/medicines/human/EPAR/imfinzi).
- NICE NG122 recommendation 1.6.18 (UK guideline, checked 2026-12-11, `3a0e9d366eb72d469c8fdb045f414e75d2bf95101791825bd87fdcaa94c788f9`): "Durvalumab is recommended as an option for treating locally advanced unresectable NSCLC with PD-L1 expression on 1% or more of tumour cells if disease has not progressed after concurrent platinum-based chemoradiotherapy." [Source](https://www.nice.org.uk/guidance/ng122/chapter/Management).
- Pan-Asian adapted ESMO guideline, recommendation 5f (checked 2026-12-11, `dea5b9f8c92f2de1cb9cab39a47e8fde013aed50cbaed92fc99028df0673edfd`): "Durvalumab consolidation for 1 year (initiated within 42 days after the end of CRT) is recommended after concurrent CRT in patients with EGFR wild-type, stage III NSCLC without disease progression [I, A; ESMO-MCBS v2.0 score: 4; FDA approved, EMA approved for PD-L1 TC ≥1%]." [Source](https://pmc.ncbi.nlm.nih.gov/articles/PMC13839690/).

The defeater `siii-ema` records the gap: "The European indication requires tumour staining on at least one percent of cells, although PACIFIC enrolled people regardless of staining."

The TA798 text still appeared word for word on NICE's page on 18 December 2026. No aid card cites TA798 yet: the PACIFIC card rests on NG122 recommendation 1.6.18, which sets the same threshold.

## What your team still needs to check

The page builds a list from the answers: each missing result and the options it decides, a safety question if one was flagged, and the aid's own questions:

1. Can surgery remove my cancer? Who has reviewed my scans?
2. How do my EGFR, ALK and PD-L1 results affect treatment after radiotherapy?
3. What symptoms of lung inflammation should I report, and whom should I call?

## Built and not yet built

OnCo's [vision press release](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/VISION-PRESS-RELEASE.md#L37-L62) describes an end state. Checked against the code at this commit:

- Built: decision models as data; three-valued eligibility with the fewest deciding questions; 76 compiled aids that run in the browser; safety gates for stated facts in the browser and for histories and plans in the engine; 4,087 StatementRecords with check dates and hashes, deduplicated from 5,438 quotations.
- Still the vision: choosing a country on a card to see the local answer (no aid has a country picker); a PACIFIC card quoting the subgroup report on how PD-L1 samples were collected (that sentence is not in the corpus); local appraisals such as TA798 feeding aid cards directly.

## How each number was computed

Every number here comes from the pinned snapshot, `apps/app/src/pages/claims-decisions-snapshot.json` in the [Oncobase repository](https://github.com/jasonLaster/oncobase). Each was computed by `npx tsx scripts/_claims/build-decisions-snapshot.ts`, run in a detached OnCo worktree at 33085788ae81cb294c227434490a7b5d82313398; the script is saved in `apps/app/docs/claims-decisions-snapshot.md`.

| Value | Figure | Expression |
| ---: | --- | --- |
| 77 | decision models | `decisionModels.length` |
| 834 | options across all models | `decisionModels.flatMap(m => m.options).length` |
| 93 | options written on more than one situation branch | `options.filter(o => optionSituations(o).length > 1).length` |
| 359 | options that name an option they cannot be combined with | `options.filter(o => o.conflictsWith.length).length` |
| 47 | options with a prerequisite treatment | `options.filter(o => o.requiresPrior.length || o.requiresPriorClass).length` |
| 267 | options that cite an open question no trial has answered | `options.filter(o => o.uncertainties.length).length` |
| 76 | decision aids served, all compiled from decision models | `DECISION_TOOLS.length and DECISION_TOOLS.filter(isCompiledTool).length` |
| 240 | complete answer sets in the stage III lung aid | `answerSpace(toolById('nsclc-stage3-decision'))` |
| 45 | distinct ordered results in its compiled table | `distinct rows of compileLookupTable(keys, tool.decide) with statuses` |
| 0 | answer sets where the table and OnCo's browser program disagree | `decideClient(clientTool(tool), a) compared with the table for every a` |
| 1,635 | bytes of the eligibility program OnCo sends for this aid | `JSON.stringify(clientTool(tool).logic).length` |
| 44 | gate ids in the stated-fact lists the browser mirror screens | `ids of SAFETY_GATES_LITE, HEPATIC_FITNESS_GATES, SCREEN_GATES_LITE, STATED_CYP3A4_LITE, FITNESS_GATES` |
| 4,087 | StatementRecords, each identified by the SHA-256 of its text | `buildStatementRegistry(argumentGraph(), DECISION_TOOLS).records.length` |
| 5,438 | quotations those records deduplicate | `registry.quoteCounts.total` |
