# How the Explorer reads Convex

> From OnCo's technical docs, pinned to commit [`36f4e04d4`](https://github.com/jasonLaster/OnCo/tree/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08), with counts measured at `056486323`.
> Source: [docs/convex/EXPLORER.md](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/EXPLORER.md). Page: https://oncobase.io/claims/docs/explorer


Convex is the source of truth for content, by the owner's decision of 16 December 2026. Git holds the
software and `convex-edition.lock.json`, which pins the edition a build reads. The switchover is not finished:
the public site builds from the content modules under `src/data/` unless `ONCO_CONTENT_SOURCE=convex-edition`
is set. [Cutover status](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/CUTOVER.md) lists what has landed and what still waits.

The [Explorer](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/README.md) is a separate Vite app. Its React client subscribes
to public Convex queries and calls two public actions. It ships no corpus, static snapshot or credentials.
The public site serves its content pages as a static Next.js export.

## Views and query limits

The [router](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/router.ts) defines thirteen pages. Eleven are tabs in the
header. Entity opens from the catalogue, and Design is a style reference with no data.

[DataView](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/main.tsx) subscribes to `explorer:overview` on every page
except Ops, Research, Evals and Design, and shares the result with the views below. The revision drawer
can open on any of those pages.

The limits come from the [server queries](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/convex/explorer.js).
Where a query accepts `limit`, the minimum is 1.

| Page and path | Public function | Tables read | Limit per request |
| --- | --- | --- | --- |
| Overview `/` | `explorer:overview` | `explorerStats`, `dataEditions`, `sequences` | Latest stats, promotion and publication pointers, and up to 50 newest editions. |
| Catalog `/catalog` | `explorer:searchEntities` | `explorerEntities` | 100 hits, default 40. Exact matches count towards the limit. |
| Entity `/entity/ID` | `explorer:getEntity` | `explorerEntities`, `explorerEdges`, `heads`, `bodies` | 350 edges. A paper includes up to 120 result heads. A trial checks up to 6 paper edges and previews up to 40 heads for each of the first 4 distinct linked PubMed identifiers (PMIDs). |
| Entity, selected paper | `explorer:getPaperResults` | `heads`, `bodies`, `explorerEntities` | 300 results per PMID, default 150. The query applies the conflict filter after taking the heads. |
| Entity, article pane | `articles:getArticle` (action) | `explorerArticles` through an internal cache | One article by PMID or PMCID. The action requests Europe PMC only, and treats a source URL as an identifier, never as an address to fetch. |
| Claims `/claims` | `explorer:searchClaims` | `explorerClaims` | 80 claims, default 50, with an offset. Filters cover cancer, subtype, setting, stage, drug, target, endpoint, claim kind, slice, conflict and whether a decision model cites the claim. |
| Claims and Ask, search box | `aiSearch:parseClaimQuery` (action) | none | Turns a typed question into claim filters. See [the query parser](#the-query-parser). |
| Ask `/ask` | `explorer:searchClaims` | `explorerClaims` | The same query as Claims, driven by the parsed question. |
| Slices `/slices/ID` | `explorer:getSlice` | `heads`, `bodies` | 150 rows for a selected kind, default 60. Without a kind the query caps decision models at 20 and each other section at 30, or the requested limit if lower. |
| Research `/research` | `researchBoard:current` | `researchReleases` | The one reviewed public release, or nothing. |
| Conflicts `/conflicts` | `explorer:searchEvidence` | `explorerEvidenceIndex`, `bodies` | 80 matches, default 30. Each match uses the body at the indexed revision. |
| Ingest `/ingest` | `ingestQueue:summary`, `ingestQueue:list` | `ingestQueueMeta`, `ingestQueue` | Precomputed counts, and a paged list of queued papers. |
| Editions `/editions` | `explorer:overview` | `explorerStats`, `dataEditions`, `sequences` | Up to 50 latest immutable editions in descending sequence order. |
| Ops `/ops` | `ops:dashboard` | The operations aggregates | Daily and hourly aggregates and a filtered selection of feedback fields. |
| Evals `/evals` | `evals:catalog`, `evals:history`, `evals:detail`, `evals:cases`, `evals:checks`, `evals:inputs` | The `eval*` tables | Up to 128 suites. Runs, cases and file checks are paged. Two suites that hold out their cases return none. |
| Revision drawer | `explorer:getRevisionHistory` | `heads`, `revisions`, `bodies` | The current head, its body if present and the newest 25 revision summaries for the exact kind and key. |

That is twenty public functions: eight `explorer:*` queries, ten other queries and two actions.
The Evals page can read a second deployment when `VITE_EVAL_CONVEX_URL` is set. Otherwise it uses the
same one.

A head points to the current revision of a record. Loading its body skips retired heads, heads without
a revision and missing bodies. A short page can therefore reflect a limit or a filter. The
[Entity view](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/Entity.tsx) uses the separate paper query when a PMID
is selected, including when a paper opens. Its text filter searches the loaded rows.

Catalog search puts exact entity IDs first. It also checks up to 3 matches for a PMID of 6 to 9 digits or
an NCT identifier with 6 to 10 digits. It removes repeats before trimming the list. A DOI is searchable
text. When browsing with the full text filter on, the server reads up to twice the requested count before
filtering. [Catalog](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/Catalog.tsx) checks the filter again and can
sort the returned matches. [Conflicts](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/Evidence.tsx) starts with
conflicts only. With that filter off and no text or kind, it browses paper results.

### The query parser

[aiSearch.js](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/convex/aiSearch.js) turns a typed question into the
structured filters the Claims list already understands. A language model, reached through a gateway,
only proposes values. Every value it returns is checked against the live facet list, and anything that
is not a real slug is dropped. Without a gateway key, or when the gateway errors or times out, a
deterministic parser produces the same shape. The model receives the typed phrase and the allowed
filter values. It writes no answer.

## What the totals count

[Sync](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/src/explorer-sync.ts) loads the graph, paper results and reasoning
slices in memory from the checkout's modules. The [graph](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/lib/graph.ts),
[results](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/paper-results.ts) and [slice registry](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/src/data/reasoning/index.ts)
can read the pinned edition. Sync imports cohort protocols directly from the checkout and records
Git `HEAD` as the sync commit. That commit identifies the checkout and can differ from the edition's
source commit.

Sync computes the following fields before writing the latest statistics.
The browser reads those totals directly, so selecting a tab or filtering a list leaves them unchanged.

- Each defeater with status `open` adds one to its slice's `openDefeaters` and one to
  `totalOpenDefeaters`. Both are exact across the synced records.
  Older stats can lack these fields. Overview and Slices omit a missing count instead of displaying zero.
- `totalConflicts` counts result rows with a `sourceConflict.note`. `conflictPapers` counts their
  distinct PMIDs. The [formatter](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/format.ts)
  keeps the other passage separate from the estimate.
- `fullTextPapers` counts paper entities with a PMID that has a result with a nonempty source location
  that does not begin with the word “abstract”, ignoring case. This measures result coverage. It says
  nothing about access to the paper.
- `edgeCount` on an entity counts its distinct connections before the cap of 350 edges. `totalEdges`
  sums the capped lists. `totalEdgesLoaded` counts the edges returned for the entity.

[System architecture](https://oncobase.io/claims/docs/explorer#measured-scale) gives these totals for the hosted deployment
beside the same counts from Git.

## How the read model changes

The [Explorer tables](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-mirror/convex/explorerSchema.js) hold a catalogue, connections,
an evidence search index, a claims index, cached articles and statistics. The catalogue omits embedded
`reportedResults`. Search text includes names, aliases, PMIDs, DOIs and trial NCT identifiers. The
evidence index covers paper results, slices, decision models, claims, defeaters and cohorts. For
bindings, model inputs and consumers, open the slice. The claims index holds one row per claim with its
facets, its open defeaters, its premises and the decision models that cite it.

The [authenticated sync](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/docs/convex/OPERATIONS.md) compares saved hashes and revisions through `/mirror`.
The internal `entityHashes` query defaults to 1,000 rows per page and caps at 2,000.
`evidenceIndexRevs` defaults to 2,000 and caps at 3,000. `claimHashes` pages the claims index the same
way. These page sizes apply to sync alone.

The internal mutations `upsertEntities` and `pruneEntities` update the catalogue and remove stale records.
`replaceEntityEdges` replaces each supplied list of connections. `upsertEvidenceIndex` and
`pruneEvidenceIndex` maintain search entries. `upsertClaims` and `pruneClaims` maintain the claims
index. `setStats` writes the latest totals last. These are separate
writes. During a sync the current heads, indexed revisions and statistics can differ. Compare the catalogue's
`editionSeq` with `tip.published`. Editions lists recorded exports and marks the published one.
Opening that view leaves queries on current data.

## Links and isolation

The [router](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/router.ts) reads the path, decodes an ID for Entity,
Slices, Evals or Research and sends an unknown page to Overview. For example,
`/catalog?kind=paper&full=1` records a filter. `kind` selects the slice tab. The pair `inspect` and
`key` opens the revision drawer. An address in the older form `#/catalog` is rewritten to the path
form on load. Ordinary links push a history entry. Filter edits replace the current entry, so Back
need not retrace each keystroke. The paper selector and filters within an entity stay in component state.

[The isolation test](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/isolation.test.ts) checks the client source directly.

- The [API references](https://github.com/jasonLaster/OnCo/blob/36f4e04d47e05e76a63b8727974ad7c6ec5d7f08/packages/convex-explorer/src/api.ts) must be exactly the eight
  `explorer:*` queries above plus `getArticle`, which must resolve to `articles:getArticle`. The set of
  `useQuery(api.name, ...)` subscriptions must match the eight.
- Each other page may subscribe only to its own named functions: Ops to `ops:dashboard`, Research to
  `researchBoard:current`, Evals to the six `evals:*` queries and Ingest to the two `ingestQueue:*` queries.
- `useAction` is allowed in two files only: the article pane, for `getArticle`, and the claim search
  box, for the query parser.
- It walks `src/` recursively. Files must be TypeScript, TSX or CSS. CSS cannot use `@import` or `url()`.
  Imports, re-exports, `import()` and `require()` need literal paths. Relative paths must stay inside
  this source directory. Other imports must be on the test's allowlist. It rejects `src/data`,
  `src/lib/graph` and JSON imports.
- Outside tests it rejects calls named `fetch`, `query`, `action`, `mutation`, `useMutation`,
  `glob` or `readFileSync`, including methods with those names.

There is no static data fallback. If the connection drops, the client warns that displayed data may be
stale and retries. A connection with no stats yet shows “Waiting for the first sync”.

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
