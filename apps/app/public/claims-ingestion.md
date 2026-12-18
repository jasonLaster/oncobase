# From a paper to a verified result

[Step through the pipeline](https://oncobase.io/claims/ingestion) · [Claims engine](https://oncobase.io/claims) · [Technical walkthrough](https://oncobase.io/claims/how-it-works)

You want to make a decision about your care, and you want something you can act on. There is rarely a large randomized trial for exactly your situation, and the other options may have none. So you decide on imperfect information, drawing on evidence from many places. That only works if each piece of evidence says exactly what was measured, in whom, and where the number came from.

This page follows one published paper through OnCo's ingestion pipeline. Every figure comes from [OnCo at commit 33085788a](https://github.com/jasonLaster/OnCo/tree/33085788ae81cb294c227434490a7b5d82313398), checked on 18 December 2026. It is not medical advice and does not recommend a test or treatment.

## The paper

Tosoian JJ, Zhang Y, Xiao L, et al. [Development and Validation of an 18-Gene Urine Test for High-Grade Prostate Cancer](https://doi.org/10.1001/jamaoncol.2024.0455). *JAMA Oncology*, 2024. PubMed [38635241](https://pubmed.ncbi.nlm.nih.gov/38635241/), full text [PMC11190811](https://pmc.ncbi.nlm.nih.gov/articles/PMC11190811/), open access (CC BY). The authors built a urine test in one group of men and tested it in a second group of 743.

## 1. Selection

The planner ranks papers, skips any that are "reserved for the blinded cohort pilot", "already has full-text results", "reviewed without cancer results" or "assigned to pool N, not yet merged", and skips a paper with "no PMC mapping". It fetches the article body before assigning it. The [assignment](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ingestion/ledger.jsonl#L1088-L1091) gave this paper to pool 453 in wave 2026-12-w81, with 2 tables and 5 supplementary files recorded. [Planner code](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/scripts/reasoning/ingestion-ledger.ts#L125-L181).

The check is whether PubMed Central serves the full text, not the licence label: pool 350 verified 56 results from a Nature Medicine author manuscript (NIHMS2015817) that Europe PMC marks as not open access.

## 2. Reading

A digest script prints one outline, table, section or supplement page at a time. The paper has 18 sections, 2 tables, 3 figures and 5 supplementary files. Supplement text is read from the PDF's text layer with `pdftotext`. eTable 11 (PDF page 13) has a text layer and can verify a quote. eFigure 6 (PDF page 19) draws its numbers inside an image, so its values are leads, never facts.

## 3. Extraction

The paper became 135 PaperResult records: 119 diagnostic accuracy rows, 10 model comparisons and 6 counts. 95 quote Supplement 1, 24 quote Table 2 and 16 quote the Results. Three keep a `sourceConflict` where the paper prints two values. The [headline record](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json#L165-L200): MPS2 without prostate volume, external validation, area under the curve 0.81 (95% CI 76.9 to 84.6 on the authors' percentage scale), 743 men. It has no time origin, because accuracy is judged at the biopsy, and no `supersedes`, because no earlier data cut exists. [Schema](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/lib/paper-result.ts#L414-L430).

## 4. Quote verification

The verifier fetches the source itself and searches for each quote, collapsing whitespace but never changing digits or their order. Quote from Supplement 1, eTable 11, PDF page 13, footnote a:

> The AUC of the cross validated models differed by 1% for MPS2 (0.802 vs. 0.792) and 0.1% for MPS2+ (0.821 vs. 0.822).

Status `matched-supplement`, found on page 13 of the supplement PDF. With 0.802 changed to 0.803 the check prints `NO MATCH`. All 159 checks for this paper matched: 16 in the article text, 48 in tables, 95 in the supplement. The worker's gate ran without `pdftotext`, so 40 of this paper's results counted as verified when the pool finished. Where only an abstract can be read, results quote the abstract and say so: 651 of 2,218 papers in the raw result files rest on the abstract alone.

## 5. Audit

[Audit Wave 81](https://github.com/jasonLaster/OnCo/commit/a4907b61e32094b4fcb03878aa89af23b9364bf5) added the two development-cohort results above, which appear only in that supplement footnote. [Audit Wave 82](https://github.com/jasonLaster/OnCo/commit/8dc74d6b2bafb4ec1e2ebe52a9eb24b8d4c08066) moved a hazard ratio of 39.24 in [Li et al. 2024](https://doi.org/10.1038/s44321-024-00115-0) from all 32 patients to the 28 with a blood sample within six weeks of surgery, the group Figure 4D prints it for.

## 6. Ledger and cost

From 13 to 18 December 2026 the [ledger](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ingestion/ledger.jsonl) recorded 297 worker runs (292 ingestion pools), 585 papers, 38,267 results added and 55 waves. The median pool used 1,526 fresh input tokens per verified result; pool 453 used 1,818. Modal billed $487.64 for checks from 11 to 17 December. Model dollars are not recorded. Per-wave curves: [series.json](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ops/trends/series.json), [curves.svg](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/ops/trends/curves.svg).

## Limits

A matched quote shows a number is in the paper, not that the study was sound or that it applies to you. This study compared tests on the same men and cannot show that testing changes outcomes; OnCo wires no treatment claim to it.
