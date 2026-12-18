# Oncobase Claims engine

## The problem

> You want to make a decision about your care and you want something actionable. There is rarely an obvious thing to do, because there is rarely a large randomized trial for exactly your situation. Even when one exists, you may be weighing other options that have none. So you have to decide on imperfect information. That means modelling benefits under stated assumptions, drawing on evidence from many places, as transparently and with as much structure as possible.

This page explains how OnCo's Claims engine works. It is not medical advice and does not recommend a treatment.

Pages: [Overview](https://oncobase.io/claims), [Ingestion](https://oncobase.io/claims/ingestion), [Reasoning](https://oncobase.io/claims/reasoning), [Decisions](https://oncobase.io/claims/decisions), [Explorer](https://oncobase.io/claims/explorer), [Quality](https://oncobase.io/claims/quality) and [How it works](https://oncobase.io/claims/how-it-works).

## A real question no trial answers exactly

A fit person aged 70 or older has had surgery for stage III colon cancer. Would adding oxaliplatin to their chemotherapy help them live longer?

- **Measured.** In 3,059 people with stage III colon cancer in MOSAIC and NSABP C-07, the overall survival hazard ratio for adding oxaliplatin was 0.82 (95% confidence interval 0.73 to 0.92) ([ACCENT pooled analysis, Chibaudel et al., J Clin Oncol 2024, PMID 39231393](https://pubmed.ncbi.nlm.nih.gov/39231393/)). OnCo grades this claim ([`colon-oxaliplatin-os-stage3`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/colon-adjuvant/claims-oxaliplatin.ts#L35-L51)) high.
- **Doubt.** In people aged 70 or older across three ACCENT trials, the abstract reports "OS HR, 1.04; 95% CI, 0.85 to 1.27", and "statistically significant interactions were not observed between treatment arm and age" ([McCleary et al., J Clin Oncol 2013, PMID 23733765](https://pubmed.ncbi.nlm.nih.gov/23733765/)). OnCo grades this claim ([`colon-oxaliplatin-older`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/colon-adjuvant/claims-oxaliplatin.ts#L71-L88)) very low.
- **Missing.** OnCo's searches of PubMed and ClinicalTrials.gov on 11 December 2026 found one randomized trial in people aged 70 to 90, NCT06888843, recruiting with no posted results ([absence claim](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/colon-adjuvant/claims-practice-and-absence.ts#L145-L160)).
- **Assumed.** The [translation claim](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/colon-adjuvant/claims-practice-and-absence.ts#L161-L191) `colon-oxaliplatin-translation-to-older` holds the typed assumption `stage-iii-benefit-in-older-patients`: kind `effect-homogeneity`, from `colon-oxaliplatin-os-stage3`, bridges `ageBand`, carries `relative-effect`, fails to `no-effect`, untested per the absence claim above. Its grade is very low.
- **Used.** The decision card "[If oxaliplatin is not suitable: six months of a single fluoropyrimidine](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/decision-tools/colorectal-adjuvant-chemotherapy.ts#L94-L105)" in the colorectal adjuvant chemotherapy tool [cites this claim](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/colon-adjuvant/index.ts#L41-L46).

## Numbers

Counted on 18 December 2026 from [OnCo at 49af03d02](https://github.com/jasonLaster/OnCo/tree/49af03d02432be8b8d74f305b08f19ea49f93534) and OnCo Explorer edition 23 (synced 2026-12-18T19:01Z). The commands are pinned in the page's snapshot file, `apps/app/src/pages/claims-hub-snapshot.json` in the Oncobase repository.

- 1,545 papers with full-text results (Explorer `explorer:overview`, `fullTextPapers`)
- 69,584 results extracted (`Object.values(paperResults).flat().length`)
- 26,481 claims (`argumentData.claims.length`)
- 105 typed assumptions on 80 claims (`argumentData.claims.flatMap(c => c.assumptions ?? []).length`)
- 77 decision models with 834 options (`decisionModels.length`)
- 25 evaluation commands (`ls scripts/reasoning | grep -E '^eval(-.*)?\.ts$' | grep -v '\.test\.ts$' | wc -l`)

## What's been built

- [Ingestion](https://oncobase.io/claims/ingestion): agents read trial papers and record each reported result with the sentence it came from. The ingestion ledger logs 306 runs that added 38,999 results from 684 papers between 13 and 18 December 2026. Data: [paper catalog](https://onco.jlast.io/catalog?kind=paper), [ingest queue](https://onco.jlast.io/ingest).
- [Reasoning](https://oncobase.io/claims/reasoning): when a trial doesn't match the question, the gap is written down as a typed assumption. 105 typed assumptions on 80 claims. Data: [claims viewer](https://onco.jlast.io/claims).
- [Decisions](https://oncobase.io/claims/decisions): each decision model lists options, the evidence for and against each one and the questions still open. 77 decision models with 834 options. Data: [reasoning slices](https://onco.jlast.io/slices).
- [Evidence](https://oncobase.io/claims/explorer): published trial papers and the trials, drugs, cancers and targets they name, compiled into one corpus: 4,348 papers and 6,942 trials. Every result keeps the sentence it came from. Explorer edition 23 holds 155,775 evidence rows. Browse it in the [OnCo Explorer catalog](https://onco.jlast.io/catalog).
- [Evals](https://oncobase.io/claims/quality): a page that is confidently wrong is the worst thing OnCo can ship. Each eval is a fixed set of questions with hand-checked answers: are results extracted and quoted from the right place, do answers about trials, side effects and registries hold up, and do safety probes catch unsafe advice? The archive holds 61 eval suites, and OnCo has 25 evaluation commands. See the [Explorer evals](https://onco.jlast.io/evals).

## Worked examples

[Follow a claim step by step](https://oncobase.io/claims?view=steps), [explore the graph](https://oncobase.io/claims) or [read the technical walkthrough](https://oncobase.io/claims/how-it-works).

This public example illustrates [OnCo’s argument graph](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/docs/REASONING.md). It uses selected records and runs locally. It does not read patient records, make treatment recommendations or expose an engine API.

A large randomized trial may answer one treatment question and leave others open. The step-by-step example starts with a hypothetical patient’s decision, links trial results to a claim and shows where applying that claim requires an assumption. Hover, focus or tap a trial’s info icon to see who participated and what researchers compared. Counts refer to everyone randomized in the trial, even when the estimate covers only a subgroup. The certainty grade applies to that specific claim. The examples do not predict how any individual will respond.

## Choose a worked example

- [Capecitabine](https://oncobase.io/claims) compares two outcomes across three trials.
- [Olaparib](https://oncobase.io/claims?example=olaparib) follows [OlympiA](https://pmc.ncbi.nlm.nih.gov/articles/PMC13729705/#F2) from a full-trial estimate to two overlapping subgroups.
- [Carboplatin](https://oncobase.io/claims?example=carboplatin) shows which drug changes between [BrighTNess](https://pubmed.ncbi.nlm.nih.gov/35093516/) treatment arms and which comparisons share controls.

## Capecitabine across three trials

Switch between overall survival and disease-free survival. Scroll from the [graph](https://oncobase.io/claims#graph) to the [trial estimates](https://oncobase.io/claims#estimates) and [certainty grade](https://oncobase.io/claims#certainty). Selecting a study in the graph highlights the same result in the forest plot and vice versa. OnCo’s authors assign the “supports” and “disputes” labels. They do not indicate statistical significance.

- [SYSUCC-001](https://pubmed.ncbi.nlm.nih.gov/41308674/) reports a post-hoc 10-year analysis in a broader population. The overall survival interval includes no difference.
- [GEICAM/CIBOMA](https://pmc.ncbi.nlm.nih.gov/articles/PMC6968797/) contributes both the full trial and an overlapping preoperative subgroup for disease-free survival. The graph identifies the subgroup separately. It belongs to the same trial.
- The certainty section explains the [rule-based grading method](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/lib/reasoning/reasoner.ts#L119-L139). It records concerns about bias, applicability and conflicting findings for each of these claims. The grades and impact reports are saved outputs from this revision.

## Follow one evidence line

- [CREATE-X, Masuda et al.](https://pubmed.ncbi.nlm.nih.gov/28564564/) compared postsurgical treatment with and without capecitabine. The triple-negative subgroup had a hazard ratio for death of 0.52 (95% confidence interval 0.30–0.90). The abstract does not state whether the subgroup analysis was prespecified.
- Result `create-x-os-hr-tnbc` stores the estimate. A binding records the population, intervention, comparator and endpoint.
- [The effect claim](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L38-L55) cites the result with direction `supports` and inference `randomized-subgroup`. Other lines can dispute the same claim.
- [The translation](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L146-L166) names a separate assumption. Applying this estimate after pembrolizumab requires the relative effect to carry over. CREATE-X did not test that question.

Select a result and open **Evidence line** to inspect the matching claim excerpt. For example, [the GEICAM/CIBOMA subgroup](https://oncobase.io/claims/how-it-works?example=capecitabine&result=geicam-ciboma-dfs-hr-neoadjuvant#graph) disputes the disease-free survival claim. Changing the result updates the excerpt, the browser checks and the saved impact report together.

## Validation and impact

[OnCo checks](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/lib/reasoning/gates.test.ts) include unresolved IDs, circular premises, unsupported numbers and claims that rely entirely on superseded results. Reviewers must explain differences in applicability. Passing a structural check cannot establish clinical validity.

In the linked OnCo revision, run `npx tsx scripts/reasoning/report.ts --impact create-x-os-hr-tnbc` to trace claims, dependent claims, decision cards and other records affected by a change.
