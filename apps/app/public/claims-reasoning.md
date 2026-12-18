# Reasoning on imperfect evidence

The text version of [oncobase.io/claims/reasoning](https://oncobase.io/claims/reasoning). Every record and figure comes from [OnCo](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/REASONING.md) at commit 33085788a (18 December 2026). This is not medical advice and it does not recommend a treatment.

You want to make a decision about your care, and you want something you can act on. There is rarely an obvious thing to do, because there is rarely a large randomized trial for exactly your situation. Even when one exists, you may be weighing options that have none. So you decide on imperfect information. That means modelling benefits under stated assumptions, drawing on evidence from many places, as transparently and with as much structure as possible.

One worked chain runs through the page: CREATE-X's triple-negative disease-free survival result (`create-x-dfs-hr-tnbc`, hazard ratio 0.58, 95% CI 0.39 to 0.87, [PubMed 28564564](https://pubmed.ncbi.nlm.nih.gov/28564564/)) supports an effect claim, which a translation claim carries to people who had pembrolizumab before surgery, which a composed estimate then uses.

## 1. Claims, bindings and kinds

A claim says what a result means for a situation. A binding records each result's population, endpoint and comparison in a controlled vocabulary, and the graph compares the two on every evidence line. At the pinned commit OnCo holds 25,899 claims: 9,754 safety, 7,427 rate, 4,510 effect, 2,190 prognosis, 1,753 practice, 163 absence and 102 translation.

- An effect claim reads what a trial measured: `capecitabine-dfs-residual-tnbc-without-io`.
- A translation claim carries a finding to people the trial didn't include and must state its assumption: `capecitabine-effect-carries-over-after-io`.
- A practice claim quotes a guideline or regulator: `tnbc-ta886-olaparib` quotes NICE TA886.

Pending, not yet published: commit 3a992d9e7 re-kinds 20 claims from translation to effect claims. Each read a subgroup, an interaction test, a sensitivity analysis or an early data cut from the trial's own results. The change raised 17 doubts on 7 of them. It is on a local branch and not in the pinned source.

## 2. Typed transfer assumptions

The translation claim's assumption `ratio-holds-after-io` is data: kind `effect-homogeneity`, bridges `neoadjuvantImmunotherapy`, carries a `relative-effect`, fails to `no-effect`, and names the search that found no direct test (`no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab`). The defeater [`capecitabine-after-io-extrapolation-untested`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/reasoning/tnbc-residual/defeaters.ts#L75-L81) aims at that assumption, so it is contested. The claim grades very low either way, because its own observational lines also grade very low.

Where an aimed defeater does move a grade: [`mhrpos-adc-translation`](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/src/data/reasoning/metastatic-hrpos/claims-adc.ts#L60-L71) rests on two moderate trials and assumes that exposure to the first antibody-drug conjugate leaves sensitivity to the second unchanged. The open defeater `mhrpos-shared-payload-class` costs two steps (very low). Resolved, the assumption would cost one (low). The defeater quotes [Mai et al.](https://pubmed.ncbi.nlm.nih.gov/40440568/): "Both carry topoisomerase-1-inhibiting payloads, and it is unknown whether these drugs retain activity when used sequentially."

At the pinned commit: 81 typed assumptions on 57 claims, 8 defeaters aimed at an assumption, and 45 claims that still state their assumption as one sentence. Pending, not yet published: commit 8121c677a types 23 more and aims 16 more defeaters; with the re-kinding, 2 untyped claims remain (`bone-sarcoma-map-choice`, `gbpolyp-scope`) and 24 defeaters aim at an assumption. Those two record no difference from their premises, so there is nothing to bridge. See [Transferability assumptions](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/TRANSFERABILITY-ASSUMPTIONS.md).

## 3. Certainty

`capecitabine-dfs-residual-tnbc-without-io` starts high because the evidence is randomized, then loses a step each for risk of bias ("every primary line: post-hoc analysis; subgroup not stated as prespecified"), indirectness ("every primary line departs from the claim (clinicalStage, pathologicResponse, phase)") and inconsistency ("2 disputing line(s) of the same or stronger design"): very low.

When a trial reports again, the later cut supersedes the earlier one. OlympiA's neoadjuvant-subgroup invasive disease-free survival: 0.56 (0.41 to 0.75) at a median 2.5 years ([2021](https://pubmed.ncbi.nlm.nih.gov/34081848/)), 0.622 (0.473 to 0.813) at 3.5 years ([2022](https://pubmed.ncbi.nlm.nih.gov/36228963/)), 0.648 (0.508 to 0.823) at 6.1 years ([2026](https://pubmed.ncbi.nlm.nih.gov/42636977/)). `olaparib-idfs-gbrca-residual-without-io` cites only the 2026 cut. 436 results in the graph are superseded, and a gate stops any claim from resting only on superseded cuts.

## 4. Composed estimates across trials

`capecitabine-rcb2-efs-36m-composed` composes KEYNOTE-522's 36-month event-free survival in RCB-II (75.7%, [PubMed 38369015](https://pubmed.ncbi.nlm.nih.gov/38369015/)) with CREATE-X's ratio under proportional hazards: 100 × 0.757 ^ 0.58 = 85.1%. If `ratio-holds-after-io` fails, the figure falls to 75.7%. If `ratio-reads-as-efs` fails, it lies between 75.7% and 85.1%. At the ends of CREATE-X's own interval it is 78.5% (0.87) and 89.7% (0.39); these are not a confidence interval of the composed figure. Four other assumptions give no figure if they fail.

Built and wired in, as planning inputs only (none is on a decision card):

| Input | Used by | Central | Standing |
| --- | --- | --- | --- |
| `capecitabine-rcb2-efs-36m-composed` | `transferability-worked-example` | 85.1% | contested |
| `her2-tdm1-effect-constant-by-rcb` | `her2-residual-adjuvant-plan` | 66.5% | conditional |
| `her2-tdxd-effect-in-ypn0-operable` | `her2-residual-adjuvant-plan` | 94.3% | contested |
| `hrpos-input-cdk46-after-olaparib-gbrca` | `hr-positive-cdk46-model#choice-and-sequencing` | 87.3% | contested |

The engine refuses a figure, whatever is assumed, for seven reasons added in Phase 1: `non-proportional-hazards`, `time-specific-ratio`, `surrogate-to-survival`, `interaction-unidentified`, `mechanism-overlap`, `assumption-source-mismatch` and `assumption-scale-mismatch`. With two or more ratios it can move them together to the ends of a joint interval on the log scale. The only live input with two ratios gets none, because OlympiA's 0.648 is not the geometric centre of 0.508 to 0.823. Each of the five ratios carries a `hazard-shape` assumption that fails to "unknown direction".

Proposal, not built: an anchored indirect comparison (`bucher-indirect`) is Phase 2 of [the composition algebra proposal](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/proposals/10x-composition-algebra.md). Its [back-test](https://github.com/jasonLaster/OnCo/blob/33085788ae81cb294c227434490a7b5d82313398/docs/proposals/indirect-backtest.md) rebuilds a standard error for 3,324 of 3,470 cited hazard-ratio intervals; in 4 of 4 within-trial triangles the direct estimate lies inside the indirect interval; the graph holds 0 across-trial triangles; and for all 6 candidate pairs the indirect interval contains 1, which means the trials do not separate the options, not that the options are the same.

## 5. Impact tracing

`npx tsx scripts/reasoning/report.ts --impact create-x-dfs-hr-tnbc` at the pinned commit returns:

```json
{"direct":["capecitabine-dfs-residual-tnbc-without-io"],"transitive":["capecitabine-effect-carries-over-after-io","capecitabine-ratio-carried-to-rcb2-event-free-survival"],"defeaters":[],"cards":["tnbc-after-chemotherapy#capecitabine"],"inputs":["tnbc-card-capecitabine-dfs","capecitabine-rcb2-efs-36m-composed"],"trials":["create-x"]}
```

The page also pins the reports for `olympia-idfs-hr-neoadjuvant-2026` and `mhrpos-tropics-os`. `impactOfAssumption` on `ratio-holds-after-io` reaches two claims, the composed input, the card `tnbc-after-chemotherapy#capecitabine` and the option `tnbc-residual-adjuvant-decision/opt-tnbc-adjuvant-capecitabine`.
