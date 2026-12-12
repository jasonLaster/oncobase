# Mermaid reader eval

Run from the repository root with Bun, workspace dependencies and Playwright Chromium installed.

```sh
bun packages/wiki-markdown/eval/build.ts ~/src/projects/diana-tnbc/obsidian
node packages/wiki-markdown/eval/check.mjs
open .local/mermaid/index.html
```

Use only a trusted local vault. The offline HTML embeds private diagram text and source paths. Keep it in the ignored output directory and out of public builds.

The generator scans Markdown in wiki, sources and project-management. It deduplicates trimmed fences, keeps a simple example, every distinct Gantt and the graph with the most detected arrows, then fills the remaining slots by maximizing distance from already selected examples. Direction, syntax features, length and arrow counts are heuristics. Rebuilding after vault changes can change the selection.

The page uses the wiki client renderer and package CSS. Compare adds Beautiful Mermaid with the server's GitHub themes and external font imports removed. Use Fit width for an overview and native size for reading. Check decisions, line breaks, arrow endpoints, custom colors, and milestones against Source. The browser check covers SVG rendering, HTML label overflow, date collisions and page width in two themes at 390 and 1200 pixels. It cannot establish that both engines preserve the same meaning.

## Design review

Switch between Ink, Tide and Proposal on the same example. Ink tests tight spacing, neutral outlines and angular paths. Tide tests generous spacing, curved paths and stronger fills. Only Proposal uses the unmodified wiki renderer configuration. The other designs apply local directives and CSS for evaluation.

Start with 03 for milestone labels, 08 for grouped nodes and 16 for branching and custom colors. Tight spacing kept related steps together, but the sharp turns in Ink made merges harder to follow. Tide gave labels breathing room at the cost of extra scrolling. The proposal combines moderate spacing and curved edges with neutral steps, teal decision diamonds and clear space above grouped nodes. The check runs all three designs in both themes at both viewport sizes.
