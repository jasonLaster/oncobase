# Claims engine: where the claims meet your options

[Open the interactive page](https://oncobase.io/claims/decisions). This is its text version. It uses OnCo at commit [`49af03d02`](https://github.com/jasonLaster/OnCo/tree/49af03d02432be8b8d74f305b08f19ea49f93534) and OnCo Explorer edition 23, public trial, guideline and regulatory records only. It does not read patient records, give medical advice or recommend treatment.

OnCo translates the closest published trials into claims about your situation: who was studied, what was measured, and what has to be assumed to carry the result over to you. A decision model puts those claims under each option your team might offer.

## A real decision aid

OnCo's stage III non-small-cell lung cancer model ([decision.ts](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/nsclc-stage3/decision.ts#L9-L90), [in the Explorer](https://onco.jlast.io/slices/nsclc-stage3)) has 11 options. [Its aid](https://onco.jlast.io/tools/nsclc-stage3-decision/) asks four questions:

1. Can surgery remove the cancer? (No, the team says it is locally advanced and cannot be removed; Yes, it can be removed; Not known yet)
2. Where are you with chemotherapy and radiotherapy? (Planning to have them together; Finished both together, with no growth or spread; Finished one after the other, with no growth or spread; The cancer grew or spread; Not known yet)
3. EGFR or ALK result (EGFR exon 19 deletion or L858R; ALK rearrangement; Tested, neither found; Not tested or not known)
4. PD-L1 tumour proportion score (50% or more; 1% to 49%; Below 1%; Not known yet)

The page holds the aid's compiled table: all 240 answer sets in 45 distinct results, agreeing with OnCo's own aid on every one. Answers never leave the page. A box for a history of interstitial lung disease or pneumonitis adds a safety review to the options it affects.

Example: the cancer cannot be removed, chemotherapy and radiotherapy were given together with no growth since, EGFR and ALK were tested and neither found, and there is no PD-L1 report.

- Applies: "Review suitability for durvalumab after definitive chemoradiotherapy" and "Sugemalimab after concurrent or sequential chemoradiotherapy in the Chinese trial".
- Waiting on the PD-L1 tumour proportion score: "Durvalumab after concurrent platinum chemoradiotherapy within the NICE indication" and "Durvalumab after concurrent chemoradiotherapy below the European tumour staining threshold".
- Does not apply: the other 7 options.

Questions for your team, built from the answers:

1. What is my PD-L1 tumour proportion score? It decides 2 options.
2. Can surgery remove my cancer? Who has reviewed my scans?
3. How do my EGFR, ALK and PD-L1 results affect treatment after radiotherapy?
4. What symptoms of lung inflammation should I report, and whom should I call?

## How an option is decided

Each option carries the situations its trials enrolled, the claims for and against it, and the options it cannot be combined with ([eligibility.ts](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/eligibility.ts#L255-L271), [compileLookupTable](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/eligibility.ts#L351-L362)).

| Result | Rule | Example |
| --- | --- | --- |
| Applies | One of the option's situations matches everything you answered. | `siii-pacific` with PD-L1 at 1% or more |
| Waiting on an answer | Nothing contradicts it, but a question that decides it is unanswered. Only questions that could change the result are named. | `siii-pacific` while PD-L1 is unknown |
| Does not apply | Every situation it was studied in contradicts an answer. | `siii-laura` without an EGFR mutation |

`siii-pacific` applies to the situation `nice`: stage III, locally advanced, stable after concurrent chemoradiotherapy, no EGFR or ALK alteration, PD-L1 on 1% or more of tumour cells. It conflicts with `siii-gem`.

## Safety checks

The trials say what an option did. Safety checks ask whether it can be given to you, given what has happened before.

| Check | What it found | Runs in |
| --- | --- | --- |
| Lung inflammation before immunotherapy or osimertinib | Flags 6 of the 11 options. | This page and OnCo's [reasoning page](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/components/ReasoningWorkbench.tsx#L372) |
| Options that cannot be combined | Plan rejected: siii-pacific and siii-gem exclude each other. | OnCo's plan checks ([validatePlan](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/reasoner.ts#L845-L900)) |
| Lifetime anthracycline dose | Hold on a second doxorubicin course: 450 mg/m² already recorded, a floor because one course has no dose. From a synthetic history in OnCo's [tests](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/care-timeline.test.ts#L339-L361). | OnCo's plan checks |

44 checks on stated facts run in the browser. Checks over a whole care history or plan run only in OnCo's engine. The decision aids on onco.jlast.io do not run safety checks yet.

## Same trial, different local answer

PACIFIC enrolled people whatever their PD-L1 level. England and Europe limit durvalumab to tumours with PD-L1 on at least 1% of cells. A guideline records US approval without that limit. Each source is stored word for word, with the date it was checked and the SHA-256 of its text.

- [NICE TA798](https://www.nice.org.uk/guidance/ta798/chapter/1-Recommendations) (appraisal, checked 2026-12-11, `7270c819484f859d401cf51e4c1eb7c99027c7c5554435edf5cc568906ac9707`): "on 1% or more of cells and whose disease has not progressed after platinum-based chemoradiation, only if: they have had concurrent platinum-based chemoradiation"
- [EMA Imfinzi, EPAR](https://www.ema.europa.eu/en/medicines/human/EPAR/imfinzi) (regulatory label, checked 2026-12-12, `af7b6d731676e5d19b70eeb75af7d680673c2eaf0f3b068f0a9a05211bd101a7`): "whose tumours express PD-L1 on ≥ 1% of tumour cells and whose disease has not progressed following platinum based chemoradiation therapy"
- [NICE NG122, recommendation 1.6.18](https://www.nice.org.uk/guidance/ng122/chapter/Management) (guideline, checked 2026-12-11, `3a0e9d366eb72d469c8fdb045f414e75d2bf95101791825bd87fdcaa94c788f9`): "Durvalumab is recommended as an option for treating locally advanced unresectable NSCLC with PD-L1 expression on 1% or more of tumour cells if disease has not progressed after concurrent platinum-based chemoradiotherapy."
- [Pan-Asian adapted ESMO guideline, ESMO Open 2026, recommendation 5f](https://pmc.ncbi.nlm.nih.gov/articles/PMC13839690/) (guideline, checked 2026-12-11, `dea5b9f8c92f2de1cb9cab39a47e8fde013aed50cbaed92fc99028df0673edfd`): "Durvalumab consolidation for 1 year (initiated within 42 days after the end of CRT) is recommended after concurrent CRT in patients with EGFR wild-type, stage III NSCLC without disease progression [I, A; ESMO-MCBS v2.0 score: 4; FDA approved, EMA approved for PD-L1 TC ≥1%]."

Answering "Below 1%" makes the NICE option give way to "Durvalumab after concurrent chemoradiotherapy below the European tumour staining threshold". No option cites TA798 yet (`nice-ta798-2022-06-22`); the PACIFIC option rests on NICE NG122, which sets the same limit. The EMA site refused our automated check, so its date is OnCo's.

## What works today

Checked against OnCo's [vision press release](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/VISION-PRESS-RELEASE.md#L37-L62).

- Built: [77 decision models](https://onco.jlast.io/slices) with 834 options.
- Built: [this model's slice](https://onco.jlast.io/slices/nsclc-stage3), 139 claims and 16 open challenges (126 in all) in Explorer edition 23.
- Built: [76 decision aids](https://onco.jlast.io/tools/), all compiled from models, running in the browser.
- Built: [4,088 quoted statements](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/statements.ts#L38) with check dates and hashes, from 5,439 quotations.
- Not yet: choosing a country on an option to see the local answer.
- Not yet: local appraisals such as TA798 feeding options directly.
- Not yet: a PACIFIC option quoting the report on how PD-L1 samples were collected. That sentence is not in the corpus.

## How each number was computed

Every number here comes from `apps/app/src/pages/claims-decisions-snapshot.json` in the [Oncobase repository](https://github.com/jasonLaster/oncobase). The `figures` were computed by `npx tsx scripts/_claims/build-decisions-snapshot.ts` in a detached OnCo worktree at 49af03d02432be8b8d74f305b08f19ea49f93534; the script is saved in `apps/app/docs/claims-decisions-snapshot.md`. The `explorer` block is the `nsclc-stage3` row of `stats.slices` from one `explorer:overview` query to OnCo Explorer edition 23 (data commit 6d316a602).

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
| 4,088 | StatementRecords, each identified by the SHA-256 of its text | `buildStatementRegistry(argumentGraph(), DECISION_TOOLS).records.length` |
| 5,439 | quotations those records deduplicate | `registry.quoteCounts.total` |
