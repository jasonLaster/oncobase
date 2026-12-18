# The reasoning kernel

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/KERNEL.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/KERNEL.md). Page: https://oncobase.io/claims/docs/kernel


The kernel is the program that reads the [argument graph](https://oncobase.io/claims/docs/argument-graph) and answers questions about it:
does this evidence apply to this person, how certain is this claim, which options are open and
which of them has any trial compared. It is deterministic. The same graph and the same situation give
the same answer, with the steps written down. It calls no language model and puts no number on belief.

Every surface reads the same kernel: the static reasoning API, the evidence sections of record pages,
[Ask](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ASK.md), the [compiled decision aids](https://oncobase.io/claims/docs/compiler) and the evaluations.

## What "kernel" names

The [architecture white paper](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/IDEAL-ARCHITECTURE-WHITEPAPER.md) calls its target a "semi-formal
epistemic kernel". In the code, one module carries the word:
[projection.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/projection.ts) is headed "the claim projection kernel". It is the
single place that decides what a reader is shown about a claim or a decision model. It grades nothing itself.

The role the white paper describes is played by a small set of modules under
[src/lib/reasoning/](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning). This page calls that set the reasoning kernel.
No file or export has that name.

```mermaid
flowchart TD
  D[Slice data and paper results] --> G[ArgumentGraph: gaps, doubts, standing]
  S[Situation vocabulary] --> G
  G --> R[Reasoner: grade, compare, validate, audit]
  G --> T[Transferability: typed assumptions, composed estimates]
  S --> E[Eligibility: applies, ineligible, undetermined]
  E --> R
  R --> B[Tumour board: strata, pending, next tests]
  PS[Safety gates] --> B
  R --> P[Projection kernel: one view per claim and per model]
  T --> R
  P --> API[Reasoning API, record pages, Ask]
  P --> C[Decision compiler]
  G --> L[Lineage and proofs]
```

| Module | Role |
| --- | --- |
| [situation.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/situation.ts) | The controlled vocabulary for describing a person or a study population, and the relations between two situations: within, overlapping, disjoint. |
| [argument.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/argument.ts) | `ArgumentGraph`. Holds the records and computes gaps, doubts and standing. Every reasoner function is also a method on it. |
| [decision.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/decision.ts) | Three-valued eligibility of an option for a situation. |
| [reasoner.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/reasoner.ts) | Headed "the semi-formal reasoner". Certainty grades, option comparison, plan validation, covariate overlap, what resolving a doubt would move, and the audits. |
| [transferability.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/transferability.ts) | Typed assumptions, what each bridges, what fails if one is false, and composed estimates. |
| [tumor-board.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/tumor-board.ts) | What may be said about one patient's options: strata, pending tests, unmet prerequisites, impossible situations. |
| [patient-safety.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/patient-safety.ts) | Safety gates on stated patient facts, and the list of facts no option reads. |
| [projection.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/projection.ts) | The claim projection kernel: one cached view per claim and per model for every surface. |
| [lineage.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/lineage.ts), [proof.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/proof.ts) | The path from an output to its sources, and hashes over that path. |
| [as-of.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/as-of.ts) | The graph as it stood in an earlier year, for replay and backtests. |

## What it computes

### Gaps: does this evidence describe this situation?

A claim states a situation. Each result it cites has a binding in the same vocabulary. `lineGaps`
compares the two one dimension at a time and reports each difference in people, treatment, endpoint,
clock or assay. A gap needs an applicability note on the evidence line unless it is advisory.
A result population narrower than the claim is advisory when other cited evidence covers the rest.

A dimension the source does not mention stays open. Open is a third value, not a match. This rule
carries through the whole kernel.

### Doubts: objections the program raises itself

`doubts` reads a result's own metadata and raises what a methodologist would: an interval that
includes no effect, a post hoc subgroup, an untested interaction, an immature analysis, a surrogate
endpoint, an unblinded assessment, a confounded comparison, a later data cut. Each doubt has a key so
a report counts it once. Authors add **defeaters** for objections the metadata cannot show.

`standing` reports a claim the way eliminative argumentation does, by counting: how many doubts were
identified, how many evidence resolved, how many are accepted and stated, how many are open.

### Certainty: a tier with a ledger

`gradeClaim` gives each claim a tier: high, moderate, low, very low, or untested. The method follows
GRADE. The rules, from the function's own description:

- Supporting lines are grouped by design. Randomised comparisons start high. For a prognosis or a rate,
  a cohort that measured it starts high too. Other evidence starts low.
- Single-arm evidence is its own body, capped at low.
- Within a body, a domain (risk of bias, inconsistency, indirectness, imprecision) lowers the claim one
  tier when every line carries a concern in it. One clean line answers the doubt. Indirectness lowers
  two tiers when every line measured other people or other treatments.
- An open or accepted defeater lowers its domain. A resolved one does not. No domain counts twice.
- The claim takes its most certain body of evidence. A new supporting line can add a route and never
  removes one, so adding evidence never lowers a claim.
- A claim is never more certain than its weakest graded premise.
- A claim that something does not exist, or that rests only on a quotation, a search or an assumption,
  is `untested`. Its standing is the search's or the quotation's, not a certainty of evidence.
- Every ledger entry that lowers a claim names its cause.

### Eligibility: three values

`eligibilityOf` compares a person's situation with an option's `appliesTo` branches and answers
`applies`, `ineligible` or `undetermined`. An option is ineligible only when something the person
states rules out every branch. When what would decide it is unknown, the answer is undetermined and
names the missing dimensions. `minimalMissingDimensions` gives the smallest set of tests that would
settle it.

### Comparison: only what a trial compared

`compareOptions` evaluates every option of a decision model for one situation.

- **Verdict.** `ineligible` and `undetermined` come from eligibility. `contested` means an argument
  against is at least as certain as the best argument for. `supported` needs the best argument for, and
  the best comparative argument for, at high or moderate with no open defeater. A single-arm response
  rate is not comparative support. Anything else is `uncertain`.
- **Pairs.** Two options are `head-to-head` only when an effect claim compares their interventions in
  people who could receive either. Otherwise they are `incomparable`: ordering them would be a
  cross-trial comparison. Options written for different settings of the disease, or for disjoint
  groups of people, are never rivals.
- **Dominance.** An option can be dominated only by one it is head to head with, and never by one a
  head-to-head claim found worse.

`validatePlan` checks a chosen sequence of options against eligibility, required prior treatment,
exclusions and what the graph says about combining them. `whatIfResolved` ranks open defeaters and
ongoing trials by how many options, claims and inputs each would move. `covariateOverlaps` flags two
estimates that cannot be multiplied because one model already adjusts for the other's factor.

### The board: what may be said about one patient

`compareOptionsForBoard` in [tumor-board.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/tumor-board.ts) wraps the comparison
with the rules a careful tumour board would apply. It takes the treatment history. It layers open
options into strata by head-to-head dominance only, and uses ids only to order the display. It
separates options that are **pending** a test from options whose required prior treatment was never
given. It reports `coverage` as full, partial or none. It rejects a situation that cannot exist, such
as a pathological complete response with positive nodes, and returns the conflict as the answer.

Nothing in the board estimates a benefit, and nothing orders two options because their trials
reported different numbers.

### Safety gates

A decision model reads only the dimensions its options are written on. Anything else the person states
would be invisible to it. [patient-safety.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/patient-safety.ts) closes that hole
in two ways. `unreadFactsFor` returns every stated fact that no option reads, so nothing supplied is
silently dropped. `contraindicationAlertsFor` checks each option's drugs against `SAFETY_GATES`, with
three severities: `contraindicated` and `hold` take the option out of the board's strata and say why,
and `warning` leaves it in place with the caution attached.

A gate fires only when every value the person states on its dimension is one it acts on. The bases are
drug labels and clinical definitions, quoted in the code. A gate never changes what the evidence says
about an option. It changes only whether the board may offer it to this person.

The rules are also compiled to data. See [compiled safety rules](https://oncobase.io/claims/docs/compiler#compiled-safety-rules).

### Transfer and composition

A translation claim carries an estimate from one setting to another under typed assumptions.
`assumptionAudit` checks that every difference between the claim and its premise is bridged and that
no assumption bridges a difference that is not there. `whatIfFails` removes one assumption and reports
which options change. `composeEstimate` builds a figure from a landmark rate and hazard ratios, and
refuses or caps the result under conditions it names. [Transferability assumptions](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/TRANSFERABILITY-ASSUMPTIONS.md)
is the reference.

### Audits

The reasoner also checks the graph against itself. `auditSupersession` walks every `supersedes` link
for cycles, branches and links across cohorts. `auditCrossTrialFreshness` finds claims spanning trials
that cite one trial's earlier data cut. `citeClosure` finds null strata of a trial that a positive
effect claim cites and leaves out. `staleNotes` finds applicability notes that no longer answer a gap.

### Projection: one view for every surface

Before the projection kernel, each surface graded a claim, filtered its ledger and collected its open
defeaters for itself, and two of them disagreed about what "open defeaters" meant.
[projection.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/projection.ts) computes these once per claim per graph:
`projectClaim` returns the tier, the starting tier, the ledger, the steps that lowered it, the open
defeaters on the claim, the open defeaters on the claim and everything it rests on, the cited papers
and trials, and the earlier data cuts it cites. `projectModelOverview` does the same for a decision
model at its own situation. `modelOpenQuestions` ranks what would move it.

[api-export.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/api-export.ts), [entity-views.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/entity-views.ts)
and the [decision compiler](https://oncobase.io/claims/docs/compiler) import it. Results are cached per graph. A probe that edits a
copy of the graph gets its own cache.

## Invariants

These hold by construction or by test. The [gates](https://oncobase.io/claims/docs/argument-graph#the-gates) and the
[evaluations](https://oncobase.io/claims/docs/evals) check them.

- **No number on belief.** Certainty is a tier reached by stated steps from a stated start.
- **Monotone evidence.** Adding a supporting line never lowers a claim's tier.
- **Weakest premise.** No claim is more certain than a premise it rests on.
- **Unknown is not no.** A dimension nobody stated yields `undetermined`, never `ineligible` or `applies`.
- **No cross-trial ranking.** Options are ordered only where a claim compares them head to head.
- **Renaming changes nothing.** Ids break display ties only. They never decide a stratum.
- **No fact dropped.** Every stated fact is read by an option, acted on by a gate or returned as unread.
- **Evidence and safety stay separate.** A contraindication removes an option from what is offered and
  leaves its verdict as the evidence left it.
- **Pure functions.** The kernel reads the graph and a situation. It writes nothing and calls no service.

## Measured at the tip

Measured on Modal at `056486323` on 18 December 2026 with the
[graph count](https://oncobase.io/claims/docs/architecture#count-the-graph). Every claim in the graph was graded.

| Measure | Count |
| --- | ---: |
| Claims graded | 26,879 |
| Tier: high | 296 |
| Tier: moderate | 4,792 |
| Tier: low | 9,058 |
| Tier: very low | 10,775 |
| Tier: untested | 1,958 |
| Claims whose grading started high | 14,110 |
| Claims lowered at least one tier | 24,211 |
| Ledger entries | 90,077 |
| Claims resting only on a superseded data cut | 0 |
| Doubts the program raised from result metadata | 20,173 |
| Claims with at least one open doubt | 14,950 |
| Option pairs across the 77 decision models | 4,825 |
| Pairs with a head-to-head claim | 171 |
| Pairs left incomparable | 4,654 |
| Stale applicability notes | 15 |
| Typed-assumption audit issues | 0 |
| Null strata a positive claim leaves uncited | 169 |
| Safety gates (`SAFETY_GATES`) | 95 |
| Pairs of facts that make a situation impossible (`SITUATION_EXCLUSIONS`) | 21 |

Two numbers deserve a plain reading. Fewer than one claim in five reaches moderate or high. The most
common inference in the graph is single-arm, on 9,574 of 29,208 evidence lines, and single-arm evidence
is capped at low. And 96% of option pairs are incomparable: for most pairs of options in a model, no
claim in the graph compares them head to head, and the kernel says so instead of ranking them.
