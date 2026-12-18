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

## How an aid is compiled

No aid is written by hand. OnCo's [decision compiler](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/decision-compiler.ts#L697) builds every aid from a decision model, so the cards are the model's options and nothing is reworded ([documentation](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/COMPILER.md)).

| Step | What the compiler does | This aid |
| --- | --- | --- |
| Questions | The dimensions on which the options differ become questions. A short config words them; a dimension left unasked must be named. | 4 questions ([config](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/compiled-decision-tools.ts#L2427-L2469)) |
| Cards | Each card is one option of the model, quoting its cited sources' own words; the kernel's eligibility rule picks which show. A quote not in the source fails the build. | 11 cards, 31 quotations |
| Proof | Each card needs a witness, one set of answers that shows it, found by guided search within 2,000,000 steps. 64 checks stop the build if a slice drifts from its aid. | PACIFIC: no, together, neither, high |
| Browser | The page gets an eligibility program as JSON and never loads the graph. | 1,635 bytes |

`siii-pacific` applies to the situation `nice`: locally advanced, stable after concurrent chemoradiotherapy, no EGFR or ALK alteration, PD-L1 on 1% or more of tumour cells. In the browser's program its row has one character per answer (m inside, d contradicts, o open): surgery `mdo` (no, yes, unknown); treatment `dmddo` (planning, together, separate, progressed, unknown); driver `ddmo` (egfr, alk, neither, unknown); pdl1 `mmdo` (high, mid, negative, unknown).

All 76 served aids are compiled: 943 cards, 2,571 quotations and 378 questions. The largest has 2,488,320 combinations of answers. Counted at OnCo 49af03d02; the compiler's documentation reports the same counts at 056486323.

## Safety checks

Trials say what an option did. Safety checks ask whether it can be given to you now, and hold it for review if not.

| Check | What it found | Runs in |
| --- | --- | --- |
| Lung inflammation before immunotherapy or osimertinib | Flags 6 of the 11 options. | This page and OnCo's [reasoning page](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/components/ReasoningWorkbench.tsx#L372) |
| Options that cannot be combined | Plan rejected: siii-pacific and siii-gem exclude each other. | OnCo's plan checks ([validatePlan](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/reasoner.ts#L845-L900)) |
| Lifetime anthracycline dose | Hold on a second doxorubicin course: 450 mg/m² already recorded, a floor because one course has no dose. From a synthetic history in OnCo's [tests](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/care-timeline.test.ts#L339-L361). | OnCo's plan checks |

44 checks on stated facts run in the browser; whole histories and plans are checked only in OnCo's engine. OnCo has also compiled 198 safety rules as data, but the board still runs the coded checks, and the aids run none yet.

## Same trial, different local answer

PACIFIC enrolled people whatever their PD-L1 level. England and Europe limit durvalumab to tumours with PD-L1 on at least 1% of cells. A guideline records US approval without that limit. Each source is stored word for word with its check date and SHA-256.

- [NICE TA798](https://www.nice.org.uk/guidance/ta798/chapter/1-Recommendations) (appraisal, checked 2026-12-11, `7270c819484f859d401cf51e4c1eb7c99027c7c5554435edf5cc568906ac9707`): "on 1% or more of cells and whose disease has not progressed after platinum-based chemoradiation, only if: they have had concurrent platinum-based chemoradiation"
- [EMA Imfinzi, EPAR](https://www.ema.europa.eu/en/medicines/human/EPAR/imfinzi) (regulatory label, checked 2026-12-12, `af7b6d731676e5d19b70eeb75af7d680673c2eaf0f3b068f0a9a05211bd101a7`): "whose tumours express PD-L1 on ≥ 1% of tumour cells and whose disease has not progressed following platinum based chemoradiation therapy"
- [NICE NG122, recommendation 1.6.18](https://www.nice.org.uk/guidance/ng122/chapter/Management) (guideline, checked 2026-12-11, `3a0e9d366eb72d469c8fdb045f414e75d2bf95101791825bd87fdcaa94c788f9`): "Durvalumab is recommended as an option for treating locally advanced unresectable NSCLC with PD-L1 expression on 1% or more of tumour cells if disease has not progressed after concurrent platinum-based chemoradiotherapy."
- [Pan-Asian adapted ESMO guideline, ESMO Open 2026, recommendation 5f](https://pmc.ncbi.nlm.nih.gov/articles/PMC13839690/) (guideline, checked 2026-12-11, `dea5b9f8c92f2de1cb9cab39a47e8fde013aed50cbaed92fc99028df0673edfd`): "Durvalumab consolidation for 1 year (initiated within 42 days after the end of CRT) is recommended after concurrent CRT in patients with EGFR wild-type, stage III NSCLC without disease progression [I, A; ESMO-MCBS v2.0 score: 4; FDA approved, EMA approved for PD-L1 TC ≥1%]."

Answering "Below 1%" makes the NICE option give way to "Durvalumab after concurrent chemoradiotherapy below the European tumour staining threshold". No option cites TA798 yet (`nice-ta798-2022-06-22`); the PACIFIC option rests on NICE NG122, which sets the same limit. The EMA site refused our automated check, so its date is OnCo's.

## What works today

Checked against OnCo's [vision press release](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/VISION-PRESS-RELEASE.md#L37-L62).

- Built: [77 decision models](https://onco.jlast.io/slices) with 834 options.
- Built: [this model's slice](https://onco.jlast.io/slices/nsclc-stage3), 139 claims and 16 open challenges (126 in all) in Explorer edition 23.
- Built: [4,088 quoted statements](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/statements.ts#L38) with check dates and hashes, from 5,439 quotations.
- Not yet: choosing a country on an option to see the local answer.
- Not yet: local appraisals such as TA798 feeding options directly.
- Not yet: a PACIFIC option quoting the report on how PD-L1 samples were collected. That sentence is not in the corpus.

## How each number was computed

Every number here comes from `apps/app/src/pages/claims-decisions-snapshot.json` in the [Oncobase repository](https://github.com/jasonLaster/oncobase). The `figures` were computed by `npx tsx scripts/_claims/build-decisions-snapshot.ts` in a detached OnCo worktree at 49af03d02432be8b8d74f305b08f19ea49f93534; the script is saved in `apps/app/docs/claims-decisions-snapshot.md`. The `explorer` block is the `nsclc-stage3` row of `stats.slices` from one `explorer:overview` query to OnCo Explorer edition 23 (data commit 6d316a602).

Here `compiled` is `DECISION_TOOLS.filter(isCompiledTool)`, as in the compiler block of OnCo's documented graph count.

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
| 943 | cards across the compiled aids | `compiled.reduce((n, t) => n + t.cards.length, 0)` |
| 2,571 | quotations on those cards | `compiled.reduce((n, t) => n + t.cards.reduce((k, c) => k + c.quotes.length, 0), 0)` |
| 378 | questions across the compiled aids | `compiled.reduce((n, t) => n + t.inputs.length, 0)` |
| 2,488,320 | combinations of answers in the largest aid | `Math.max(...compiled.map(t => t.compiled.space))` |
| 64 | compile-time throw sites in decision-compiler.ts | `grep -c 'throw new Error' src/lib/reasoning/decision-compiler.ts` |
| 2,000,000 | steps allowed to the witness search | `SEARCH_BUDGET` in decision-compiler.ts |
| 198 | compiled safety rules, not yet run by the board | `compileSafetyRulePack(boardSafetySource(g)).rules.length` |
| 31 | quotations on the stage III lung aid's cards | `tool.cards.reduce((k, c) => k + c.quotes.length, 0)` |
