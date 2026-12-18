# Ingestion

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/INGESTION.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/INGESTION.md). Page: https://oncobase.io/claims/docs/ingestion


Ingestion is how a published paper becomes records a reader can check. A worker reads the paper's full
text, writes one row for each reported estimate with the sentence or table cell it came from, and
wires the rows into the [argument graph](https://oncobase.io/claims/docs/argument-graph). A separate program then fetches the article
again and confirms every quotation is there.

A paper can be in the corpus and still be mostly unread. One hazard ratio copied from an abstract
makes it look covered. So ingestion has a second half: an audit that scores every paper for how much
of it was actually extracted.

This page describes the system. [The ingestion workflow](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/INGESTION-WORKFLOW.md) is the procedure a
worker follows, and [the ingestion folder](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ingestion/README.md) holds the briefs and measurements.

## The pipeline

```mermaid
flowchart TD
  Q[Queue: papers with no results, or thin ones] --> PL[Ledger plan: assign papers to pools]
  PL --> W[Worker pool: read the full text through the digest]
  W --> R[Paper results: one row per estimate, with its source span]
  W --> RV[Review file: which labels are arms, which endpoints are the same]
  W --> PM[Pool module: one reading per result]
  PM -->|definePool| G[Binding, claim and defeater per reading]
  R --> CR[check-results: schema, every number in its quote]
  R --> SV[Span verifier: refetch the article, find every quote]
  CR --> GT[Gates on Modal: validate, typecheck, named tests]
  SV --> GT
  G --> GT
  GT --> RC[Ledger record: cost and yield of the pool]
  RC --> MG[Ledger merge: the commit that landed]
  MG --> AR[Paper archive: source files by version, with hashes]
  MG --> AU[Audit: yield score per paper]
  AU --> Q
```

## The parts

### Paper results

A result row is one estimate from one paper in one population: a hazard ratio, a response rate, a
median, a count of adverse events. [PaperResultSchema](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/paper-result.ts) defines it. Each
row carries its `source`, the verbatim span it was read from and where in the article that span sits.
A row a claim can cite also carries an `id`, a `cohort` and, for anything timed, the point its clock
started.

Rows live in JSON files under [src/data/](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data), keyed by PubMed id, and are merged by
[paper-results.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/paper-results.ts). A later data cut of the same trial points at the
earlier one with `supersedes`, so the graph knows which estimate is current.

A second schema, [paper-result-v2.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/paper-result-v2.ts), was adopted on 18 December 2026.
It names groups, endpoints and populations once per paper and types every printed number as a
quantity. Version 1 remains the stored form. Version 2 is a typed layer built from it paper by paper,
and no page reads it yet. The [review files](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/paper-result-reviews) record, per paper, the
decisions that migration needs: which group labels are assigned arms and which endpoint labels mean
the same outcome. Each decision copies its supporting sentence from the article.

### Pools

Papers are ingested in **pools**: a handful of papers on one subject given to one worker. A pool
produces a results file and a pool module. The module holds data only: the cohorts each slice gains,
the contrast each trial makes, the limitation of what it reports, and one **reading** per result row.

[definePool](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/ingestion-pool.ts) turns each reading into three records: a binding
that types the result, a claim that states it for a reader, and a defeater that names the reading's
limitation. A row with no concurrent control gets an open defeater. Every other row's limitation is
recorded as residual, meaning accepted and stated. This is why the graph holds nearly as many defeaters
as claims.

A pool is registered by one line appended to [ingestion-pools.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/ingestion-pools.ts).
Order matters, because it can change what a slice holds, so the list is append-only.

### The ledger

[ingestion-ledger.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/ingestion-ledger.ts) keeps an append-only record,
[ledger.jsonl](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ingestion/ledger.jsonl), of who was given which papers, what each pool cost and what it
yielded.

| Command | What it does |
| --- | --- |
| `plan` | Drops papers already ingested from full text or assigned to an unmerged pool, drops papers with no verified body, and prints each pool's brief. Writes an `assign` event. |
| `record` | Reads what a finished pool cost (tokens, tool calls, failed commands, Modal seconds) and what it added per paper. Writes a `run` event. |
| `disposition` | Marks a paper that was read and has no original results, so it is not assigned again. |
| `merge` | Notes the commit that landed and any duplicate papers thrown away. |
| `report` | Prints cost per verified result by pool and by wave, and each process change with the medians before and after it. |
| `improve` | Records a change to the process and the measure it should move, so the next report can say whether it did. |

The ledger holds no local paths or account details, because it is published with the repository. It
defaults to the file. With a mirror configured, every append also queues the event for the
[Convex store](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/README.md). Each brief is hashed into its `assign` event, which is why the brief
templates must not be edited casually.

### Verification

Three checks stand between a worker's output and the corpus.

1. **[check-results.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/check-results.ts)** parses each row against the schema and
   requires every number in a row to appear in its quoted source.
2. **[verify-fulltext-spans.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/verify-fulltext-spans.ts)** fetches its own copy of
   the article and looks for every quotation. It reports where each was found: the body, a table, a
   footnote, a figure caption or the text layer of an open-access supplement. A quotation it cannot
   find is a `mismatch`, and strict mode fails. It never uses OCR. The `record` command counts a result
   as verified only when its paper, result id, location, article hash and quote hash match one
   successful check.
3. **The gates** run on Modal: `validate`, `typecheck`, lint and the test files the pool touches,
   including the [graph gates](https://oncobase.io/claims/docs/argument-graph#the-gates).

A match verifies the quotation. It does not verify the interpretation: that a number belongs to the
arm the row names. The review files and the audits below address that.

Papers whose full text could not be obtained go through an [abstract-only route](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/ingestion/README.md#abstract-only-pools).
The assignment pins the provider and SHA-256 of the abstract, and the verifier refetches from that
provider and requires exact, contiguous quotations.

### The archive

[research/paper-archive/](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/research/paper-archive/README.md) stores the original article XML, PDFs
and parsed text for papers whose licence allows it, by PMC version, each file with a byte count and
SHA-256. It lets a reader restore the exact source a row was read from without the network.

### The audit

[ingestion-audit.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/scripts/reasoning/ingestion-audit.ts) scores each paper from 0 to 100:
70 per cent for what its extracted results contain and 30 per cent for whether the load-bearing
results are wired into the graph. The scoring is a pure function in
[ingestion-yield.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/reasoning/ingestion-yield.ts). The checklist has eight items: the
primary efficacy endpoint, overall survival, safety, subgroups with a tested interaction, typing of
clocks and intervals, supersession of data cuts, provenance, and defeaters. An item that cannot apply
is left out, not scored zero.

The score is a map of where to look. It cannot know that a trial reported no subgroup analysis.

### The queue

The Convex store holds a queue of papers awaiting ingestion, built by
[ingest-queue-sync.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/src/ingest-queue-sync.ts) from the extracted papers,
the corpus backlog and public identifiers. The [Explorer](https://oncobase.io/claims/docs/explorer) shows it on its ingest
page. Planning can also start from the audit's ranked candidates.

## Invariants

- A source that cannot be reached is a named gap, never a plausible number.
- Every number in a result appears in its quoted source. Quotations keep their authors' words.
- Identifiers are resolved through Crossref or Europe PMC before they are written down.
- The verifier fetches its own copy of the article. It does not trust the worker's.
- The ledger and the pool registry are append-only.
- The audit's floors are not lowered to make a test pass.

## Measured at the tip

Measured at `056486323` on 18 December 2026. Rows marked Modal came from the
[graph count](https://oncobase.io/claims/docs/architecture#count-the-graph) or the audit run there. The others are one-line local
commands from the repository root.

| Measure | Count | Command |
| --- | ---: | --- |
| Result rows | 70,579 | Graph count |
| Papers with at least one result | 2,385 | Graph count |
| Result rows read from full text | 66,604 | Graph count, `bySection` |
| Result rows read from an abstract | 3,975 | Graph count, `bySection` |
| Result rows a claim can cite | 60,338 | Graph count, `citable` |
| Result rows that supersede an earlier cut | 450 | Graph count |
| Paper entities with a full-text result | 1,557 | [Git count](https://oncobase.io/claims/docs/architecture#count-the-git-corpus) |
| Pools in the registry | 293 | Graph count |
| Pool modules | 465 | `ls src/data/reasoning/ingestion-backfill-pool*.ts \| wc -l` |
| Result files | 565 | `ls src/data/*paper-results*.json \| wc -l` |
| Review files | 798 | `ls src/data/paper-result-reviews \| wc -l` |
| Archived article versions | 142 | `ls research/paper-archive/files \| wc -l` |
| Ledger events | 1,176 | `wc -l < docs/ingestion/ledger.jsonl` |
| Ledger events by kind: run, merge, assign, trajectory, brief replay, disposition, improve | 312 · 301 · 296 · 128 · 112 · 14 · 13 | `jq -r .event docs/ingestion/ledger.jsonl \| sort \| uniq -c` |
| Waves with an assignment | 61 | `jq -r 'select(.event=="assign").wave' docs/ingestion/ledger.jsonl \| sort -u \| wc -l` |
| Corpus yield score | 75.8 of 100 | `npx tsx scripts/reasoning/ingestion-audit.ts --summary` on Modal |
| Yield score of papers a claim cites | 81.7 of 100 | Same |
| Trial papers with no extracted result | 390 | Same |

The pool registry holds fewer entries than there are pool modules because earlier pools are wired by
hand in [index.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/index.ts) and [paper-results.ts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/paper-results.ts).

The same audit reported the debt that remains: 6,674 clinical results with no id, 33,845 with an id
and no typed binding, and 210 bound results that no claim cites. Its checklist coverage was 90 for
provenance, 88.5 for defeaters, 81 for supersession, 77.9 for typing, 72.4 for primary efficacy,
65.4 for survival, 64.4 for safety and 26.3 for subgroups.

The [lineage audit](https://oncobase.io/claims/docs/argument-graph#lineage) at this commit found 58,721 of 59,457 figures printed in
claims word for word in a source span, quotation or search, and 715 more in a structured field. It
reported 21 as unverified, all in claims added by pools 440 to 442. That audit therefore fails at this
commit.
