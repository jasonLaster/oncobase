# The evidence under every claim

The text version of [oncobase.io/claims/explorer](https://oncobase.io/claims/explorer) (Evidence). Part of the [Claims engine](https://oncobase.io/claims.md) pages. Counts come from the live [OnCo Explorer](https://onco.jlast.io), edition 23, synced 18 December 2026 from [OnCo 6d316a602](https://github.com/jasonLaster/OnCo/tree/6d316a602fe33799b6aefb56b6e4c2d027e797ed). Examples come from [OnCo at 49af03d02](https://github.com/jasonLaster/OnCo/tree/49af03d02432be8b8d74f305b08f19ea49f93534). This is not medical advice.

There is rarely a trial for exactly your situation, so OnCo translates the closest published ones, and that starts with reading them.

## What has been read

A paper reports a trial, the trial tests a drug in a cancer, and the drug acts on a target. OnCo keeps each as its own record and links them.

| Record | Count | What it is | Explorer |
|---|---:|---|---|
| Papers | 4,348 | Published papers. 1,545 have results read from the full text; the rest have results from the abstract, or none yet. | [Browse](https://onco.jlast.io/catalog?kind=paper) |
| Results | 69,584 | Numbers the papers report, such as a survival rate, a hazard ratio or a response rate. Each is stored with the sentence it came from. | [Browse](https://onco.jlast.io/catalog?kind=paper&sort=results) |
| Trials | 6,942 | The studies behind the papers, with registry id, phase and status where known. | [Browse](https://onco.jlast.io/catalog?kind=trial) |
| Drugs | 1,770 | Approved and experimental treatments the trials test. | [Browse](https://onco.jlast.io/catalog?kind=drug) |
| Cancers | 476 | Cancer types and subtypes, from breast cancer down to triple-negative breast cancer. | [Browse](https://onco.jlast.io/catalog?kind=cancer) |
| Targets | 1,718 | The genes and proteins the drugs act on, such as PD-1. | [Browse](https://onco.jlast.io/catalog?kind=target) |

In all, 26,745 records of 21 kinds, with 394,625 links between them. Each count is a field of the Explorer's public `explorer:overview` query (`entityCounts`, `totalPaperResults`, `fullTextPapers`, `totalEntities`, `totalEdges`), the same source as the [Claims overview](https://oncobase.io/claims.md).

## Every number keeps its sentence

OnCo stores each result next to the exact words the paper used, and claims cite those results. Before a result is accepted, a separate checker fetches the paper again from the same source and requires the quoted sentence to appear in it exactly ([ingestion notes](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/ingestion/README.md#L32-L40)).

1. **The paper says:** "The estimated overall survival at 60 months was 86.6% (95% confidence interval [CI], 84.0 to 88.8) in the pembrolizumab-chemotherapy group, as compared with 81.7% (95% CI, 77.5 to 85.2) in the placebo-chemotherapy group (P = 0.002)" (KEYNOTE-522, NEJM 2024, [PMID 39282906](https://pubmed.ncbi.nlm.nih.gov/39282906/)).
2. **OnCo stores the result:** overall survival at 60 months, 86.6% with pembrolizumab plus chemotherapy and 81.7% with placebo plus chemotherapy ([`keynote-522-os-60m-itt`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/paper-results.json#L41463-L41504)).
3. **A claim cites it:** the claim notes that the figure counts everyone randomized, so on its own it does not say what pembrolizumab adds for people with cancer left at surgery ([`pembrolizumab-os-5y-whole-trial`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/tnbc-residual/claims-pembrolizumab.ts#L23-L40)). Carrying a result to a group the trial didn't single out takes a translation claim, with its assumptions written down ([Reasoning](https://oncobase.io/claims-reasoning.md)).

In the Explorer, "Read in article" opens the paper at that sentence.

## Open it yourself

The OnCo Explorer is public and read-only.

- [Search the catalog](https://onco.jlast.io/catalog) by name, PubMed id or trial id (NCT…).
- [KEYNOTE-522](https://onco.jlast.io/entity/keynote-522): a trial page with its papers, and their results with the sentence each came from.
- [Pembrolizumab](https://onco.jlast.io/entity/pembrolizumab): a drug page with the trials, cancers and target it connects to.
- [Triple-negative breast cancer](https://onco.jlast.io/entity/tnbc): a cancer page with the drugs and trials recorded for it.
- [PD-1](https://onco.jlast.io/entity/pd1): a target page with the drugs that act on it.
- [Claims](https://onco.jlast.io/claims): ask in plain words and see the claims built from these results.
