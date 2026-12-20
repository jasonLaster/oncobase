# OnCo architecture

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/ARCHITECTURE.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ARCHITECTURE.md). Page: https://oncobase.io/claims/docs/architecture

OnCo turns published clinical papers into browser-ready treatment decisions where every figure traces back to the exact sentence it was read from. End to end, the pipeline transforms **papers -> evidence IR -> argument graph IR -> reasoning kernel -> compiled decision aids**. Each stage has its own typed intermediate representation (IR) and dedicated subpage; deployment details and full [measured scale](https://oncobase.io/claims/docs/explorer#measured-scale) tables live on [Explorer](https://oncobase.io/claims/docs/explorer).

All IDs, figures, verbatim source spans, file paths, and counts on this page are verified against OnCo commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08) (corpus counts measured at `056486323`).

## The parts

1. **Ingestion (`PaperSpan` + verifier)** — 4,360 papers, 293 registered pools, 1,176 ledger events. Locks every extracted number to a verbatim quote in its source paper. See [Paper ingestion](https://oncobase.io/claims/docs/ingestion).
2. **Evidence IR (`PaperResult` + `ResultBinding` + `Cohort`)** — 70,579 results, 26,765 entities, 26,493 bindings, 6,731 cohorts. Turns prose into typed facts without guessing unstated details. See [The argument graph](https://oncobase.io/claims/docs/argument-graph).
3. **Argument graph (`Claim` + `TransferAssumption` + `Defeater` + `DecisionModel`)** — 26,879 claims, 29,208 lines, 105 typed assumptions, 26,220 defeaters, 77 decision models. Connects trials, names every clinical leap, and attaches objections directly to what they challenge. See [The argument graph](https://oncobase.io/claims/docs/argument-graph).
4. **Reasoning kernel (`gradeClaim` + `eligibilityOf` + `SAFETY_GATES`)** — 373 clinical dimensions, 90,077 GRADE ledger entries, 95 safety gates, 4,825 option pairs. Deterministic TypeScript rules (no LLM, no made-up belief probabilities). See [The reasoning kernel](https://oncobase.io/claims/docs/kernel).
5. **Decision compiler (`EligibilityProgram` + `ToolCard`)** — 76 compiled aids (0 hand-written served), 943 cards, 2,571 verbatim quotes, 198 compiled safety rules. Proves every card reachable and ships a tiny browser program with zero graph imports. See [The decision compiler](https://oncobase.io/claims/docs/compiler).

## The question and the papers

Someone with Stage II or III triple-negative breast cancer (TNBC) finishes pre-surgery chemotherapy plus immunotherapy (pembrolizumab, KEYNOTE-522 schedule), has surgery, and still has invasive cancer left behind (residual disease, no inherited *BRCA* variant). Should they add oral **capecitabine** after surgery?

Answering honestly requires reconciling several very different papers:

- **CREATE-X** (Masuda et al., *N Engl J Med* 2017) — landmark randomized trial where adjuvant capecitabine lowered the risk of death in residual TNBC, but enrolled 2007–2015 before neoadjuvant immunotherapy existed.
- **SYSUCC-001** and **GEICAM/CIBOMA** — companion pre-immunotherapy randomized trials pointing in different directions (SYSUCC-001 positive for DFS with 10-year OS HR `0.67`, 95% CI `0.45–1.01`; GEICAM/CIBOMA overall negative, OS HR `0.92`, 95% CI `0.66–1.28`).
- **Retrospective cohorts and trial registries** — four observational series (Strahan, Ma/Henan, Tavares, Graciano) with mixed survival estimates, plus dated PubMed and ClinicalTrials.gov searches confirming no randomized trial has tested capecitabine *after* neoadjuvant pembrolizumab.

## From a quote to a PaperResult

Before storing any number, OnCo pins down the exact sentence from Masuda et al., *N Engl J Med* 2017 (PMID `28564564`, DOI `10.1056/NEJMoa1612645`, `source.section: "abstract"`):

> "Among patients with triple-negative disease, the rate of disease-free survival was 69.8% in the capecitabine group versus 56.1% in the control group (hazard ratio for recurrence, second cancer, or death, 0.58; 95% CI, 0.39 to 0.87), and the overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90)."

`check-results.ts` verifies that `0.52`, `0.30`, and `0.90` appear verbatim in `source.text`. Because the abstract states neither the clock origin nor the subgroup size, OnCo stores `timeOrigin: "not-stated"` rather than guessing, emitting `PaperResult` `create-x-os-hr-tnbc` ([`src/data/paper-results-tnbc-residual-2026-12.json`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/paper-results-tnbc-residual-2026-12.json#L181-L209)).

## Mapping it with a ResultBinding

OnCo separates `PaperResult` (immutable extraction in the paper's own wording, carrying the raw numbers and verbatim quote) from `ResultBinding` ([`src/data/reasoning/tnbc-residual/bindings.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/bindings.ts#L29-L85)), which maps `create-x-os-hr-tnbc` into the 373-dimension `Situation` vocabulary: `cancer: "breast-cancer"`, `receptorStatus: ["triple-negative"]`, `phase: ["post-neoadjuvant"]`, `pathologicResponse: ["rcb-i", "rcb-ii", "rcb-iii", "residual-class-not-stated"]`, `neoadjuvantImmunotherapy: ["not-given"]` (from UMIN000000843, 2007–2015), `endpoint: "overall-survival"`, `intervention: ["capecitabine"]`, and `comparatorKind: "observation"`. Dimensions the abstract omits (`clinicalStage`, `germlineBrca`) stay open. Cohort `create-x-tnbc` nests inside `create-x-itt` (`n: 910`, `trial: "create-x"`), inheriting its quoted protocol enrolment bounds.

## Claims, assumptions, and defeaters

- **Direct effect claim (`capecitabine-os-residual-tnbc-without-io`)** ([`claims-capecitabine.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L39-L55)): scoped to `neoadjuvantImmunotherapy: ["not-given"]`, combining CREATE-X (`create-x-os-hr-tnbc`) and SYSUCC-001 (`sysucc-001-os-hr-fas-10y`) as `supports` alongside GEICAM/CIBOMA (`geicam-ciboma-os-hr-itt`) as `disputes`, with explicit `applicability` notes for every dimension gap.
- **Translation claim (`capecitabine-effect-carries-over-after-io`)** ([`claims-capecitabine.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L149-L189)): bridges into `neoadjuvantImmunotherapy: ["given"]` using `premises` (the two pre-IO direct claims plus dated absence claim `no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab`), two typed transfer assumptions (`ratio-holds-after-io` with `kind: "effect-homogeneity"`, `carries: "relative-effect"`, `failsTo: "no-effect"`; and `dfs-benefit-points-to-survival` with `kind: "endpoint-equivalence"`, `carries: "direction-only"`), and 4 retrospective observational cohorts.
- **Open undercutting defeater (`capecitabine-after-io-extrapolation-untested`)** ([`defeaters.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/defeaters.ts#L85-L92)): `kind: "undercutting"`, `status: "open"`, targeting `{ claim: "capecitabine-effect-carries-over-after-io", assumption: "ratio-holds-after-io" }` based on `no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab`.
- **Decision option (`opt-tnbc-adjuvant-capecitabine`)** ([`decision.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/decision.ts#L38-L73)): wires 5 `argumentsFor`, 6 `argumentsAgainst`, and 1 open uncertainty inside `tnbc-residual-adjuvant-decision` (8 options; 0 of 28 pairs head-to-head).

## Grading certainty deterministically

`gradeClaim("capecitabine-os-residual-tnbc-without-io")` runs deterministic TypeScript rules (no LLM, no numeric probabilities on belief): starts `high` (randomized evidence) and steps down once per GRADE domain (`−1` risk-of-bias for unprespecified subgroup / post-hoc analysis, `−1` indirectness for `clinicalStage`/`pathologicResponse`/`phase` departures, `−1` inconsistency for the disputing GEICAM/CIBOMA RCT) to `very-low`.

For the translation claim `capecitabine-effect-carries-over-after-io`, `projectClaim` and `standing` start `low` (4 observational cohorts), drop `−1` indirectness to `very-low` (logging `0` steps for duplicate indirectness defeaters), mark `ratio-holds-after-io` `contested` (while `dfs-benefit-points-to-survival` stays `unchallenged`), and tally `3` open doubts and `32` accepted residual doubts. Companion passes handle three-valued `eligibilityOf` (`applies` / `ineligible` / `undetermined`) and `95` separate safety gates.

## Compiling into a browser card

`tnbc-after-chemotherapy` ([`src/data/compiled-tools/tnbc-after-chemotherapy.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/compiled-tools/tnbc-after-chemotherapy.ts)) compiles 3 questions (`response`, `brca`, `pembro`) and 11 cards across 24 answer combinations into a 2,323-byte `EligibilityProgram` with zero browser graph imports. For card `capecitabine`:

- Replaces the rounded hand-written phrase ("about 79 in 100") with CREATE-X's exact `78.8%` vs `70.3%` and embeds both verbatim CREATE-X quotes.
- Proves reachability with witness `{ response: "rcb1", brca: "none", pembro: "yes" }` and branch program `rel: "dmmmdmdmmmmm"`.
- Attaches `CardEvidenceMeta`: `tier: "very-low"` (`weakest-claim`), `7` linked claims, `12` cited PubMed papers, and `4` open defeaters (including `capecitabine-after-io-extrapolation-untested`).

## Go deeper

- [The reasoning kernel](https://oncobase.io/claims/docs/kernel) — interactive module explorer, certainty tier breakdown, and full specification.
- [The decision compiler](https://oncobase.io/claims/docs/compiler) — interactive `m`/`d`/`o` `EligibilityProgram` evaluator, compile invariants, and safety rule pack.
- [Explorer](https://oncobase.io/claims/docs/explorer) — as-built deployment, Convex editions, live sync status, and full [measured scale](https://oncobase.io/claims/docs/explorer#measured-scale) tables.
