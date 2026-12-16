# `@oncobase/oncobase`

Official Oncobase CLI for syncing, checking, and publishing Obsidian vaults.

```sh
npm install --save-dev @oncobase/oncobase
```

Configure a vault once:

```sh
npx oncobase init --site acme --vault . --publish-url https://wiki.example.com/api/publish
```

Then run the publish workflow from the vault:

```sh
npx oncobase sync --site acme
npx oncobase check --site acme
npx oncobase publish --site acme
```

The publish token can be provided with `WIKI_PUBLISH_TOKEN_<SITE>`, `WIKI_PUBLISH_TOKEN`, or `~/.config/wiki/<site>.token`.

## Commands

- `oncobase init --site <slug> --vault <path> --publish-url <url>` writes local site configuration.
- `oncobase sync --site <slug>` reconciles remote documents/assets into the vault and writes review artifacts for conflicts.
- `oncobase check --site <slug>` runs a dry-run publish and reports changed, unchanged, and stale records.
- `oncobase links --site <slug>` reports links that will not resolve on the published site (missing pages, assets and headings), with the likely intended target. `--fix` rewrites links that have exactly one match; `--json <file>` writes every issue.
- `oncobase publish --site <slug>` uploads changed content, assets, embeddings, and confirmed tombstones.
- `oncobase skills --site <slug>` copies bundled vault skills into `<vault>/.claude/skills`.
- `oncobase assets:backfill-hashes --site <slug>` backfills asset hashes without a full content upload.
- `oncobase docs:backfill-hashes --site <slug> --since-ref <commit>` backfills document hashes without a full content upload while protecting recent local edits.
- `oncobase docs:backfill-history --site <slug> [--vault <path>] [--slug <slug>...] [--dry-run]` imports past versions of published pages from the vault's Git history. Subsequent runs skip versions already stored.
- `oncobase elicit papers <query>` searches Elicit's academic-paper index and emits provenance-preserving JSON or Markdown.
- `oncobase elicit trials <query>` searches ClinicalTrials.gov through Elicit and emits provenance-preserving JSON or Markdown.
- `oncobase transcription record --site <slug> --context <file>` records audio until Ctrl-C, then transcribes and drafts an enriched note with Vercel AI Gateway.
- `oncobase transcription transcribe --site <slug> --audio <file> --context <file>` transcribes an existing recording and drafts the note after the fact.

## Local publish timing

The source CLI saves phase/request timings automatically, including failed runs,
under `~/.config/wiki/publish-profiles/`. `--profile <new-file.json>` or
`PUBLISH_PROFILE=<new-file.json>` overrides the location; `--no-profile` opts out.
Choose a new output filename for each run; profiles refuse to overwrite files.

```sh
oncobase publish --site acme --profile /tmp/publish-001.json
```

The profile records monotonic start offsets, parent span IDs, durations, status,
counts and byte totals for scanning, sync, embeddings, metadata, uploads and
publisher requests. Asset scans separate discovery, document parsing, hashing
and ownership. HTTP requests separate JSON serialization, time to response
headers, response-body download and JSON parsing. Time to headers includes
network/upload, platform queueing and server work; it is **not** pure backend
time. Response bytes measure decoded UTF-8 payload size, not wire/compressed
size. Nested or concurrent durations must not be summed as wall-clock time.

Profiles contain no URLs, slugs, source bodies, tokens or error text, and are
written with mode `0600`. Pending spans remain marked `running` on early exit;
SIGKILL cannot produce an exit profile. The recorded total starts after module
loading, not at shell process creation. Profiling does not change publish scope,
retry policy or success semantics.

Local workaround scripts can use the exported `installPublishProfile`,
`publishProfile` and `publisherPost` helpers instead of uninstrumented `fetch`:

```ts
const profile = installPublishProfile("/tmp/publish-002.json");
await profile.span("verify.documents", async () => {
  // Use publisherPost(url, token, body) for publisher API requests here.
});
```

Profiled requests send W3C `traceparent` and `X-Publish-Profile: 1`. On an updated
server, numeric `Server-Timing` fields show backend/RPC totals and publish
inventory phases without a collector. With `WIKI_BACKEND_TRACING=1`, existing
OpenTelemetry spans use fixed `/api/publish/*` route names and join the local
request's trace ID. Configure the existing OTLP exporter and sampling separately;
the local JSON profile is **not** itself an OTLP export. Unupdated servers still
work, but cannot provide the new backend breakdown.

The repository also includes a **read-only** replay of the temporary publishers'
full-manifest planning and paginated verification path:

```sh
bun apps/app/scripts/profile-local-publish.ts --site acme --vault /path/to/vault \
  --files-from /tmp/document-paths.json --profile /tmp/read-only-profile.json
```

`document-paths.json` is a nonempty JSON array of vault-relative Markdown paths.
This probe scans the vault, makes three dry-run plans, and fetches verification
pages until the selected slugs are found. It never acquires a lock, uploads,
finishes a release, or checks source/remote hash equality. It measures the read
overhead of that workflow, **not** a completed publication.

## Scoped publishing and performance trade-offs

Scoped publishing requires CLI 0.2.0 or newer; dependency-aware publishing below
requires 0.2.2 and the matching backend. Use CLI 0.2.3 or newer for
`--changed-since` selection. Install the registry release with
`npm install --save-dev @oncobase/oncobase@0.2.3`. The examples invoke the
project-local binary so an older global command cannot silently determine the
workflow. Scoped publishing fails closed on an old backend rather than sending
a partial manifest to its whole-vault endpoint.

For routine edits, save reviewed vault-relative paths as a JSON array, for
example `["wiki/home.md", "wiki/care/overview.md"]`, outside the vault. Use the
same scope and policies for the plan and the publish:

```sh
./node_modules/.bin/oncobase publish --site acme --files-from /tmp/release.json --assets referenced --dry-run
./node_modules/.bin/oncobase publish --site acme --files-from /tmp/release.json --assets referenced
```

A clean release checkout can derive that scope from an explicit Git baseline:

```sh
oncobase publish --site acme --vault /path/to/release --changed-since <published-commit> --assets referenced --dry-run
oncobase publish --site acme --vault /path/to/release --changed-since <published-commit> --assets referenced
```

This compares the baseline to committed `HEAD`; it does not guess the last published commit. Empty ranges exit without network writes. Ranges containing assets, non-Markdown files, renames or deletions require a reviewed `--files-from` scope or the whole-vault workflow. It conflicts with `--allow-dirty`, `--sync-first`, and `--files-from`. Keep `referenced` when links or sensitivity change; use `none` only for known document-only edits.

The command prints its effective policy. Unknown arguments and conflicting
options are errors. Scoped publishes skip implicit sync, never infer deletions,
and verify all selected documents and asset registrations before finishing.
Use `--vault /path/to/release-worktree` to select a clean release checkout without
rewriting the shared site configuration; an explicit sync uses that same checkout.
Choose `--sync-first` explicitly when remote changes need to be pulled/reconciled
first. A dry-run performs no sync, embeddings, uploads or lock acquisition.

| Choice | Benefit | Cost or limit |
| --- | --- | --- |
| `--assets none` | Skips asset discovery and hashing for known document-only changes | Skips attachment and ownership/visibility changes; use `referenced` when links or sensitivity change |
| `--assets referenced` (scoped default) | Hashes only assets owned by selected documents | Revalidates outside-owner dependencies; asset bytes still require upload bandwidth |
| `--assets all` | Includes the entire asset inventory | Reads/hashes all asset bytes; a bulk operation may exceed 20 seconds |
| `--embeddings auto` (default) | Servers that advertise the embedding queue embed changed pages after the publish, so uploads never wait on OpenAI; older servers embed locally when the API key exists | With the queue, search results for a changed page lag the publish by seconds to a few minutes (longer for bulk publishes, bounded by the OpenAI tokens-per-minute limit) |
| `--embeddings skip` | Never embeds locally | On a queue server vectors still refresh afterwards; on an older server existing vectors stay stale |
| `--embeddings required` | Embeds locally before upload and fails when the key is missing, so vectors are fresh when the publish reports success | Publishing waits for embedding generation |
| `--verify content` (scoped default) | Compares a digest computed from stored raw content and metadata | Large documents without stored raw content cannot pass this check |
| `--verify metadata` | Supports documents without stored raw copies | Trusts the stored source hash instead of independently hashing the content |
| `--doc-concurrency 4` / `--asset-concurrency 3` | Allows tuning load and memory explicitly | Rarely needed: document and asset uploads retry transient failures (TooManyWrites, 5xx, timeouts) with a backoff shared by all workers, so keep the defaults of 16 and 12. Document bytes are also paced (`PUBLISH_DOC_BYTES_PER_SECOND`, default 2 MiB/s after a 2 MiB burst) to stay under the Convex write limit. Each upload is verified against the Blob ETag (its MD5) and registered 50 per request (`PUBLISH_ASSET_BATCH`) when the server supports it |
| `--cache incremental` (default) | Re-reads only sources that `git status`/`git diff` (or, outside git, file stats) report changed since the stored index | Relies on git's change detection; a stat-preserving rewrite of an unchanged file is only caught by `content` |
| `--cache content` | Full verify: re-reads and hashes every source, reusing unchanged parses | Reads the whole vault on every publish |
| `--cache metadata` | Avoids rereading unchanged outside owners without git | Trusts device/inode/size/nanosecond mtime/ctime; use content on filesystems with unreliable change indicators |
| `--cache off` / `refresh` | Bypasses persistence / rebuilds the index from scratch | Cold parsing cost; selected documents and assets are always read fresh in every mode |
| `--coordination auto` (default) | Combines stored verification, finish and an initial reader check when the server advertises support | Same commit/readiness distinction; older servers retain the separate steps |
| `--coordination steps` | Forces the previous protocol for diagnosis/comparison | Additional client round trips and sequential verification batches |
| `--request-timeout-ms 20000` | Bounds an individual publisher API request | A timeout is an uncertain write outcome, not a successful publish; requests are not blindly retried |

Scoped uploads use content-based blob paths, recheck local bytes against the plan,
then download and hash the uploaded bytes before registration. Previously unchanged
assets receive registration/size/visibility checks; they are not downloaded again.
An asset without a recorded content hash is uploaded and verified, rather than
having its hash asserted through a metadata-only backfill. Large scoped asset
batches require confirmation regardless of how many documents are selected.
Scoped runs own their lock and declared scope. Stale writes/aborts/finishes are
rejected inside the database transaction. Manifest invalidation is coalesced at
finish (or abort after partial writes), avoiding a shared site write per document.
A small transactional change journal selects incremental builds from actual writes,
not the allowlist size. Up to 128 changed public documents can reuse a verified
snapshot even when the selection includes unchanged assets or many unchanged pages.
Changed assets, visibility transitions, private pages, missing bases and larger changes
retain a full rebuild. The journal is bounded at finish and cleaned after run expiry;
it adds one small metadata row per changed document rather than rewriting a shared list.
The CLI then waits up to 15 seconds for a current reader snapshot and checks its
actual bytes, content hashes, public inclusions and sensitive exclusions. This is
not a browser rendering test. A committed-but-unconfirmed run exits with failure
and says that data was committed; it does not report a verified publication.
Whole-vault publishing keeps
its existing sync and verification defaults; use `--verify` to opt into the new
verification there. Failed/skipped assets and incomplete metadata backfills now
fail publication rather than reporting success. Active workers drain before an
error triggers abort.

## Retiring moved or deleted paths

After a move, a redirect can send readers to the new URL while the old page
still appears in search and navigation. Use a reviewed JSON array of exact
vault-relative paths. Include an asset only when you want its registration
retired. A page never implicitly retires its attachments.

```sh
printf '%s\n' '["wiki/old.md","sources/old.pdf"]' > /tmp/retire.json
oncobase publish --site acme --vault /path/to/release --retire-from /tmp/retire.json --dry-run

# Only if the plan shows two rows to retire
oncobase publish --site acme --vault /path/to/release --retire-from /tmp/retire.json --confirm-retire 2
```

To publish replacements in the same run, add `--files-from /tmp/release.json`
to both commands. Uploads are verified before retirement using separate
verification, finish and status requests. Deploy the Convex schema and functions
first, then the publish API, before using this flag. Existing clients continue
to use their usual protocol. The new CLI refuses retirement on an older server.

- Every listed path must be absent, including ignored files and both Markdown
  extensions of a slug. The CLI checks before planning and again before finish.
  Do not edit the vault during a run. Use a complete checkout of the intended site.
- The plan prints paths only. Already absent rows and kept assets count as zero.
  Confirm the exact total shown, including `--confirm-retire 0` for a no-op.
  The server replans under the lease and checks the list again at finish.
- A live stored owner, same-stem page, or reference from an incoming page keeps
  an asset. Missing owner metadata also keeps it. Checks use published ownership
  metadata and the selected sources. They cannot recover links omitted from that
  metadata in other published pages.
- Retiring a page sets its deletion timestamp and clears its embedding. Asset
  retirement marks the registration deleted and leaves the Blob bytes in storage.
  Neither operation erases historical content or creates redirects.
- Use at most 2,048 paths, 2,048 characters per path and 200,000 serialized
  characters for the retirement scope including incoming references. Split larger
  lists into reviewed runs, pages first. Each request and reader readiness check
  defaults to a 120-second client deadline for retirement. As with uploads,
  batches commit independently. After an interruption, run a new dry run and
  confirm only the remaining count.

## Dependency-aware publishing (0.2.2)

The dependency index and combined completion require CLI 0.2.2 or newer. Indexes live under
`~/.cache/oncobase-publish/` (or `ONCOBASE_PUBLISH_CACHE_DIR`), one
`<vault>-<site>.vault-index.json` per vault real path and site. They store private
per-source stat, content hash, title/tags/sensitivity and normalized references,
never document bodies or credentials, in atomic 0600 files. The default
incremental mode trusts git: it re-checks files in `git status`, files changed
between the indexed `HEAD` and the current one, files that were dirty or modified
too recently to trust at the last scan, symlinks and assume-unchanged/skip-worktree
entries. A missing, corrupt or incompatible index, a different vault path, an
indexed `HEAD` that is not an ancestor of `HEAD`, or git becoming unavailable
rebuilds it from scratch. Every invocation re-applies ignore rules and resolves
asset ownership (including basename ambiguity) across the whole vault, so a page
that flips sensitive updates its assets' visibility. No selected asset-byte hash
is cached. Once a day the CLI prunes the directory: legacy caches, indexes for
vaults that no longer exist or unused for 60 days, then oldest first down to
512 MiB. Dry-runs can populate this local cache but perform no remote mutations.

For `--assets none`, scoped selection reads only selected Markdown bodies; there
are no asset-owner dependencies to scan. That policy still deliberately omits
asset visibility updates. Do not choose it just for speed when changing links or
sensitivity.

The matching backend immediately schedules completed scoped runs. Existing public
pages in document-only scopes of at most 128 documents can update the preceding
manifest using bounded indexed metadata reads. Additions, deletions, sensitive
pages, asset scopes, stale bases and corrupt/missing snapshots use the full
builder. This reduces database reads; fetching, hashing and storing the complete
manifest still scales with site size. The whole publish is still not atomic.

The combined endpoint verifies the entire declared scope with at most two bounded
state reads in flight, then finishes and checks actual reader-snapshot bytes.
It does not skip content verification. A post-commit reader failure remains
unconfirmed and is polled by the CLI; no blind retry of the completion write is
performed. An in-flight builder cannot install while a scoped writer is active.

## Repeatable read-only benchmarks

```sh
bun apps/app/scripts/benchmark-local-publish.ts --site acme \
  --files-from /tmp/release.json --scenario documents --repeat 3 \
  --profile /tmp/bench-trace-001.json --output /tmp/bench-results-001.json
```

Scenarios are `no-op` (unchanged inputs), `documents` (in-memory synthetic edits),
`mixed` (synthetic document edits plus real referenced assets), and `large`
(at least 100 selected documents). The same selection and targeted verification
code serves the publisher and benchmark. HTTP mode only sends a scoped dry-run
plan and targeted state reads; no source content or asset bytes are uploaded.
Baseline mismatch counts expose when the existing remote state differs from the
local inputs. They are not proof that the simulated edits were published.

`--transport fixture --fixture-latency-ms 250` measures real local scans with a
simulated server delaying each HTTP request 250 ms. It does **not** model Convex
RPCs, lock contention, database writes or production latency. Both modes omit
locks, writes, blobs, embeddings, finish, and reader visibility. Reports include
per-iteration scan/plan/verification time, first/median/max time, request count,
decoded bytes and an explicit list of these omissions. `--budget-ms 20000`
returns a failing exit code if any measured sample exceeds the budget. Fixture
success is not evidence that real publishing meets the 5–20 second goal.

Before deploying the new endpoint, the existing indexed-query experiment can
measure selection against a live backend:

```sh
bun apps/app/scripts/profile-indexed-publish-reads.ts --site acme \
  --files-from /tmp/release.json --concurrency 4 --repeat 3 \
  --profile /tmp/indexed-trace-001.json --output /tmp/indexed-results-001.json
```

This needs backend service credentials. Operators can explicitly use `--operator`
with an existing `CONVEX_DEPLOY_KEY` and backend URL to read the equivalent internal
query. Its transport rejects mutation/action requests. It fetches selected reader
content into memory, reports only counts/timing, and compares stored hashes and
visibility. It bypasses the publisher HTTP route and does not measure the new
batched query or independently verify raw content.

## Asset visibility and exclusions

The publisher derives asset ownership from Markdown, Obsidian, and HTML links.
Assets referenced by a sensitive document are stored as sensitive and are not
served by `/api/file` without an authenticated session. Shared assets fail
closed: if any owning document is sensitive, the asset is sensitive.

Git-ignored files are excluded from publish manifests. To retain a tracked
source file in the vault without publishing it, add its vault-relative path to
`.oncobaseignore`. Directory entries end with `/`; `*`, `**`, and `?` are
supported.

```text
# Hold back one attachment and an archival render directory.
sources/emails/images/private-screenshot.png
sources/archive/slides/
```

## Transcription

Transcription uses the Vercel AI Gateway by default with `openai/gpt-realtime-2`. Set `AI_GATEWAY_API_KEY` or `VERCEL_OIDC_TOKEN` before running it. The recording command requires `ffmpeg`.

```sh
npx oncobase transcription record --site acme --context ./call-context.md --title "Partner call"
npx oncobase transcription transcribe --site acme --audio ./meeting.mp3 --context ./call-context.md --wiki wiki/people
```

Useful options:

- `--context <file>` adds explicit context files; repeat it or pass comma-separated paths.
- `--wiki <slug-or-path>` adds specific wiki pages from the configured vault.
- `--wiki-all` includes wiki page bodies until `--max-context-chars` is reached.
- `--model <id>` overrides the default Gateway model.
- `--output`, `--transcript-output`, and `--note-output` choose output files.

## Elicit research search

Set `ELICIT_API_KEY`, or store the key in `~/.config/oncobase/elicit.token`
with permissions `0600`. The API key is sent only in the authorization header
and is not included in saved search artifacts.

JSON is the default and includes the request, retrieval timestamp, endpoint,
results, and API warnings. Use `--format markdown` to create a reviewable Diana
research note. The Markdown output explicitly labels Elicit as a discovery
source whose decision-relevant claims require primary-source verification.

```sh
oncobase elicit papers "TNBC antibody-drug conjugates" \
  --min-year 2022 --type-tag RCT --max-results 25 \
  --format markdown --output sources/research/elicit/tnbc-adc-search.md

oncobase elicit trials "TNBC antibody-drug conjugates" \
  --phase PHASE2,PHASE3 --status RECRUITING \
  --format json --output sources/research/elicit/tnbc-adc-trials.json
```

Run `oncobase elicit --help` for the complete paper and trial filter list.

## Bundled Skills

The CLI ships two default skills:

- [`wiki-quickstart`](skills/wiki-quickstart/SKILL.md) for first-time vault setup and the initial sync/check/publish loop.
- [`check`](skills/check/SKILL.md) for safe pre-publish validation.
- [`links`](skills/links/SKILL.md) for finding and fixing broken links across a vault.

After upgrading, `oncobase skills --site <slug>` refreshes these bundled skills.
The installed bundle takes precedence over an older copy already in the vault;
keep custom workflows under separate skill names if they should not be replaced.

### Publish selected assets without changing pages

Use a nonempty JSON array of vault-relative asset paths with `--asset-files-from`.
This supports standalone PDFs without a Markdown sibling. Ownership and access
rules are still resolved against the whole vault, and unselected assets are not
hashed or uploaded. This scoped mode never infers deletions.

```sh
oncobase publish --site acme --asset-files-from /tmp/pdf-paths.json --dry-run
oncobase publish --site acme --asset-files-from /tmp/pdf-paths.json --verify content
```
