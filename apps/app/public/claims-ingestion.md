# Every result, quoted from the paper

[Ingestion](https://oncobase.io/claims/ingestion) · [Claims engine](https://oncobase.io/claims) · [Reasoning](https://oncobase.io/claims/reasoning)

There is rarely a trial of people exactly like you, so OnCo translates the closest ones. That needs every result stored with who was studied, what was measured and the sentence it is printed in.

| Count | Where it lives |
| --- | --- |
| 1,545 papers with full-text results | [Explorer paper catalog](https://onco.jlast.io/catalog?kind=paper) |
| 69,584 results, each stored with its source sentence | [Explorer paper catalog](https://onco.jlast.io/catalog?kind=paper) |
| 306 logged worker runs over 684 papers | [Explorer ingest queue](https://onco.jlast.io/ingest) |

Counted from [OnCo at 49af03d02](https://github.com/jasonLaster/OnCo/tree/49af03d02432be8b8d74f305b08f19ea49f93534) and Explorer edition 23 on 2026-12-18, the same pin as the [overview](https://oncobase.io/claims.md).

## One paper, five steps

Tosoian JJ, Zhang Y, Xiao L, et al. [Development and Validation of an 18-Gene Urine Test for High-Grade Prostate Cancer](https://doi.org/10.1001/jamaoncol.2024.0455). *JAMA Oncology*, 2024. PubMed [38635241](https://pubmed.ncbi.nlm.nih.gov/38635241/), full text [PMC11190811](https://pmc.ncbi.nlm.nih.gov/articles/PMC11190811/). Can a urine test find cancers worth treating better than a PSA blood test?

| Step | What happens | For this paper | Source |
| --- | --- | --- | --- |
| 1. Select | A planner assigns a worker only papers whose full text PubMed Central can serve, skipping any already covered or taken. | Wave 2026-12-w81, pool 453. The assignment pins the base commit and hashes the article XML: 2 tables, 5 supplementary files. | [ledger.jsonl L1088–1091](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/ingestion/ledger.jsonl#L1088-L1091), [planner](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/scripts/reasoning/ingestion-ledger.ts#L141-L190) |
| 2. Read | The worker reads the article and supplements through their text layer. A number inside an image is a lead, never evidence. | 95 of its 159 quoted passages sit in the supplement PDF. | [Supplement rules](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/INGESTION-WORKFLOW.md#L154-L163) |
| 3. Extract | Each finding becomes one typed PaperResult: who, what was measured, how, how sure, and the source sentence. | 135 results: 119 test accuracy, 10 model discrimination, 6 percentages. 3 keep a second value where the paper contradicts itself. | [Result file](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json), [schema](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/paper-result.ts#L934-L979) |
| 4. Verify | A separate program fetches the sources itself and must find every quote, character for character. | 159 of 159 found: 16 in the text, 48 in tables, 95 in the supplement. 0 not found. | [Verifier](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/scripts/reasoning/verify-fulltext-spans.ts#L255-L270) |
| 5. Audit | A later wave rereads the sources and corrects or adds results. | Audit Wave 81 added two cross-validated results printed only in a supplement footnote. | [Commit a4907b61e](https://github.com/jasonLaster/OnCo/commit/a4907b61e32094b4fcb03878aa89af23b9364bf5) |

## What translation reads from one result

The headline result, the MPS2 without prostate volume score ([record, lines 165–200](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json#L165-L200)).

| Field | This result | Why translation needs it |
| --- | --- | --- |
| Who was studied (`evaluationPopulation`, `n`) | 743 men referred for prostate biopsy in an external validation cohort (813 enrolled; the test ran on 743). | Your situation is compared with this group. Each difference becomes an assumption the claim must state. |
| What was measured (`predictionTask`, `auroc`, `confidenceInterval`) | Finding grade group 2 or higher cancer on biopsy: area under the curve 0.81 (95% CI 76.9 to 84.6, on the paper's percentage scale). | A claim can only carry over the outcome the study measured, on the scale it was printed. |
| How it was tested (`validation`, `development`) | External validation: the model was fixed first and not tuned on these men. | A result tested on new people carries further than one fitted to the same data. |
| Where it is printed (`source.location`, `source.text`) | Results, Overall Study Population, quoted word for word. | Anyone can open the paper and find the number. |

## Change one digit and the check fails

Supplement 1, eTable 11 footnote, PDF page 13:

> The AUC of the cross validated models differed by 1% for MPS2 (0.802 vs. 0.792) and 0.1% for MPS2+ (0.821 vs. 0.822).

`fulltext-digest.ts --supplement --check` reports a match on jamaoncol-e240455-s001.pdf page 13, and the verifier records it as `matched-supplement`. With 0.802 changed to 0.803 it prints `NO MATCH`, and the result stays a lead. The verifier collapses runs of spaces and line breaks; every digit, sign and its order must match. Both runs were made on 2026-12-18 at OnCo 49af03d02.

A match proves the number is printed in the paper. Whether it applies to you is the next step: [Reasoning](https://oncobase.io/claims/reasoning) writes down what has to be assumed to carry it over.

Every figure on this page comes from OnCo at commit 49af03d02432be8b8d74f305b08f19ea49f93534. Discuss treatment decisions with your care team.
