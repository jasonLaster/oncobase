# Translating trials to your situation

The text version of [oncobase.io/claims/reasoning](https://oncobase.io/claims/reasoning). Every record and figure comes from [OnCo](https://github.com/jasonLaster/OnCo/tree/49af03d02432be8b8d74f305b08f19ea49f93534) at commit 49af03d02 (18 December 2026). Record ids link to the live [Explorer](https://onco.jlast.io/claims).

A trial measures one group of people. Your question is about you. OnCo’s reasoning engine writes down every step between the two: how the people studied differ from you, what has to be assumed to carry the result across, and how much each assumption lowers certainty.

- [105 typed assumptions on 80 claims](https://onco.jlast.io/claims?transfer=typed)
- [24 defeaters aimed at an assumption](https://onco.jlast.io/claims?transfer=contested)
- [4 planning figures built across trials](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/tnbc-residual/compositions.ts#L79-L118)

## One translation, as OnCo records it

No trial has tested capecitabine after surgery for people who had pembrolizumab before it. The closest trial, CREATE-X, enrolled people who had chemotherapy alone.

1. **Who was studied.** CREATE-X's triple-negative subgroup, with cancer left after chemotherapy without immunotherapy ([`capecitabine-dfs-residual-tnbc-without-io`](https://onco.jlast.io/claims?claimId=capecitabine-dfs-residual-tnbc-without-io), [PubMed 28564564](https://pubmed.ncbi.nlm.nih.gov/28564564/)). Disease-free survival, hazard ratio 0.58 (0.39 to 0.87): "Among patients with triple-negative disease, the rate of disease-free survival was 69.8% in the capecitabine group versus 56.1% in the control group (hazard ratio for recurrence, second cancer, or death, 0.58; 95% CI, 0.39 to 0.87), and the overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90)."
2. **The question.** Does that benefit hold after chemotherapy with pembrolizumab? The translation claim [`capecitabine-effect-carries-over-after-io`](https://onco.jlast.io/claims?claimId=capecitabine-effect-carries-over-after-io) ([source](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L148-L189)) carries the result over.
3. **What it assumes.** Each difference between the trial and the question must be named by a typed assumption, or the audit fails.

   | id | kind | bridges | carries | failsTo | status |
   | --- | --- | --- | --- | --- | --- |
   | `ratio-holds-after-io` | `effect-homogeneity` | `neoadjuvantImmunotherapy` | `relative-effect` | `no-effect` | contested |
   | `dfs-benefit-points-to-survival` | `endpoint-equivalence` | `endpoint` | `direction-only` | `source-does-not-apply` | unchallenged |

   "Capecitabine's relative effect measured after chemotherapy alone holds after chemotherapy with pembrolizumab, and alongside or after adjuvant pembrolizumab. No randomized result tests this; the effect could be smaller, the same, or larger, and the slice holds nothing that decides which."
4. **The doubt on record.** The defeater [`capecitabine-after-io-extrapolation-untested`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/tnbc-residual/defeaters.ts#L84-L91) aims at `ratio-holds-after-io` itself, not at the whole claim, so that assumption is contested: "No randomized trial has tested adjuvant capecitabine after neoadjuvant pembrolizumab; retrospective cohorts where prior pembrolizumab was absent, unrecorded, or unspecified show mixed overall survival estimates across settings."
5. **What it reaches.** If the assumption changes, [`impactOfAssumption`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/lib/reasoning/transferability.ts#L305-L314) lists what needs another look: 2 claims (including [`capecitabine-ratio-carried-to-rcb2-event-free-survival`](https://onco.jlast.io/claims?claimId=capecitabine-ratio-carried-to-rcb2-event-free-survival)), the planning figure below, the capecitabine decision card ([`tnbc-after-chemotherapy#capecitabine`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/decision-tools/tnbc-after-chemotherapy.ts)) and 1 decision option.

## What the translation is worth

KEYNOTE-522 measured 36-month event-free survival for people with RCB-II residual disease after pembrolizumab: 75.7% (n 145, [PubMed 38369015](https://pubmed.ncbi.nlm.nih.gov/38369015/)). Carrying CREATE-X's ratio onto it gives a planning figure, [`capecitabine-rcb2-efs-36m-composed`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/tnbc-residual/compositions.ts#L79-L118): 100 × 0.757^0.58 = 85.1%.

| If this assumption fails | It falls back to | 36-month figure |
| --- | --- | --- |
| All hold | | 85.1% |
| `ratio-holds-after-io` | no-effect | 75.7% |
| `ratio-reads-as-efs` | smaller-effect | 75.7–85.1% |
| `rcb2-rate-stands-for-patient` | source-does-not-apply | No figure |
| `ratio-holds-in-rcb2` | unknown-direction | No figure |
| `ratio-holds-from-randomization` | unknown-direction | No figure |
| `create-x-ratio-constant-over-follow-up` | unknown-direction | No figure |

Moving the CREATE-X ratio to the ends of its own 95% interval gives 78.5% to 89.7%. That is not a confidence interval for the composed figure. It is a planning input and appears on no decision card.

## A doubt on an assumption lowers the grade

Two trials each showed a survival gain from an antibody-drug conjugate. Nothing tested giving one after the other, so [`mhrpos-adc-translation`](https://onco.jlast.io/claims?claimId=mhrpos-adc-translation) assumes: "Using a trial estimate for the second conjugate assumes that exposure to the first leaves sensitivity unchanged despite both payloads inhibiting topoisomerase I." The defeater [`mhrpos-shared-payload-class`](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/src/data/reasoning/metastatic-hrpos/defeaters.ts#L34-L40) quotes [Mai et al.](https://pubmed.ncbi.nlm.nih.gov/40440568/): "Both carry topoisomerase-1-inhibiting payloads, and it is unknown whether these drugs retain activity when used sequentially."

Both premises grade moderate.

| Defeater | Indirectness | Certainty |
| --- | --- | --- |
| Open, as recorded | −2 | Very low |
| Resolved (what-if) | −1 | Low |

Of the 24 defeaters aimed at an assumption, this is the only one whose resolution changes its claim's grade. The capecitabine claim stays very low either way, because its own evidence also grades very low.

## The kernel

"Kernel" is a role that several modules under `src/lib/reasoning/` play, not one file. The only file that carries the word is [`projection.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/projection.ts#L11), "the claim projection kernel": it computes once what any surface shows about a claim, and grades nothing itself.

Figures measured at OnCo [056486323](https://github.com/jasonLaster/OnCo/commit/056486323fbcdb912168b004e0b5ec84ffcca7f9), as [KERNEL.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/KERNEL.md#L194-L225) records them:

| Module | What it decides | At 056486323 |
| --- | --- | --- |
| ArgumentGraph ([`argument.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/argument.ts)) | Compares each claim with its evidence one dimension at a time and raises its own doubts from each result's metadata. | 20,173 doubts raised |
| Reasoner ([`reasoner.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/reasoner.ts)) | Grades each claim to a GRADE-style tier and writes a ledger entry, with its cause, for every step down. | 296 high · 4,792 moderate · 9,058 low · 10,775 very low · 1,958 untested, over 90,077 ledger entries |
| Eligibility ([`decision.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/decision.ts)) | Decides whether an option applies to a person. A dimension nobody stated gives undetermined, never ineligible. | applies · ineligible · undetermined |
| Board and safety gates ([`tumor-board.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/tumor-board.ts), [`patient-safety.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/patient-safety.ts)) | Decide what may be offered: options are ordered only where a claim compares them head to head, and a gate can withhold one from this person. | 171 of 4,825 option pairs head to head · 95 safety gates |

It is deterministic: it calls no language model and puts no number on belief. Where no claim compares two options, it leaves them incomparable instead of ranking them: 4,654 of 4,825 pairs.

See [Transferability assumptions](https://github.com/jasonLaster/OnCo/blob/49af03d02432be8b8d74f305b08f19ea49f93534/docs/TRANSFERABILITY-ASSUMPTIONS.md) and the [technical walkthrough](https://oncobase.io/claims/how-it-works). These examples use public trial records in OnCo. Discuss treatment decisions with your care team.
