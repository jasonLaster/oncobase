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

## Where suggestions come from

In order: the path as written read from the vault root or the linking page's
folder (and `folder` ⇄ `folder/index`); the vault's Git rename history (on by
default when the vault is in Git; `--no-history` turns it off); extra moves
from `--moves <file>`; then a unique page or file with the same name.

Git records a rename only when most of the file survived. Pages folded into
another page show up as deletions. Collect those in a reviewed JSON map
(`{"old/slug": "new/slug"}`) from the deleting commit, the monthly log, and any
reorganization dispositions, then pass it with `--moves`. Only include mappings
whose destination clearly holds the old content.

## Fixing

- `--fix` rewrites only links with exactly one matching target: wikilinks get
  the full path and keep their visible label (`\|` inside tables). Markdown
  links keep their style: root-absolute stays root-absolute, relative stays
  relative. It never touches ambiguous links, missing headings or missing
  assets without a single candidate.
- It also leaves restricted (`sensitive`) pages, original transcripts
  (`*-raw.md`), audit snapshots and `images/`, `receipts/`, `provenance/` and
  `prompts/` folders alone. The report marks those `not auto-fixed:` with the
  reason; a person decides. After they approve, rerun with `--fix --fix-withheld "restricted page,original transcript"` (add `audit snapshot` only for files no receipt records by hash), then confirm sensitivity flags and `<redact>` counts are unchanged.
- Run `--fix` on a clean tree, then review `git diff` before committing.
  Spot-check a few rewrites in Obsidian and on the site.
- Ambiguous links and missing headings need a person or a reading of the
  surrounding text to pick the right target.
- Do not mass-rewrite pages another session is editing. Prefer `--source` to
  limit the run.

## Redirects for moved pages

`--emit-redirects <file>` writes redirect rules for every page that moved
(Git history plus `--moves`) and whose old path is not a page today. Folders
that moved as a whole collapse to one `:path*` rule; app routes are never
shadowed.

The oncobase repo is public, and anything committed there stays in its
history. Before adding rules to `apps/app/redirects-history.json`, drop every
rule whose old OR new path names personal records: emails, diagnostics,
medical records, insurance, meeting notes, logs, project management, contacts
and peer pages, personal notes (`Notes/`), and absolute machine paths. Filter
on both sides: an innocuous-looking old path can lead to an email or a
contact page. Read the final list before committing it. The server loads that table on demand and
applies it before the page lookup, because a moved page's old document stays
published. Hand-written redirects stay in `apps/app/redirects.json`.

## Missing files

Look in Git history first (`git log --all --diff-filter=A -- '*/<name>'`, then
`git show <sha>:<path>`; historical images may be LFS pointers, so fetch the
real bytes). Then try work folders outside the vault. Converted papers that
shared one `images/` folder overwrote each other's `img-NNN` figures; put a
recovered figure under `images/<paper>/` and repoint only that paper's links,
so no paper shows another paper's figure. `*_MD5` images are gitignored and
need `git add -f`.

## Escalate

Ask before publishing when a fix touches many pages (more than about 50), when
links point at pages that look deleted rather than moved, or when a missing
asset may be a patient file that was held back on purpose (`.oncobaseignore`).

## Reference

- Command: `packages/oncobase/src/links-command.ts`; checks: `packages/oncobase/src/links.ts`
- Reader link resolution: `packages/wiki-markdown/src/paths.ts`
- Page lookup: `packages/wiki-content/src/canonical-slugs.ts`
