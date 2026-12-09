import { describe, expect, test } from "bun:test";
import { applyFixes, checkLinks, headingIds, type LinkDocument } from "./links";

function doc(relativePath: string, raw: string, title = "Title"): LinkDocument {
  return { slug: relativePath.replace(/\.md$/, ""), relativePath, title, raw };
}

const meetingDir = "sources/meeting-notes";
const overview = doc(
  `${meetingDir}/12-08---consult-overview.md`,
  [
    "---",
    "tags: [x]",
    "---",
    "# Consult",
    "> Readable rewrite: [[12-08---consult-formatted]]",
    "| a | [[12-08---consult-raw]] |",
    "See [[wiki/results#Signed Report|the report]] and [[wiki/results#Missing heading]].",
    "Also [[wiki/results#signed-report]] works.",
    "`[[not-a-link]]` and ```[[also-not]]```",
    "```",
    "[[inside-code]]",
    "```",
    "[relative](12-08---consult-formatted.md) and [root-in-relative](wiki/results.md)",
    "![missing](images/fig.png) ![present](images/real.png) [pdf](paper.pdf#page=3)",
    "[^1]: For a footnote",
    "[external](https://example.com) [app](/search) [redirected](/old-results) [rooted](/12-08---consult-raw)",
    "![[wiki/results]]",
    "[same page](#nowhere)",
    "Folder: [[sources/meeting-notes/]]",
  ].join("\n"),
);

const documents = [
  overview,
  doc(`${meetingDir}/12-08---consult-formatted.md`, "# Formatted\n"),
  doc(`${meetingDir}/12-08---consult-raw.md`, "# Raw\n"),
  doc(`${meetingDir}/index.md`, "# Meetings\n"),
  doc("wiki/results.md", "# Results\n\n## Signed Report\n\n## September 24 — signed\n"),
  doc("wiki/other/results.md", "# Other results\n"),
];
const assets = [`${meetingDir}/images/real.png`, `${meetingDir}/paper.pdf`, "wiki/images/fig.png"];

describe("checkLinks", () => {
  const result = checkLinks(documents, assets, {
    redirects: [{ source: "/old-results", destination: "/wiki/results" }],
  });
  const byRaw = new Map(result.issues.map((issue) => [issue.raw, issue]));

  test("flags bare wikilinks Obsidian resolves by file name and suggests the full path", () => {
    const issue = byRaw.get("[[12-08---consult-formatted]]")!;
    expect(issue.kind).toBe("missing-page");
    expect(issue.resolved).toBe("12-08---consult-formatted");
    expect(issue.suggestion).toBe(`${meetingDir}/12-08---consult-formatted`);
    expect(issue.fix).toBe(`[[${meetingDir}/12-08---consult-formatted|12-08---consult-formatted]]`);
    expect(issue.line).toBe(5);
  });

  test("escapes the alias pipe inside table rows", () => {
    expect(byRaw.get("[[12-08---consult-raw]]")!.fix).toBe(
      `[[${meetingDir}/12-08---consult-raw\\|12-08---consult-raw]]`,
    );
  });

  test("checks heading fragments with the reader's slugger", () => {
    expect(byRaw.has("[[wiki/results#Signed Report|the report]]")).toBe(false);
    expect(byRaw.has("[[wiki/results#signed-report]]")).toBe(false);
    expect(byRaw.get("[[wiki/results#Missing heading]]")!.kind).toBe("missing-heading");
    expect(byRaw.get("[same page](#nowhere)")!.kind).toBe("missing-anchor");
  });

  test("resolves markdown links relative to the page and recovers vault-root paths", () => {
    expect(byRaw.has("[relative](12-08---consult-formatted.md)")).toBe(false);
    const rootInRelative = byRaw.get("[root-in-relative](wiki/results.md)")!;
    expect(rootInRelative.kind).toBe("missing-page");
    expect(rootInRelative.suggestion).toBe("wiki/results");
    expect(rootInRelative.fix).toBe("[root-in-relative](../../wiki/results.md)");
  });

  test("keeps root-absolute links root-absolute", () => {
    expect(byRaw.get("[rooted](/12-08---consult-raw)")!.fix).toBe(`[rooted](/${meetingDir}/12-08---consult-raw)`);
  });

  test("checks assets and ignores code, footnotes, external, app and redirected links", () => {
    expect(byRaw.get("![missing](images/fig.png)")!.kind).toBe("missing-asset");
    expect(byRaw.get("![missing](images/fig.png)")!.suggestion).toBe("wiki/images/fig.png");
    for (const raw of [
      "![present](images/real.png)",
      "[pdf](paper.pdf#page=3)",
      "[external](https://example.com)",
      "[app](/search)",
      "[redirected](/old-results)",
    ]) {
      expect(byRaw.has(raw)).toBe(false);
    }
    expect(result.issues.some((issue) => /not-a-link|also-not|inside-code|For a footnote/.test(issue.raw))).toBe(false);
  });

  test("treats folder links as their folder index, as the site does", () => {
    expect(byRaw.has("[[sources/meeting-notes/]]")).toBe(false);
  });

  test("flags page embeds the reader renders as images", () => {
    expect(byRaw.get("![[wiki/results]]")!.kind).toBe("page-embed");
  });

  test("applyFixes rewrites only links with a single target", () => {
    const changed = applyFixes(documents, result.issues);
    const text = changed.get(overview.relativePath)!;
    expect(text).toContain(`[[${meetingDir}/12-08---consult-formatted|12-08---consult-formatted]]`);
    expect(text).toContain("![missing](../../wiki/images/fig.png)");
    expect(text).toContain("[[wiki/results#Missing heading]]");
    const recheck = checkLinks(
      documents.map((document) => (document === overview ? { ...document, raw: text } : document)),
      assets,
      { redirects: [{ source: "/old-results", destination: "/wiki/results" }] },
    );
    expect(recheck.issues.filter((issue) => issue.fix)).toEqual([]);
  });
});

describe("headingIds", () => {
  test("matches rehype-slug for punctuation and duplicates", () => {
    const ids = headingIds("## September 24 — signed\n## Notes\n## Notes\n## **Bold** [link](x)\n");
    expect([...ids]).toEqual(["september-24--signed", "notes", "notes-1", "bold-link"]);
  });
});
