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

[System architecture](https://oncobase.io/claims/docs/architecture#measured-scale) gives these totals for the hosted deployment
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
