---
name: check
description: Use when validating an Oncobase vault or publish before release, including local hygiene, changed content, assets, tombstones, and publish readiness.
---

# Oncobase Check

Use this skill when a user asks whether a vault is ready to publish or asks for a safe validation pass before release.

## Default Flow

1. Inspect the vault status and note any unrelated dirty files.
2. Run the Oncobase dry-run publish check.
3. Review changed documents, changed assets, stale remote records, and hash-version notices.
4. Call out any tombstones, large asset batches, missing publish tokens, or dirty-tree blockers.
5. For pages you changed, run `npx oncobase links --site <slug> --source <folder>` and fix
   broken links before publishing (see the `links` skill).

## Commands

For an installed CLI/backend that support `--files-from`, prefer the exact
reviewed scope and asset policy that will be published. Keep the JSON path list
outside the vault; `--dry-run` is read-only:

```sh
npx @oncobase/oncobase@0.2.0 publish --site <slug> --files-from /tmp/release.json --assets referenced --dry-run
```

Use `--assets none` only for known document-only edits. Preserve the scope and
policy arguments on the actual publish command; do not fall back to a broad
publish when the scoped endpoint is unavailable. Check `publish --help` for
support (these options were added after npm version 0.1.4).

Whole-vault checks:

```sh
git status --short
npx oncobase check --site <slug>
```

When the user explicitly accepts a dirty vault:

```sh
npx oncobase check --site <slug> --allow-dirty
```

## What To Report

- changed document count
- changed asset count
- stale documents/assets that would be tombstoned on publish
- missing token or publish URL errors
- any protocol-version error that requires updating `@oncobase/oncobase`

## Escalate Before Publish

Pause and ask before publishing if:

- many assets would upload unexpectedly
- many remote pages would be tombstoned
- the vault is dirty and the user did not approve `--allow-dirty`
- the publish protocol asks for an explicit confirmation flag

## Documentation

- CLI docs: `packages/oncobase/README.md`
- Publishing architecture: `apps/app/docs/architecture/04-publishing.md`
