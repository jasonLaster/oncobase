# Publish scale: make publish cost proportional to the change

Status: approved 2026-12-16. Wave 1 is in progress.

## Problem

A publish costs work proportional to the whole site, not to what changed.

Measured 2026-12-15 on site `diana`:
- The public manifest snapshot is 8.76 MB: 10,369 pages, 26,299 assets (25,137 images, 1,162 PDFs) and a 0.56 MB tree.
- A small publish takes 5.8 s p50. Of that, ~1.3 s is a whole-vault CLI scan, and ~1.8 s is `verify.reader`: the build moves 8.7 MB to and from storage, then `checkReader` downloads the 8.7 MB again.
- Every publish makes every open reader re-download the whole manifest (~1.4 MB gzipped), and every Vercel instance re-download 8.7 MB.
- Builds and readiness checks are I/O on the whole snapshot. CPU on the snapshot is ~60 ms.

At 10× the site size the snapshot would be ~87 MB. That exceeds the 64 MiB memory of a default-runtime Convex action.

## Principles

- Every step costs O(change), not O(site).
- Immutable, content-addressed artifacts are cached forever. Only a small root changes per publish.
- Readers sync by diff, never by re-downloading.
- Search freshness (embeddings) is not on the publish critical path.

## Workstreams

| # | Workstream | Wave |
|---|---|---|
| W1 | Content-addressed chunked manifest + reader sync by chunk-hash diff | 2 (design in wave 1) |
| W2 | Assets out of the global manifest: images' version hashes travel with page bodies; the manifest keeps listed assets (PDFs) | 1 |
| W3 | Server-side embedding queue: publish completes without embeddings; Convex embeds afterwards; failures go to observability | 1 |
| W4 | Build receipt: the builder records revision, hash and scope match; `scoped/complete` waits on the receipt instead of downloading the snapshot | 1 |
| W5 | Incremental CLI scan: persistent stat + asset-owner index and git-diff change detection, instead of whole-vault reads and hashes | 1 |

### Shared contracts (wave 1)

- **Asset membership.** "Is this asset in the global manifest?" is a single predicate in `@oncobase/wiki-content`. W2 owns it and W4 consumes it. Asset readiness for assets outside the manifest is checked against their Convex rows, not the snapshot.
- **Rollout order.**
  - Convex changes are additive: optional args, new functions and tables.
  - The app must read both the old and the new shape before Convex writes the new shape.
  - New CLI behavior is gated on capabilities advertised by `scoped/begin` (as with `capabilities.assetBatch`).
- **Telemetry.** Counts, durations and outcomes only. Never slugs, titles, content or URLs.

## Targets

| | Today | After wave 1 | After W1 |
|---|---|---|---|
| Small publish p50 | 5.8 s | ~3 s | ~2 s |
| Bulk publish p50 | 95 s | ~20–30 s | same, flat at 10× site size |
| Reader bytes per publish | ~1.4 MB gz | ~0.7 MB | a few KB |
| Build at 10× site size | over the memory limit | over the memory limit | ~flat |
