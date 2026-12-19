# OnCo architecture

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/ARCHITECTURE.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ARCHITECTURE.md). Page: https://oncobase.io/claims/docs/architecture

OnCo is a public oncology reference in which every figure traces back to the exact sentence of the paper, label, or guideline it was read from. End to end, the system transforms **papers -> evidence IR -> argument graph IR -> reasoning kernel -> compiled decision aids**, keeping each intermediate representation typed, inspectable, and verified by deterministic checks. Each part has a dedicated document, and the [measured scale](#measured-scale) table below gives the size of every part at OnCo `056486323` with the command that reproduces it.

All worked-example IDs, figures, verbatim source spans, file paths, and counts on this page are verified against OnCo commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08) (corpus counts measured at `056486323`).

## The parts

| Stage | Intermediate representation (IR) | Scale at `056486323` | Enforced invariant | Deep dive |
| --- | --- | --- | --- | --- |
| 1. Parsed paper & ingestion | Verbatim source span (`section`, `location`, `text`) + extraction pool + span verifier | 4,360 papers · 293 registered pools · 1,176 ledger events | Every number in a result appears in its quoted source; verifier refetches its own copy. | [Ingestion](https://oncobase.io/claims/docs/ingestion) |
| 2. Evidence IR | `PaperResult` + catalogue `Entity` + `ResultBinding` + `Cohort` (`EnrolmentEnvelope`) | 70,579 results · 26,765 entities · 26,493 bindings · 6,731 cohorts | Citable results have unique ids; bindings leave unstated dimensions open. | [The argument graph](https://oncobase.io/claims/docs/argument-graph) |
| 3. Argument graph IR | `Claim` + `EvidenceLine` + `TransferAssumption` + `Defeater` + `DecisionModel` | 26,879 claims · 29,208 lines · 105 typed assumptions · 26,220 defeaters · 77 models | 89 gate tests enforce acyclic premises, non-superseded support, and bridged assumption gaps. | [The argument graph](https://oncobase.io/claims/docs/argument-graph) |
| 4. Reasoning kernel | `lineGaps`, `doubts`, `gradeClaim` ledger, 3-valued `eligibilityOf`, `compareOptions`, `SAFETY_GATES`, `ClaimProjection` | 373 dimensions · 90,077 ledger steps · 95 safety gates · 4,825 pairs | Deterministic, no LLM, no numeric probabilities on belief; 96.5% of pairs stay unranked. | [The reasoning kernel](https://oncobase.io/claims/docs/kernel) |
| 5. Compiled decision aids | `ToolCard` (verbatim quotes) + `CardEvidenceMeta` + `EligibilityProgram` (`m`/`d`/`o`) + compiled safety rules | 76 compiled aids (0 hand-written served) · 943 cards · 2,571 quotes · 198 safety rules | 64 `throw` sites stop drift; bounded search (2,000,000 steps) proves every card reachable; 0 graph imports in browser. | [The decision compiler](https://oncobase.io/claims/docs/compiler) |

| Part | What it is | Document |
| --- | --- | --- |
| Catalogue | Typed records for cancers, drugs, trials, papers and 17 other kinds, with links checked in both directions. | This page, [From a record to a page](#from-a-record-to-a-page) |
| Paper results | One row per reported estimate, with the verbatim source span it was read from. | [Ingestion](https://oncobase.io/claims/docs/ingestion) |
| Argument graph | Bindings, cohorts, claims, evidence lines, typed assumptions, defeaters, model inputs and decision models. | [The argument graph](https://oncobase.io/claims/docs/argument-graph) |
| Reasoning kernel | The program that reads the graph: applicability gaps, doubts, certainty grades, eligibility, option comparison and safety gates. | [The reasoning kernel](https://oncobase.io/claims/docs/kernel) |
| Decision compiler | Turns a decision model into an interactive decision aid whose cards quote their sources. | [The decision compiler](https://oncobase.io/claims/docs/compiler) |
| Ingestion | Pools of papers assigned through a ledger, extracted, verified against the source text and merged. | [Ingestion](https://oncobase.io/claims/docs/ingestion) |
| Convex store | Revisions, changesets and immutable editions of the same records, plus the Explorer read model. | [Convex overview](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/README.md) |
| Explorer | A separate client that reads the Convex store through public queries. | [How the Explorer reads Convex](https://oncobase.io/claims/docs/explorer) |
| Evaluations | Probe suites with floors that only rise, and an archive of every run. | [Evaluation registry](https://oncobase.io/claims/docs/evals) |
| Ask | Deterministic question answering over the catalogue and the graph. | [Ask OnCo](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ASK.md) |

## End-to-end IR trace: two real examples

Every clinical claim and decision card passes through the same five intermediate representations. The two worked examples below come directly from OnCo commit `36f4e04d4` and contrast cross-era translation (typed assumptions + open defeater + `CardSpec` aid) with multi-option clinical branching (full-text span + `supersedes` chain + 3-valued eligibility + `m`/`d`/`o` browser program).

### Example 1: Residual TNBC (`CREATE-X` -> `capecitabine-effect-carries-over-after-io` -> `tnbc-after-chemotherapy`)

1. **Parsed paper & ingestion IR** — Entity `paper-create-x-adjuvant-capecitabine-nejm-2017` (Masuda et al., *N Engl J Med* 2017; PMID `28564564`, DOI `10.1056/NEJMoa1612645`), `source.section: "abstract"` ([`src/data/paper-results-tnbc-residual-2026-12.json`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/paper-results-tnbc-residual-2026-12.json#L181-L209)):
   > "Among patients with triple-negative disease, the rate of disease-free survival was 69.8% in the capecitabine group versus 56.1% in the control group (hazard ratio for recurrence, second cancer, or death, 0.58; 95% CI, 0.39 to 0.87), and the overall survival rate was 78.8% versus 70.3% (hazard ratio for death, 0.52; 95% CI, 0.30 to 0.90)."
   - `check-results.ts` verifies `0.52`, `0.30`, and `0.90` appear verbatim in `source.text`. Because the abstract gives no clock origin or subgroup size, `timeOrigin` is stored explicitly as `"not-stated"`.
2. **Evidence IR** — `PaperResult` `create-x-os-hr-tnbc` (`kind: "relative-effect"`, `measure: "hazard-ratio"`, `estimate: 0.52`, 95% CI `0.30` to `0.90`, `groupBasis: "assigned-treatment"`), bound by `ResultBinding` ([`src/data/reasoning/tnbc-residual/bindings.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/bindings.ts#L80-L92)) to `breast-cancer`, `receptorStatus: ["triple-negative"]`, `phase: ["post-neoadjuvant"]`, `neoadjuvantImmunotherapy: ["not-given"]` (leaving `clinicalStage` open). Cohort `create-x-tnbc` nests inside `create-x-itt` (`n: 910`, `trial: "create-x"`), inheriting its quoted protocol `EnrolmentEnvelope` (`ecogMax: 1`, `ageMin: 20`, `ageMax: 74`, `cns: "excluded"`, `renalMinCrCl: 50` exclusive).
3. **Argument graph IR** — Direct effect claim `capecitabine-os-residual-tnbc-without-io` ([`claims-capecitabine.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L39-L55)) combines supporting RCT lines from CREATE-X and SYSUCC-001 with a disputing RCT line from GEICAM/CIBOMA. Translation claim `capecitabine-effect-carries-over-after-io` ([`claims-capecitabine.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/claims-capecitabine.ts#L149-L189)) carries that premise into `neoadjuvantImmunotherapy: ["given"]` via two typed assumptions (`ratio-holds-after-io`, kind `effect-homogeneity`, `bridges: ["neoadjuvantImmunotherapy"]`, `carries: "relative-effect"`, `failsTo: "no-effect"`; and `dfs-benefit-points-to-survival`, kind `endpoint-equivalence`). Open undercutting defeater `capecitabine-after-io-extrapolation-untested` ([`defeaters.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/tnbc-residual/defeaters.ts#L85-L92)) targets `ratio-holds-after-io` directly. Both claims sit under option `opt-tnbc-adjuvant-capecitabine` in `DecisionModel` `tnbc-residual-adjuvant-decision` (8 options; 0 of 28 pairs head-to-head).
4. **Reasoning kernel IR** — `gradeClaim("capecitabine-os-residual-tnbc-without-io")` starts `high` and records three −1 ledger steps: `risk-of-bias` (post-hoc / unprespecified subgroup), `indirectness` (`clinicalStage`, `pathologicResponse`, `phase`), and `inconsistency` (1 disputing RCT line) -> `very-low`. The translation claim `capecitabine-effect-carries-over-after-io` starts `low` (4 observational lines) -> −1 `indirectness` -> `very-low`, with `ratio-holds-after-io` marked `contested`, `1` open defeater, `3` open doubts, and `32` accepted residual doubts across claim and premises.
5. **Compiled decision aid IR** — `tnbc-after-chemotherapy` ([`src/data/compiled-tools/tnbc-after-chemotherapy.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/compiled-tools/tnbc-after-chemotherapy.ts)) compiles with `CardSpec`s to replace a hand-written aid (3 questions, 11 cards, 24 answer combinations, 2,323-byte `EligibilityProgram`). Card `capecitabine` has witness `{ response: "rcb1", brca: "none", pembro: "yes" }`, branch program `rel: "dmmmdmdmmmmm"`, verbatim CREATE-X quotes, and `CardEvidenceMeta` reporting `tier: "very-low"` (`weakest-claim`), `12` cited PubMed papers, and `4` open defeaters.

### Example 2: Stage III NSCLC (`PACIFIC` 5-year update -> `wave9h-pacific-os-hr-claim` -> `nsclc-stage3-decision`)

1. **Parsed paper & ingestion IR** — Entity `paper-spigel-pacific-five-year-survival-jco-2022` (Spigel et al., *J Clin Oncol* 2022; PMID `35108059`, `PMC9015199`, DOI `10.1200/JCO.21.01308`), `source.section: "full-text"`, `source.location: "Results"` ([`src/data/paper-results-lung.json`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/paper-results-lung.json#L1-L50)):
   > "Updated OS was consistent with the primary analysis, with a 28% reduction in the risk of death with durvalumab versus placebo (stratified HR, 0.72; 95% CI, 0.59 to 0.89; Fig 2A)."
   - Carries a separate verbatim `context` span for median follow-up (`34.2` months all-patients, `61.6` months censored). `verify-fulltext-spans.ts` refetches `PMC9015199` independently to confirm the quotation.
2. **Evidence IR** — `PaperResult` `wave9h-pacific-os-hr` (`estimate: 0.72`, 95% CI `0.59` to `0.89`, `timeOrigin: "randomization"`, `analysis: "exploratory"`, `analysisSet: "intention-to-treat"`, Cox model stratified by age/sex/smoking history) with `supersedes: "siii-pacific-update"` (replacing the earlier HR `0.69` cut). Bound to `nsclc` stage III, `durvalumab(consolidation-after-concurrent-chemoradiotherapy)` vs `placebo`, cohort `wave9h-pacific-itt` (`n: 713`, `trial: "pacific"`).
3. **Argument graph IR** — Claim `wave9h-pacific-os-hr-claim` combines `wave9h-pacific-os-hr` with companion median and 5-year landmark lines from the same cohort (carrying `overlapNote`s so `independentCohorts` remains `1`), paired with 3 residual undercutting defeaters (`siii-egfr-limit`, `siii-pacific-schedule`, `wave9h-pacific-os-hr-limitation`) and NICE NG122 practice claim `nsclc-ng122-durvalumab-after-chemoradiotherapy` inside option `siii-pacific` of `nsclc-stage3-decision` ([`src/data/reasoning/nsclc-stage3/decision.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/nsclc-stage3/decision.ts#L9-L50): 11 options, 55 pairs — only 1 head-to-head pair `siii-standard` vs `siii-high`, 54 incomparable).
4. **Reasoning kernel IR** — `gradeClaim("wave9h-pacific-os-hr-claim")` starts `high` -> −1 `risk-of-bias` (exploratory analysis) -> −1 `indirectness` (`siii-egfr-limit`; additional indirectness defeaters log `0` steps so no domain is double-counted) -> `low`. For `{ surgery: "no", treatment: "together", driver: "neither", pdl1: "unknown" }`, three-valued `eligibilityOf` marks `siii-pacific` and `siii-low` as `undetermined` (`dependsOn: ["PD-L1 tumour proportion score"]`) while `siii-review-pathway` and `siii-gem` return `applies`. Separately, `priorIld: ["history-of-ild"]` fires safety gate `ild-checkpoint` (`warning`) on `durvalumab` without altering its evidence verdict.
5. **Compiled decision aid IR** — `nsclc-stage3-decision` ([`src/lib/compiled-decision-tools.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/compiled-decision-tools.ts#L2427-L2469)) compiles directly from the decision model (4 questions, 11 cards, 240 answer combinations, 1,618-byte `EligibilityProgram`, 3 incomparable pairs flagged). Card `siii-pacific` holds branch program `rel: "mdodmddoddmommdo"`, reachability witness `{ surgery: "no", treatment: "together", driver: "neither", pdl1: "high" }`, 6 verbatim quotes, and `CardEvidenceMeta` (`tier: "low"`, `tierRule: "strongest-argument-for"`, 3 cited PubMed papers).

## How the reasoning kernel works

"Kernel" is a role played by several pure TypeScript modules under [`src/lib/reasoning/`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning), not a single file. Only [`projection.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/projection.ts) carries the word in its header ("the claim projection kernel"), and it grades nothing itself. The program is fully deterministic: it calls no language model, places no numeric probability on belief, and leaves pairs without a head-to-head trial explicitly incomparable.

- **Read & detect**: `situation.ts` (373-dimension vocabulary: within, overlapping, disjoint) and `argument.ts` (`ArgumentGraph`: `lineGaps`, `doubts`, `standing`; 20,173 metadata-derived doubts at `056486323`).
- **Grade & compare**: `reasoner.ts` (`gradeClaim` GRADE ledger with 90,077 entries, `compareOptions`, `validatePlan`), `transferability.ts` (105 typed assumptions, 0 audit issues, `whatIfFails`, `composeEstimate`), and `decision.ts` (three-valued `eligibilityOf` + `minimalMissingDimensions`).
- **Safety & project**: `patient-safety.ts` (95 `SAFETY_GATES`, `unreadFactsFor`, kept separate from evidence verdicts), `tumor-board.ts` (strata by head-to-head dominance only, 21 `SITUATION_EXCLUSIONS`), and `projection.ts` (one cached `ClaimProjection` and `ModelOverview` per surface).
- **Measured shape at `056486323`**: Across 26,879 graded claims — 296 high (1.1%), 4,792 moderate (17.8%), 9,058 low (33.7%), 10,775 very low (40.1%), 1,958 untested (7.3%). Across 4,825 option pairs in 77 models — 171 head-to-head (3.5%) and 4,654 incomparable (96.5%). See [The reasoning kernel](https://oncobase.io/claims/docs/kernel).

## How the decision compiler works

No served decision aid is written by hand. [`compileDecisionModelToTool`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/decision-compiler.ts) lowers all 77 decision models through 76 configs into 76 compiled aids (943 cards, 2,571 verbatim quotes, 378 questions, 0 hand-written aids served):

1. **Lower model + config**: `distinguishingDimensions` derives required questions; cards inherit option titles, summaries, and verbatim spans.
2. **Compile-time invariant checks**: 64 `throw new Error` sites fail the build if a distinguishing dimension is unasked, a quote is altered or word-clipped, a branch is uncarded, or a card mixes models.
3. **Bounded guided reachability**: Proves every card reachable via a verified witness within `SEARCH_BUDGET = 2,000,000` steps without enumerating answer spaces up to `2,488,320` combinations (7 aids exceed 20,000 combinations; 59 have reachable coverage cards).
4. **Browser-safe JSON (`EligibilityProgram`)**: `clientTool` emits a compact `m` (inside) / `d` (contradicts) / `o` (open) character table per branch, plus `buildCardEvidenceMeta` from `projection.ts`. For `siii-pacific` in `nsclc-stage3-decision`, the 16-character string `mdodmddoddmommdo` encodes all 4 questions (`surgery`: `mdo`, `treatment`: `dmddo`, `driver`: `ddmo`, `pdl1`: `mmdo`) so `runProgram` evaluates `applies`, `undetermined`, or `ineligible` in the browser with zero graph imports (`client-bundle.test.ts`).
5. **Compiled safety rules**: [`safety-rules-compiled.ts`](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/safety-rules-compiled.ts) lowers safety tables into 198 declarative JSON rules (106 warning, 75 hold, 17 contraindicated across 7 families), SHA-256 pinned in `proof-v2.ts`. See [The decision compiler](https://oncobase.io/claims/docs/compiler).

## As built

1. **Convex is the source of truth for content.** The owner decided this on 16 December 2026. Content means
   the catalogue entities (kind `entity`), the full-text result rows (`paper-result`), the argument graph
   (`claim`, `defeater`, `binding`, `cohort`, `decision-model`, `model-input`, `consumer`, `slice` and
   `cohort-protocol`), the ingestion ledger and operations telemetry. Convex checks each body against the
   schemas this repository defines (`EntitySchema`, `PaperResultSchema`, `GRAPH_SCHEMAS`) and records each
   export as an immutable edition (`dataEditions`) with SHA-256 manifest and content hashes.
   The ledger still defaults to the file `docs/ingestion/ledger.jsonl` (`ONCO_LEDGER_SOURCE=file`).
   Its switch is tracked on the same status page.
2. **Git holds the software and one pin.** Code, Zod schemas, tests, the interface, documentation and
   `convex-edition.lock.json`, which names the edition a build reads.
3. **The static site** is a Next.js export (`next.config.ts`: `output: "export"`). Content pages make
   no database call in the browser. With `ONCO_CONTENT_SOURCE=convex-edition` the build reads the pinned
   edition. Without it the build reads the content modules under `src/data/`, which is the default.
4. **The Explorer** (`packages/convex-explorer/`) is a separate Vite app. It reads only public Convex
   queries and two public actions (an article reader and a query parser), and it ships no corpus. A hosted deployment serves it at
   `onco.jlast.io`. See [what is live](#what-is-live).
5. **One static page crosses the line:** `/admin/ops/` reads `ops:dashboard` in the browser when
   `NEXT_PUBLIC_OPS_CONVEX_URL` is set, and the committed snapshot `public/ops-dashboard.json` otherwise.
6. **The Convex tooling has one runtime.** The command-line tools in `packages/convex-mirror/src/` and
   the Explorer in `packages/convex-explorer/` run on Bun and TypeScript.

**The switchover is not finished.** Records are still edited in the content modules under `src/data/`, and
both the static build and the Explorer sync read them from the checkout. [Cutover status](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/CUTOVER.md)
lists what has landed, with the evidence for each line, and what still waits.

### From a record to a page

By default, [the corpus entry point](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/index.ts) supplies `ALL_INPUTS`. With the edition
flag set, [the loader](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/convex-edition.ts) checks the local files against the
[pin](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/convex-edition.lock.json) and supplies the entities, paper results and argument graph inputs.
The loader makes no network request. A missing or invalid cache stops the build.

The [entity schema](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/schema.ts) re-exports `KINDS`, `KIND_META` and `REL_FIELDS` from
[kinds.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/kinds.ts). They define the record types, how to name them and which fields
link records. [graph.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/graph.ts) validates the records, rejects duplicate ids and
dangling references, and builds indexes by id and kind. It derives backlinks from outgoing links.

The [argument graph](https://oncobase.io/claims/docs/argument-graph) connects reported results to claims and decision options.
A single paper entity can have many result rows. A claim can draw on several results.
These graphs answer different questions, so their counts stay separate.

The [build scripts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/package.json) run `build:api` before `next build`.
[build-api.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/build-api.ts) writes the catalogue, per-record files, schema and metadata
under `public/api/v1/`. [build-reasoning-api.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/build-reasoning-api.ts) writes the graded
claims and decision models, [build-lineage-api.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/build-lineage-api.ts) the provenance files
and [build-ask.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/build-ask.ts) the [Ask](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ASK.md) index. [Next.js](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/next.config.ts) exports
the pages and assets to `out/`. [vercel.json](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/vercel.json) sets caching and cross-origin headers for
the [static API](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ACCESS.md).

[The release script](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/ship.sh) runs checks, pushes the commit, requests a remote build
and verifies the live release. [The classifier](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/change-class.ts) reports product and
data changes for [releases](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/PRODUCT-APPROVAL.md) and rejects product changes in data-only jobs.
The [edition command](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/src/edition-cutover.ts) and
[Explorer sync](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/src/explorer-sync.ts) run separately from the release.
Publishing an edition in Convex does not change the pin in Git.

### What a browser reads

On the static site, browsers read exported pages and static API files with either build input.
Decision aids run in the browser from a compiled [eligibility program](https://oncobase.io/claims/docs/compiler#what-the-browser-receives),
so they never load the graph.

The [Explorer](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/README.md) subscribes to public Convex queries for the
catalogue, claims, slices, conflicts, editions, the ingest queue, the research board, the evaluation
archive and operations. The [query guide](https://oncobase.io/claims/docs/explorer) lists each one with its limits.

[OpsDashboard](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/components/OpsDashboard.tsx) passes `NEXT_PUBLIC_OPS_CONVEX_URL` to
[loadOps](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/ops-dashboard.ts). If configured, the browser tries `ops:dashboard`.
If the setting is absent or the query fails, it reads `public/ops-dashboard.json`.
A live response can also use the dated snapshot for missing effort, trend or evaluation sections.
If both sources fail, the [dashboard](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ops/README.md) reports the failure.

### What is live

Checked on 18 December 2026 at about 12:00 PM PT with the commands under [Read the sync](#read-the-sync).

- `https://onco.jlast.io/build-id.txt` returned `f947af7b3`, an ancestor of the commit measured below.
  No file under `packages/convex-explorer/` changed between the two.
- The deployment that page reads reported published edition 23, synced from commit `6d316a602` at
  11:01 AM PT the same day. The [second column](#measured-scale) of the table gives its totals.
- The static export was not checked from this fork. Its build still reads `src/data/` by default.

## Measured scale

The Git column was measured on Modal at `056486323` on 18 December 2026. The Explorer column is the
hosted sync of `6d316a602`, read from the public query the same day. The Explorer was 34 commits behind the
Git column, most of them ingestion, so the two differ. Each row names its command.

| Measure | Git `056486323` | Explorer sync `6d316a602` | Command |
| --- | ---: | ---: | --- |
| **All entities** | 26,765 | 26,745 | [`npm run validate`](#validate-entities), [overview](#read-the-sync) |
| Entity kinds | 21 | not read | [`npm run validate`](#validate-entities) |
| Entity · `trial` | 6,950 | not read | [`npm run validate`](#validate-entities) |
| Entity · `paper` | 4,360 | not read | [`npm run validate`](#validate-entities) |
| Entity · `term` | 2,244 | not read | [`npm run validate`](#validate-entities) |
| Entity · `institution` | 2,186 | not read | [`npm run validate`](#validate-entities) |
| Entity · `company` | 1,812 | not read | [`npm run validate`](#validate-entities) |
| Entity · `drug` | 1,770 | not read | [`npm run validate`](#validate-entities) |
| Entity · `target` | 1,718 | not read | [`npm run validate`](#validate-entities) |
| Entity · `person` | 1,684 | not read | [`npm run validate`](#validate-entities) |
| Entity · `idea` | 1,274 | not read | [`npm run validate`](#validate-entities) |
| Entity · `technology` | 972 | not read | [`npm run validate`](#validate-entities) |
| Entity · `cancer` | 476 | not read | [`npm run validate`](#validate-entities) |
| Entity · `journal` | 261 | not read | [`npm run validate`](#validate-entities) |
| Entity · `protocol` | 243 | not read | [`npm run validate`](#validate-entities) |
| Entity · `collection` | 214 | not read | [`npm run validate`](#validate-entities) |
| Entity · `year` | 180 | not read | [`npm run validate`](#validate-entities) |
| Entity · `pathway` | 110 | not read | [`npm run validate`](#validate-entities) |
| Entity · `biomarker` | 104 | not read | [`npm run validate`](#validate-entities) |
| Entity · `pairing` | 86 | not read | [`npm run validate`](#validate-entities) |
| Entity · `bottleneck` | 56 | not read | [`npm run validate`](#validate-entities) |
| Entity · `roadmap` | 45 | not read | [`npm run validate`](#validate-entities) |
| Entity · `section` | 20 | not read | [`npm run validate`](#validate-entities) |
| **All evidence rows** | 158,147 | 155,775 | [Git count](#count-the-git-corpus), [overview](#read-the-sync) |
| Evidence · `paper-result` | 70,579 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `claim` | 26,879 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `binding` | 26,493 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `defeater` | 26,220 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `cohort` | 6,731 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `model-input` | 920 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `consumer` | 141 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `decision-model` | 77 | not read | [Git count](#count-the-git-corpus) |
| Evidence · `slice` | 72 | 72 | [Git count](#count-the-git-corpus), [overview](#read-the-sync) |
| Evidence · `cohort-protocol` | 35 | not read | [Git count](#count-the-git-corpus) |
| Explorer edges | 394,778 | 394,625 | [Git count](#count-the-git-corpus), [overview](#read-the-sync) |
| Papers with any result | 2,385 | not read | [Graph count](#count-the-graph) |
| Papers with full-text results | 1,557 | 1,545 | [Git count](#count-the-git-corpus), [overview](#read-the-sync) |
| Results with a source conflict | 2,529 | 2,444 | [Git count](#count-the-git-corpus), [overview](#read-the-sync) |
| Distinct PMIDs with conflicts | 580 | 568 | [Git count](#count-the-git-corpus), [overview](#read-the-sync) |
| Open defeaters | 13,775 | 13,698 | [Git count](#count-the-git-corpus), [overview](#read-the-sync) |

Add the entity kinds to reproduce the entity total and the evidence kinds to reproduce the evidence
total. The remaining measures describe the same records and should stay out of both sums.
"Not read" means this refresh did not read that breakdown from the hosted deployment.

- **Edges** count outgoing links and incoming references after deduplication and the per-entity cap
  in [buildEdgesForEntity](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/src/explorer-sync.ts). A relationship can
  appear from both ends.
- **Full text** counts paper entities with a result whose source location is present and does not
  start with the word “abstract”, ignoring case. This count says nothing about which files are archived.
- **Conflicts** count result rows with a `sourceConflict.note` and the distinct PubMed identifiers
  (PMIDs) for those rows. **Open defeaters** count records with `status` equal to `open`.

The concept documents carry the counts for their own part, measured at the same commit:
[graph](https://oncobase.io/claims/docs/argument-graph#measured-at-the-tip), [kernel](https://oncobase.io/claims/docs/kernel#measured-at-the-tip),
[compiler](https://oncobase.io/claims/docs/compiler#measured-at-the-tip) and [ingestion](https://oncobase.io/claims/docs/ingestion#measured-at-the-tip).

### Validate entities

Run `npm run validate` on Modal at the Git commit in the table.
[validate.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/validate.ts) prints the total and the count for each entity kind.

### Read the sync

With `VITE_CONVEX_URL` set to the public query origin of the deployment, read the totals from
[explorer:overview](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/convex/explorer.js). Check `commit` and `syncedAt`
before comparing. The [status command](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/src/explorer-sync.ts)
`bun run packages/convex-mirror/src/explorer-sync.ts status` prints selected totals.

```sh
curl -fsS https://onco.jlast.io/build-id.txt
curl -fsS -X POST "$VITE_CONVEX_URL/api/query" -H 'content-type: application/json' \
  -d '{"path":"explorer:overview","args":{},"format":"json"}' \
  | jq '{tip: .value.tip, stats: (.value.stats | del(.slices))}'
```

### Count the Git corpus

<details>
<summary>Reproduce the table on Modal from the repository root, without writing to Convex</summary>

Load the reasoning registry before counting paper results so the contributions from ingestion pools
are present. The command uses the same collection names and edge builder as the sync.

```sh
node --import tsx --input-type=module -e '
import {createRequire} from "node:module"
const require = createRequire(import.meta.url)
const {namedSlices, argumentData, decisionModels} = require("./src/data/reasoning")
const {cohortProtocols} = require("./src/data/reasoning/enrolment-envelopes-pool-closure-2026-12")
const {paperResults} = require("./src/data/paper-results")
const {graph, outgoing} = require("./src/lib/graph")
const {buildEdgesForEntity} = await import("./packages/convex-mirror/src/explorer-sync.ts")
const {COLLECTIONS} = require("./packages/convex-mirror/convex/lib/collections")
const g = graph(), entities = {}, evidence = {}, results = Object.values(paperResults).flat()
let edges = 0, fullTextPapers = 0
for (const e of g.entities) {
  entities[e.kind] = (entities[e.kind] ?? 0) + 1
  const incoming = [...g.incoming(e.id).values()].flat()
  edges += buildEdgesForEntity(e.id, outgoing(e), incoming, id => g.get(id)).capped.length
  if (e.kind === "paper" && paperResults[e.pmid]?.some(r => r.source?.location && !/^abstract\b/i.test(r.source.location))) fullTextPapers++
}
for (const [field,kind] of Object.entries(COLLECTIONS)) evidence[kind] = (field === "decisions" ? decisionModels : argumentData[field]).length
evidence.slice = namedSlices.length
evidence["paper-result"] = results.length
evidence["cohort-protocol"] = cohortProtocols.length
console.log(JSON.stringify({entities, evidence, totalEntities:g.entities.length, kinds:Object.keys(entities).length,
  totalEvidenceRows:Object.values(evidence).reduce((a,b)=>a+b,0), totalEdges:edges, fullTextPapers,
  totalConflicts:results.filter(r=>r.sourceConflict?.note).length,
  conflictPapers:Object.values(paperResults).filter(rows=>rows.some(r=>r.sourceConflict?.note)).length,
  totalOpenDefeaters:argumentData.defeaters.filter(d=>d.status==="open").length}))
'
```

</details>

### Count the graph

<details>
<summary>Reproduce the counts in the concept documents on Modal from the repository root</summary>

This prints the argument graph by kind and status, the certainty tier of every claim, the compiled
decision aids and the compiled safety rules. It writes nothing.

```sh
node --import tsx --input-type=module -e '
import {createRequire} from "node:module"
const require = createRequire(import.meta.url)
const {argumentData, decisionModels, argumentGraph, citableResults} = require("./src/data/reasoning")
const {ingestionPools} = require("./src/data/reasoning/ingestion-pools")
const {paperResults} = require("./src/data/paper-results")
const {projectClaim, projectModelOverview} = require("./src/lib/reasoning/projection")
const {DIMENSION_NAMES} = require("./src/lib/reasoning/situation")
const {ENDPOINTS} = require("./src/lib/reasoning/argument-schema")
const tools = require("./src/lib/decision-tools")
const {COMPILED_MODEL_IDS, compiledToolConfig} = require("./src/lib/compiled-decision-tools")
const {boardSafetySource} = require("./src/lib/reasoning/proof-v2")
const {compileSafetyRulePack} = require("./src/lib/reasoning/safety-rules-compiled")
const {SAFETY_GATES} = require("./src/lib/reasoning/patient-safety")
const {SITUATION_EXCLUSIONS} = require("./src/lib/reasoning/tumor-board")
const tally = (xs, key) => xs.reduce((c, x) => (c[key(x)] = (c[key(x)] ?? 0) + 1, c), {})
const g = argumentGraph(), claims = argumentData.claims, lines = claims.flatMap(c => c.evidence)
const results = Object.values(paperResults).flat(), typed = claims.flatMap(c => c.assumptions ?? [])
const projected = claims.map(c => projectClaim(g, c.id)), overviews = decisionModels.map(m => projectModelOverview(g, m))
const configs = COMPILED_MODEL_IDS.map(id => compiledToolConfig(id)), compiled = tools.DECISION_TOOLS.filter(t => tools.isCompiledTool(t))
const pack = compileSafetyRulePack(boardSafetySource(g))
console.log(JSON.stringify({
  results: {rows: results.length, papers: Object.keys(paperResults).length, citable: citableResults().size,
    bySection: tally(results, r => r.source?.section), withSupersedes: results.filter(r => r.supersedes).length},
  graph: {claims: claims.length, byKind: tally(claims, c => c.kind), lines: lines.length, byInference: tally(lines, l => l.inference),
    byDirection: tally(lines, l => l.direction), quoteLines: lines.filter(l => l.quote).length,
    citedResults: new Set(lines.flatMap(l => l.result ? [l.result] : [])).size, searches: claims.reduce((n, c) => n + c.searches.length, 0),
    typedAssumptions: typed.length, typedClaims: claims.filter(c => c.assumptions).length, sentenceAssumptions: claims.filter(c => c.assumption).length,
    defeaters: tally(argumentData.defeaters, d => d.status), defeaterKinds: tally(argumentData.defeaters, d => d.kind),
    bindings: argumentData.bindings.length, cohorts: argumentData.cohorts.length, envelopes: argumentData.cohorts.filter(c => c.envelope).length,
    inputs: tally(argumentData.inputs, i => i.basis), compositions: argumentData.inputs.filter(i => i.composition).length,
    models: decisionModels.length, options: decisionModels.reduce((n, m) => n + m.options.length, 0),
    modelClaims: new Set(overviews.flatMap(o => o.citedClaims)).size},
  kernel: {dimensions: DIMENSION_NAMES.length, endpoints: ENDPOINTS.length, tiers: tally(projected, p => p.tier), starts: tally(projected, p => p.start),
    lowered: projected.filter(p => p.downgrades.length).length, ledgerEntries: projected.reduce((n, p) => n + p.ledger.length, 0),
    computedDoubts: claims.reduce((n, c) => n + g.doubts(c).length, 0), supersededOnly: projected.filter(p => p.supersededOnly).length,
    openDoubtClaims: projected.filter(p => p.openDoubts).length, pairs: tally(overviews.flatMap(o => o.pairs), p => p.relation),
    staleNotes: g.staleNotes().length, assumptionIssues: g.assumptionAudit().length, uncitedNullStrata: g.citeClosure().length,
    safetyGates: SAFETY_GATES.length, impossibleSituations: SITUATION_EXCLUSIONS.length},
  compiler: {configs: configs.length, shadow: configs.filter(c => c.status === "shadow").length, severalModels: configs.filter(c => c.models?.length).length,
    cardSpecs: configs.filter(c => c.cards?.length).length, handWritten: tools.HAND_WRITTEN_DECISION_TOOLS.length, stillServedAsWritten: tools.CLASSIC_DECISION_TOOLS.length,
    served: tools.DECISION_TOOLS.length, cards: compiled.reduce((n, t) => n + t.cards.length, 0), quotes: compiled.reduce((n, t) => n + t.cards.reduce((k, c) => k + c.quotes.length, 0), 0),
    questions: compiled.reduce((n, t) => n + t.inputs.length, 0), largestAnswerSpace: Math.max(...compiled.map(t => t.compiled.space)),
    aboveTwentyThousand: compiled.filter(t => t.compiled.space > 20000).length, coverageCards: compiled.filter(t => t.compiled.gapCard).length,
    incomparablePairs: compiled.reduce((n, t) => n + t.compiled.incomparable.length, 0), safetyRules: pack.rules.length, safetyFamilies: tally(pack.rules, r => r.family), safetySeverities: tally(pack.rules, r => r.severity)},
  ingestion: {registeredPools: ingestionPools.length}}, null, 1))
'
```

</details>

## Target

The [architecture white paper](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/IDEAL-ARCHITECTURE-WHITEPAPER.md) describes how a reader could trace
each conclusion to its evidence and see what changes when a source changes.
The [working-backwards announcement](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/VISION-PRESS-RELEASE.md) describes that intended experience.
The [experiments](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/README.md#what-the-experiments-established) tested export and recovery.
[Cutover status](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/CUTOVER.md) tracks the remaining work before the edition becomes the default.
