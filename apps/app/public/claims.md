# Oncobase Claims engine

[Explore the graph](https://oncobase.io/claims) or [read the technical walkthrough](https://oncobase.io/claims/how-it-works).

This public example illustrates [OnCo’s argument graph](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/docs/REASONING.md). It uses selected records and runs locally. It does not read patient records, make treatment recommendations or expose an engine API.

## Choose a worked example

- [Capecitabine](https://oncobase.io/claims) compares two outcomes across three trials.
- [Olaparib](https://oncobase.io/claims?example=olaparib) follows [OlympiA](https://pmc.ncbi.nlm.nih.gov/articles/PMC13729705/#F2) from a full-trial estimate to two overlapping subgroups.
- [Carboplatin](https://oncobase.io/claims?example=carboplatin) shows which drug changes between [BrighTNess](https://pubmed.ncbi.nlm.nih.gov/35093516/) treatment arms and which comparisons share controls.

## Capecitabine across three trials

Switch between overall survival and disease-free survival. The graph and forest plot show the same results. The JSON view gives each result, its population binding and the direction OnCo assigned to the evidence line. OnCo’s authors assign these labels. They do not indicate statistical significance.

- [SYSUCC-001](https://pubmed.ncbi.nlm.nih.gov/41308674/) reports a post-hoc 10-year analysis in a broader population. The overall survival interval includes no difference.
- [GEICAM/CIBOMA](https://pmc.ncbi.nlm.nih.gov/articles/PMC6968797/) contributes both the full trial and an overlapping preoperative subgroup for disease-free survival. The graph identifies the subgroup separately. It belongs to the same trial.
- Open Certainty to review the [rule-based grading method](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/lib/reasoning/reasoner.ts#L119-L139). It records concerns about bias, applicability and conflicting findings for each of these claims. The grades and impact reports are saved outputs from this revision.

## Follow one evidence line

- [CREATE-X, Masuda et al.](https://pubmed.ncbi.nlm.nih.gov/28564564/) compared postsurgical treatment with and without capecitabine. The triple-negative subgroup had a hazard ratio for death of 0.52 (95% confidence interval 0.30–0.90). The abstract does not state whether the subgroup analysis was prespecified.
- Result `create-x-os-hr-tnbc` stores the estimate. A binding records the population, intervention, comparator and endpoint.
- [The effect claim](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L38-L55) cites the result with direction `supports` and inference `randomized-subgroup`. Other lines can dispute the same claim.
- [The translation](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L146-L166) names a separate assumption. Applying this estimate after pembrolizumab requires the relative effect to carry over. CREATE-X did not test that question.

## Validation and impact

[OnCo checks](https://github.com/jasonLaster/OnCo/blob/eb561b1d292373f91816adaddb9e9fc5454b40b5/src/lib/reasoning/gates.test.ts) include unresolved IDs, circular premises, unsupported numbers and claims that rely entirely on superseded results. Reviewers must explain differences in applicability. Passing a structural check cannot establish clinical validity.

In the linked OnCo revision, run `npx tsx scripts/reasoning/report.ts --impact create-x-os-hr-tnbc` to trace claims, dependent claims, decision cards and other records affected by a change.
