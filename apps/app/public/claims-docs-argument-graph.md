# The argument graph

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/REASONING.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/REASONING.md). Page: https://oncobase.io/claims/docs/argument-graph


A paper may measure time from randomisation while a claim describes time from surgery. Even when
both use the same endpoint, a reader needs to know where each clock started. OnCo records the result,
the claim and the reasoning that connects them separately. That lets a program flag a change of clock,
a different population or a later report that replaces an earlier estimate.

This page describes the records. [The reasoning kernel](https://oncobase.io/claims/docs/kernel) describes the program that reads
them, and [the decision compiler](https://oncobase.io/claims/docs/compiler) describes how decision aids are built from them.
[System architecture](https://oncobase.io/claims/docs/architecture) places all three in the whole system.

## The parts

```mermaid
flowchart TD
  PR[Paper result: one estimate, quoted] -->|typed by| B[Binding: population, endpoint, arms]
  PR -->|measured in| CO[Cohort: who, nested in whom]
  PR -->|supersedes| PR
  EL[Evidence line: supports or disputes, with an inference] -->|cites| PR
  EL -->|or quotes| Q[Quoted guideline or label]
  CL[Claim: a proposition about a situation] -->|rests on| EL
  CL -->|premise| CL
  CL -->|carried by| AS[Typed assumption]
  D[Defeater: open, resolved or residual] -->|aims at| CL
  D -->|aims at| PR
  D -->|aims at| AS
  O[Decision option] -->|argument for or against| CL
  O -->|uncertainty| AB[Absence claim: dated searches]
  DM[Decision model] --> O
  MI[Model input: one number in use] -->|basis| CL
  CN[Consumer: tool card] -->|rests on| CL
```

A **slice** groups the claims, evidence and decision models for one subject, such as residual
triple-negative breast cancer or first treatment of pancreatic cancer. Each slice is a folder under
[src/data/reasoning/](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning). The [registry](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/index.ts) lists the
slices, appends what each [ingestion pool](https://oncobase.io/claims/docs/ingestion) added to them, validates every record and builds
one graph over all of them.

[schemas.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/schemas.ts) exposes the validators without loading the corpus or
running the kernel. Its `SliceSchema` describes the collections before the protocol join.
[argument-schema.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/argument-schema.ts) defines the records below.
[decision-schema.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/decision-schema.ts) defines models and options.
The [Convex store](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/STORAGE.md#what-identifies-a-record) imports these same validators.

- A **result** keeps the paper's wording and source span. [PaperResultSchema](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/paper-result.ts)
  allows an `id`, `cohort`, `timeOrigin` and a `supersedes` link to an earlier estimate. The registry's
  `citableResults()` indexes rows with ids and rejects an id used by two papers.
- A **situation** describes a population in a [controlled vocabulary](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/situation.ts)
  of dimensions, such as stage, receptor status or prior treatment. An omitted dimension places no
  restriction on the population. A **binding** records the result's population, endpoint and comparison
  in that vocabulary. It can express alternative populations, a regimen, a measurement interval or an
  assay. Leave a dimension open when the source is silent.
- A **cohort** identifies the people behind a result. `containedIn` names one or more parent cohorts.
  `overlapsWith` records partial overlap. Separate papers can report on the same people.
- A **claim** states a proposition about a situation. Its kind is effect, prognosis, rate, safety,
  absence, practice or translation.
- An **evidence line** cites one result or one quotation. It says whether it supports or disputes the
  claim, names the inference (for example `randomized-comparison`, `single-arm` or `guideline`) and
  carries one applicability note for each way its source departs from the claim.
- An **absence claim** records the dated searches, their queries, how many records they returned and
  what reading them showed. `ongoingTrials` can name studies that may answer the question.
- A **translation claim** carries an estimate into another setting. It names its premises and the
  **typed assumptions** that do the carrying: what kind of transfer each is, which differences it
  bridges, what scale of the source survives and what follows if it is false.
  [Transferability assumptions](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/TRANSFERABILITY-ASSUMPTIONS.md) is the reference.
- A **defeater** records a reason to doubt a claim, a result, a line or a typed assumption. Its kind is
  rebutting, undermining or undercutting, and it cites a basis. Its status is `open` if unanswered,
  `resolved` with a stated resolution, or `residual` if accepted and still present.
- A **model input** names one number that a card prints or a planning model needs. Its basis is a
  claim, an explicit judgement (`judgment`) or `unsourced`. A **composition** on an input builds a
  figure from a landmark rate and hazard ratios under named assumptions.
- A **decision model** lists options for one situation. Each option gives the situations in
  `appliesTo`, arguments for and against it that cite claims, and uncertainties backed by absence
  claims. `requiresPrior` and `conflictsWith` describe sequencing constraints.
- A **consumer** links a card of a hand-written decision tool to its claims. A card of a
  [compiled aid](https://oncobase.io/claims/docs/compiler) reaches its claims through the option it shows.
- [Argument patterns](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/patterns.ts) supply shared defaults for a trial's evidence
  lines and checks for missing parts of an argument.

### Cohort protocols and enrolment envelopes

Keep three questions separate. Whom does the claim describe? Whom did the protocol admit?
Who actually enrolled? A cohort's **enrolment envelope** records quoted protocol limits on age,
performance status, brain metastases, kidney function and heart function. Its optional `enrolled`
fields describe the people represented in the report.

A cohort can carry its own envelope. For shared limits, a row in
[cohortProtocols](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/enrolment-envelopes-pool-closure-2026-12.ts) names a trial,
the cohorts and the envelope. During assembly, `protocolCohorts()` parses the cohorts, looks up
each id and checks that it belongs to the trial and has no envelope yet. A missing cohort, a trial
mismatch or a second envelope stops assembly. The join preserves the distinction between authored
cohort rows and the separate protocol records.

[enrolment-envelope.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/enrolment-envelope.ts) fills missing bounds from the
parent chain. With several parents it inherits a bound only where all parents agree. Each criterion
can be `inside`, `outside`, `unknown` when the available facts cannot decide it, or `not-stated`
when the protocol bound is missing. A missing bound cannot establish a match. This check describes
how closely a situation fits the study population. It leaves option eligibility unchanged.

## What the program computes

[ArgumentGraph](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/argument.ts) holds the records and answers questions about them.
[The reasoning kernel](https://oncobase.io/claims/docs/kernel) covers each computation. In brief:

- **Gaps.** It compares each claim with the binding of every result it cites, dimension by dimension,
  and reports where the people, treatments, endpoint, clock or assay differ.
- **Doubts.** It raises its own objections from a result's metadata, such as an interval that includes
  no effect, a post hoc subgroup, an immature analysis or a later data cut.
- **Standing and certainty.** It counts the doubts on a claim by status and grades the claim to a
  tier, with a ledger entry for every step down.
- **Decisions.** It evaluates each option's eligibility in three values, compares options only where a
  claim compares them head to head, and checks a proposed sequence against prerequisites and exclusions.

### Lineage

To check a figure on a card, start with the card's tool and card ids. Follow the claim to its
premises, doubts and supporting or disputing lines. For a result, compare the estimate with the
verbatim source span, cohort, paper and trial. For a quotation, inspect the statement, its issuer
and the hash of its normalised text. An absence claim leads to the searches that looked for evidence.

[lineage.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/lineage.ts) builds this tree for a card, option, input, claim or
figure. Repeated claims become references and cycles are reported. The audit distinguishes a path
that reaches a source from a number found verbatim in it. A derived value still needs an explanation.
[lineage-export.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/lineage-export.ts) prepares compact files for the static site.
[proof.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/proof.ts) reduces the same walk to hashes of every statement and span
under an output and folds them into one root, so a third party can check an output without trusting OnCo.
A proof covers OnCo's stored copy of a span. It does not show that the source still prints it.

## The gates

[gates.test.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/gates.test.ts) holds 89 tests. The registry also fails at load
when a record does not parse. Together they enforce the following rules, among others.

- Every claim, defeater, binding and cohort has a distinct id. Cited results resolve and have
  bindings. Cohort links, corpus references and card ids resolve.
- Claims rest on evidence, premises, a stated assumption or a search. Premises contain no cycles.
- No claim relies entirely on superseded estimates.
- Numbers in a claim come from a cited result, quotation, premise or search.
- Each required gap has an applicability note. Notes must address a current gap or recognised doubt.
  A narrower population left uncovered by other evidence is advisory.
- Non-advisory doubts on randomised lines must be answered or explicitly accepted. Observational
  lines can retain open doubts.
- Every difference between a typed translation claim and a premise it carries from is bridged by an
  assumption, and no assumption bridges a difference that is not there. No absolute figure crosses an
  assumption that carries a relative effect.
- A composed estimate prints no interval or percentage that `composeEstimate` did not produce.
- Every decision model resolves its claims, drugs, cancers and conflicts.

Several rules are ratchets: a count that may fall and may not rise. The test names carry the count and
the date it was set, for example the two translation claims still stated as an untyped sentence.

## Measured at the tip

Measured on Modal at `056486323` on 18 December 2026 with the
[graph count](https://oncobase.io/claims/docs/architecture#count-the-graph), except where another command is named.

| Measure | Count |
| --- | ---: |
| Slices, each with at least one decision model | 72 |
| Paper results, all rows | 70,579 |
| Paper results with an id, so a claim can cite them | 60,338 |
| Distinct results cited by an evidence line | 26,283 |
| Bindings | 26,493 |
| Cohorts | 6,731 |
| Cohorts with an enrolment envelope after the protocol join | 66 |
| Claims | 26,879 |
| Claims by kind: safety, rate, effect, prognosis, practice, absence, translation | 10,177 · 7,607 · 4,875 · 2,222 · 1,753 · 163 · 82 |
| Evidence lines | 29,208 |
| Evidence lines citing a result, and quoting a guideline or label | 26,882 · 2,326 |
| Evidence lines that support, and that dispute | 28,947 · 261 |
| Dated searches recorded on claims | 360 |
| Typed assumptions, on 80 claims | 105 |
| Claims still stating an assumption as a sentence | 2 |
| Defeaters | 26,220 |
| Defeaters by status: open, residual, resolved | 13,775 · 12,411 · 34 |
| Defeaters by kind: undercutting, undermining, rebutting | 25,320 · 891 · 9 |
| Model inputs | 920 |
| Model inputs by basis: claim, unsourced, judgement | 881 · 24 · 15 |
| Model inputs with a composition | 4 |
| Decision models | 77 |
| Decision options | 834 |
| Distinct claims cited by decision options | 2,236 |
| Situation dimensions in the vocabulary | 373 |
| Typed endpoints | 70 |
| Gate tests (`grep -c "^ *it(" src/lib/reasoning/gates.test.ts`) | 89 |

Most claims and defeaters come from ingestion. A pool writes one claim per reading of a result and one
defeater naming that reading's limitation, which is why defeaters are nearly as many as claims and
almost all undercutting. The 2,236 claims that decision options cite are the hand-reviewed core.

The [lineage audit](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/trace-lineage.ts) at the same commit traced all 26,879 claims,
834 options, 881 claim-backed inputs and 943 tool cards to a raw source. It found 58,721 of 59,457
printed figures word for word in a span, quote or search and 715 only in a structured field. It reported
21 figures as unverified, in claims added by pools 440 to 442, so the audit exited with an error at
this commit.

## Tools

Run corpus checks on Modal from the repository root. The [lineage command](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/trace-lineage.ts)
works backwards from an output. The [impact report](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/report.ts) works forwards
from a result.

| Question | Command |
| --- | --- |
| Where did a card's claims come from? | `npx tsx scripts/reasoning/trace-lineage.ts --card <toolId>:<cardId>` |
| Where did this number come from? | `npx tsx scripts/reasoning/trace-lineage.ts --figure <claimId>:<number>` |
| Which paths have broken links? | `npx tsx scripts/reasoning/trace-lineage.ts --audit` |
| What would change if a result changed? | `npx tsx scripts/reasoning/report.ts --impact <result-id>` |
| Which notes or answers does a claim still need? | `npx tsx scripts/reasoning/lint.ts [prefix]` |
| What is each claim's standing? | `npx tsx scripts/reasoning/report.ts` |
| Which doubts, earlier cuts or inputs need review? | `npx tsx scripts/reasoning/report.ts --stale` |
| How do the options stand? | `npx tsx scripts/reasoning/report.ts --decisions` |
| Which argument patterns have missing parts? | `npx tsx scripts/reasoning/patterns.ts [pattern]` |
| Do extracted results validate before merge? | `npx tsx scripts/reasoning/check-results.ts <file.json>` |
| What supports a model input? | `npx tsx scripts/reasoning/inputs.ts [use]` |

A claim-backed input is `traceable` when the claim carries the values or a `derivation` explains them
and the supporting chain has no open doubts or defeaters. The scorecard can mark an input
`contested` when an open doubt or defeater affects the evidence, including a related result from the
same cohort, trial or paper. An `unsourced-value` needs a check against the population and analysis
that produced the figure.

## Writing a claim

State the situation the reader is asking about. Cite the latest data cut and run the lint check.
For each difference, say what the source measured and where its clock started. If a number is missing
from the evidence, extract the result first. If the search found no answer, record the search in an
absence claim. State any assumption needed to carry evidence over from another setting.

## Combining estimates

Keep each estimate with its model, population and time origin. For example, if a model for
lymphovascular invasion already adjusts for residual cancer burden, multiplying its estimate by
a separate slope for residual cancer burden can count the same information twice.
[The overlap check](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/reasoner.ts) flags shared adjustments.
Check the starting point too. A rate measured from randomisation answers a different question
from one measured from surgery.

An assumption that carries an estimate to another setting can be typed, so the program checks what
it bridges, grades it and can ask what happens if it fails. A composed estimate combines a baseline
rate with hazard ratios under named assumptions. Both are described in
[Transferability assumptions](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/TRANSFERABILITY-ASSUMPTIONS.md).

The [strategy review](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/REASONING-STRATEGY-REVIEW.md) of 11 December 2026 records the pilot that chose
this design.
