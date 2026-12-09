---
name: links
description: Use when a published Oncobase page has a broken link, when asked to find or fix broken links across a vault, or after an ingest or reorganization that adds or moves many pages.
---

# Oncobase Broken Links

`oncobase links` reads the vault, turns every link into the URL the site renders
(the reader's own wikilink, href and image resolvers plus its page lookup) and
reports links that will not open. It runs locally, needs no publish token and
does not change anything unless you pass `--fix`.

## Default flow

1. Check the vault state: `git -C <vault> status --short`. Note unrelated
   changes. Pull first if the vault is a git checkout that may be behind.
2. Run the report and keep the JSON outside the vault:

   ```sh
   npx oncobase links --site <slug> --json /tmp/links.json
   ```

   In the oncobase repo, add the app's redirects so redirected links count as
   working: `--redirects apps/app/redirects.json`. Use
   `--source <folder>[,<folder>]` to check only pages you just wrote.
3. Read the summary. Each section lists the most affected folders, then each
   link with `file:line:column`, what the site resolves it to, and the likely
   intended target (`meant:`) or the candidates when the name is ambiguous.
4. Fix, smallest blast radius first (see below), then rerun until the
   sections you care about are empty.
5. Publish only the changed pages (the `check` skill covers scoped publishes).

## Issue kinds

| Kind | Meaning | Usual fix |
| --- | --- | --- |
| `missing-page` | No published page at the resolved path | Use the full vault path (`[[sources/meeting-notes/x]]`); `--fix` does this when exactly one page matches |
| `missing-asset` | Image, PDF or file not in the vault | Restore the file, point at the real path, or remove the embed |
| `missing-heading` | Target page exists, heading anchor does not | Use the heading's real id; `meant:` gives it when only punctuation differs (a `—` in a heading makes `--` in its id) |
| `missing-anchor` | Same-page `#anchor` with no heading | Mostly citation anchors in converted papers; low priority |
| `page-embed` | `![[note]]` page transclusion | The site renders it as a broken image; link to the page instead |

Common causes, in the order they usually appear:

- **Filename-only wikilinks** (`[[12-08---consult-formatted]]`). Obsidian finds
  the file anywhere in the vault. The site resolves a filename to the one page
  with that name; when several pages share it, the link is ambiguous and is
  reported with `ambiguous:` candidates. Write full paths in new content.
- **Vault-root paths inside markdown links** (`[x](wiki/results.md)` from a page
  in another folder). Markdown links resolve relative to the linking page.
- **Absolute local paths** (`/Users/.../obsidian/about/x.md`) pasted by tools.
- **Moved or renamed pages** whose old path has no redirect.
- **Images referenced by converted papers** that were never committed.

## Fixing

- `--fix` rewrites only links with exactly one matching target: wikilinks get
  the full path and keep their visible label (`\|` inside tables), markdown
  links get the correct relative path. It never touches ambiguous links,
  missing headings or missing assets without a single candidate.
- Run `--fix` on a clean tree, then review `git diff` before committing.
  Spot-check a few rewrites in Obsidian and on the site.
- Ambiguous links and missing headings need a person or a reading of the
  surrounding text to pick the right target.
- Do not mass-rewrite pages another session is editing. Prefer `--source` to
  limit the run.

## Escalate

Ask before publishing when a fix touches many pages (more than about 50), when
links point at pages that look deleted rather than moved, or when a missing
asset may be a patient file that was held back on purpose (`.oncobaseignore`).

## Reference

- Command: `packages/oncobase/src/links-command.ts`; checks: `packages/oncobase/src/links.ts`
- Reader link resolution: `packages/wiki-markdown/src/paths.ts`
- Page lookup: `packages/wiki-content/src/canonical-slugs.ts`
