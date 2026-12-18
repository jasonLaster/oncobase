# The decision compiler

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/COMPILER.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/COMPILER.md). Page: https://oncobase.io/claims/docs/compiler


A decision aid asks a handful of questions and shows the treatment options that fit the answers, each
quoted from the paper, label or guideline behind it. OnCo does not write these by hand. The decision
compiler builds each one from a [decision model](https://oncobase.io/claims/docs/argument-graph#the-parts) in the argument graph.

The model says which options exist, whom each applies to and which claims argue for and against it.
A short config words the questions. Everything else on the page is derived: the cards, the quotations,
the certainty of each claim and the rule that decides which cards show.

A second compiler in the same spirit turns the safety tables into declarative rules. See
[compiled safety rules](#compiled-safety-rules).

## The pipeline

```mermaid
flowchart LR
  M[Decision model: options, appliesTo, arguments] --> C[compileDecisionModelToTool]
  CF[Compile config: questions, unasked dimensions, card specs] --> C
  G[Argument graph and projection kernel] --> C
  C -->|fails the build| X[Compile error]
  C --> T[Decision tool: cards, quotes, decide, witnesses]
  T --> E[buildCardEvidenceMeta: tier, ledger, open doubts per card]
  T --> CL[clientTool: eligibility program as JSON]
  CL --> B[Browser runs the program, no graph]
  E --> B
```

| File | Role |
| --- | --- |
| [decision-compiler.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/decision-compiler.ts) | The compiler. Two pure functions of an `ArgumentGraph`: `compileDecisionModelToTool` and `buildCardEvidenceMeta`. |
| [compiled-decision-tools.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/compiled-decision-tools.ts) | The registry of configs, one per decision model. Compiles lazily. Server-only, because it reaches the graph. |
| [src/data/compiled-tools/](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/compiled-tools) | Configs kept in their own files, including the nine that replace a hand-written aid. |
| [decision-tools.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/decision-tools.ts) | The list of aids that are served, and `clientTool`, which strips an aid to plain JSON. |
| [decision-tool-core.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/decision-tool-core.ts) | The shared types and the browser's evaluator, `runProgram` and `decideClient`. Imports nothing from the graph. |
| [src/data/decision-tools/](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/decision-tools) | The nine hand-written aids, kept as references. |

## What a compile does

`compileDecisionModelToTool` takes one decision model, or several, and a `CompileConfig`.

1. **Questions.** The questions an aid must ask are the dimensions on which the model's options differ
   (`distinguishingDimensions`). The config words each question and maps every answer to values in the
   [situation vocabulary](https://oncobase.io/claims/docs/kernel#what-it-computes). A dimension the aid does not ask must be listed
   as `unasked` with a reason. An answer may also narrow the cancer to a subtype.
2. **Cards.** Each card is one option of the model. Its title is the option's label. Its plain line
   joins the argument summaries the slice's author wrote. Nothing is written for the card itself.
3. **Quotations.** Each card quotes the verbatim source span of the results its arguments cite, or the
   quoted guideline or label text. A config that excerpts a quotation is checked: the excerpt must
   appear in the source line as written and must not cut a word.
4. **The rule.** `decide` maps a complete set of answers to cards. It is the kernel's
   [three-valued eligibility](https://oncobase.io/claims/docs/kernel#eligibility-three-values) plus each option's required prior
   treatment. A card shows as applying, or as depending on a named open question, or not at all.
5. **Coverage.** When no option applies or may apply, the aid shows a coverage card (`outside-this-model`)
   that states what the model covers and quotes nothing.
6. **Incomparable pairs.** The compiler records every pair of options that no claim compares head to
   head. When two such cards show together, the page says they come from separate trials and are not
   a ranking.

`buildCardEvidenceMeta` then reads, for every card, the claims it rests on and reports their standing:
the certainty tier with the steps that lowered it, the stated doubts nobody has answered, the papers
cited and the registered trials still running. It reads these from the
[projection kernel](https://oncobase.io/claims/docs/kernel#projection-one-view-for-every-surface), so a card says what the reasoning
API and a record page say about the same claim.

### One aid from several models

A config can name further models (`models`). Their options are pooled, each option keeps its home
model, and a card shows options of one model only. Three further controls exist for these aids: a card
can be limited to some answers (`when`), a companion card can state a guideline's silence in place of
the coverage card (`gap`), and a card can show as applying while a named dimension is still open
(`appliesWhileOpen`). Two of the 76 configs read several models.

## What fails a compile

The compiler has 64 `throw` sites (`grep -c "throw new Error" src/lib/reasoning/decision-compiler.ts`).
A compile error stops the build, so a slice cannot drift from its aid. Among them:

- The options turn on a dimension that no question asks and none is named as unasked. Adding an option
  on a new dimension to a slice fails the compile until the config handles it.
- A question sets an unknown dimension or value, two questions set the same dimension, or a dimension
  is both asked and assumed.
- Options require prior treatment and no question asks about treatment history.
- A card quotes an unknown claim, a line that does not exist, or words the line does not hold.
- A card shows options of more than one model, or options with different prerequisites.
- A branch of an option is shown by no card and is not declared uncarded.
- No combination of answers shows a card. A question rules it out everywhere.
- A config with a gap companion leaves some combination of answers with no option card and no companion.

### Reachability without enumeration

An aid that asks ten questions can have millions of combinations of answers. The compiler does not
walk them. For each card it finds one complete set of answers that shows it, by a guided search over
the browser's program, and checks that witness against `decide`. A card with no witness fails the
compile. A second search settles whether any answers reach the coverage card. Both stop after
2,000,000 steps (`SEARCH_BUDGET`) and throw instead of guessing.

## What the browser receives

A compiled tool is a server object. It holds functions and reaches the graph. The interactive page
receives `clientTool(tool)` and the card evidence as JSON, so the browser never loads the graph.

The JSON carries an **eligibility program** (`EligibilityProgram`). For each option and each of its
`appliesTo` branches it holds one character per answer of every question:

| Character | Meaning |
| --- | --- |
| `m` | The answer places the reader inside the branch. |
| `d` | The answer contradicts the branch. |
| `o` | The answer leaves the branch's dimension open, so the option depends on that question. |

`runProgram` reads these to decide each card. This is the kernel's eligibility rule evaluated one
question at a time, which is exact because no two questions set the same dimension.
[decision-compiler.test.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/decision-compiler.test.ts) checks the program against
the server's `decide`: on every combination of answers for an aid with up to 20,000, and above that
on an even stride through the answers plus every card's witness. [client-bundle.test.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/client-bundle.test.ts) guards the boundary, so a client
component cannot import the graph by accident.

## Hand-written aids

Nine aids were written by hand before the compiler existed. A compiled aid now replaces every one of
them. The hand-written versions stay in [src/data/decision-tools/](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/decision-tools) as the
references their replacements were proved equal to, and are not served. Each replacement uses card
specs, a part of the config that lays out cards the way the original did. All 76 aids served are
compiled, and every one of the 77 decision models is compiled into an aid.

## Compiled safety rules

[safety-rules-compiled.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/safety-rules-compiled.ts) applies the same idea to
safety. The [safety gates](https://oncobase.io/claims/docs/kernel#safety-gates) on the tumour board are code, and the profile filter
on the reasoning page carries a browser copy of some of them. A copy can drift. This module compiles
the reviewed safety tables once, as data.

- `compileSafetyRulePack` turns the drug lists, organ thresholds, interaction index and pregnancy label
  readings into a deterministic, JSON-ready pack of declarative rules.
- `evaluateCompiledRules` evaluates one option for one patient against a rule set. It is pure, and the
  same function can run at build time and in a browser.
- `sliceSafetyPack` keeps only the rules a page's drugs can trip. `encodeSafetyPack` gives a compact
  wire form.
- `auditSafetyMirrorCoverage` runs every rule family against every decision model with positive cases,
  negative controls, absent facts, boundary values and conflicting inputs, and reports any disagreement
  between two evaluators.

The file imports nothing at run time. At this commit the pack is used in two places: the
[evaluations](https://oncobase.io/claims/docs/evals) compare it with the board's coded gates and the browser copy, and
[proof-v2.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/proof-v2.ts) pins the pack's SHA-256 in a release manifest. The board
itself still runs the coded gates in [patient-safety.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/patient-safety.ts).

A rule can only conclude what the board's conventions allow. A measured value acts only when it was
measured: an absent or blank value is silence, never reassurance. A cut is applied exactly as the
label words it. A drug applied to the skin is read on its own label.

## Measured at the tip

Measured on Modal at `056486323` on 18 December 2026 with the
[graph count](https://oncobase.io/claims/docs/architecture#count-the-graph).

| Measure | Count |
| --- | ---: |
| Decision models | 77 |
| Compile configs | 76 |
| Configs that read several models | 2 |
| Configs with card specs | 9 |
| Configs held in shadow, compiled and not served | 0 |
| Aids served | 76 |
| Aids served that are compiled | 76 |
| Hand-written aids kept as references | 9 |
| Hand-written aids still served as written | 0 |
| Cards | 943 |
| Quotations on cards | 2,571 |
| Questions | 378 |
| Largest answer space of one aid | 2,488,320 |
| Aids with more than 20,000 combinations of answers | 7 |
| Aids with a reachable coverage card | 59 |
| Option pairs listed as never compared head to head | 2,195 |
| Compiled safety rules | 198 |
| Safety rules by severity: warning, hold, contraindicated | 106 · 75 · 17 |
| Safety rules by family: comorbidity or exposure, hepatic, renal, haematologic, drug interaction, QTc, pharmacogenomic | 79 · 42 · 22 · 20 · 18 · 10 · 7 |

The [lineage audit](https://oncobase.io/claims/docs/argument-graph#lineage) at the same commit traced all 943 cards to a raw source.
