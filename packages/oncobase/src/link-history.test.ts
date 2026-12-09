import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { historicalRedirects, pageMoves, readMoveHistory, resolveMoves } from "./link-history";
import { applyFixes, checkLinks } from "./links";

let tmp: string | null = null;
afterEach(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

function run(cwd: string, ...args: string[]) {
  execFileSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { stdio: "ignore" });
}

function write(root: string, file: string, text: string) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
}

describe("resolveMoves", () => {
  test("follows chains to the file that exists now and skips paths reused later", () => {
    const moves = resolveMoves(
      [["a.md", "b.md"], ["b.md", "c.md"], ["kept.md", "gone.md"], ["x.md", "y.md"]],
      new Set(["c.md", "x.md", "y.md"]),
    );
    expect([...moves]).toEqual([["a.md", "c.md"], ["b.md", "c.md"]]);
  });
});

describe("readMoveHistory", () => {
  test("reads renames inside a vault folder, including names with spaces", () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "links-history-"));
    const vault = path.join(tmp, "obsidian");
    run(tmp, "init", "-q");
    write(vault, "old dir/Page One.md", "# One\nsame body that git can match as a rename\n");
    write(vault, "notes/a.md", "# A\nanother body long enough for rename detection\n");
    write(vault, "notes/b.md", "# B\nthird body long enough for rename detection here\n");
    write(vault, "notes/c.md", "# C\nfourth body long enough for rename detection here\n");
    run(tmp, "add", "-A");
    run(tmp, "commit", "-qm", "base");
    fs.mkdirSync(path.join(vault, "new dir"));
    fs.mkdirSync(path.join(vault, "archive/notes"), { recursive: true });
    run(tmp, "mv", "obsidian/old dir/Page One.md", "obsidian/new dir/Page One.md");
    for (const name of ["a", "b", "c"]) run(tmp, "mv", `obsidian/notes/${name}.md`, `obsidian/archive/notes/${name}.md`);
    run(tmp, "commit", "-qm", "move");

    const history = readMoveHistory(vault)!;
    expect(history.files.get("old dir/Page One.md")).toBe("new dir/Page One.md");
    expect(pageMoves(history).get("old dir/page one")).toBe("new dir/Page One");
    const rules = historicalRedirects(history, ["new dir/Page One", "archive/notes/a", "archive/notes/b", "archive/notes/c"]);
    expect(rules).toEqual([
      { source: "/notes/:path*", destination: "/archive/notes/:path*" },
      { source: "/old%20dir/Page%20One", destination: "/new%20dir/Page%20One" },
    ]);
    expect(historicalRedirects(history, ["new dir/Page One"], { exclude: (slug) => slug.startsWith("old dir/") }))
      .not.toContainEqual({ source: "/old%20dir/Page%20One", destination: "/new%20dir/Page%20One" });
  });
});

describe("checkLinks with history", () => {
  test("points links at a renamed page and withholds fixes in restricted pages", () => {
    const documents = [
      { slug: "wiki/plan", relativePath: "wiki/plan.md", title: "Plan", raw: "[[wiki/treatment/plan/index|plan]]" },
      { slug: "wiki/private", relativePath: "wiki/private.md", title: "P", raw: "[[wiki/treatment/plan/index]]", sensitive: true },
      { slug: "wiki/care/plan", relativePath: "wiki/care/plan.md", title: "Care plan", raw: "" },
    ];
    const result = checkLinks(documents, [], { pageMoves: new Map([["wiki/treatment/plan/index", "wiki/care/plan"]]) });
    const [open, restricted] = result.issues;
    expect(open.suggestion).toBe("wiki/care/plan");
    expect(open.fix).toBe("[[wiki/care/plan|plan]]");
    expect(restricted.fixWithheld).toBe("restricted page");
    const changed = applyFixes(documents, result.issues);
    expect([...changed.keys()]).toEqual(["wiki/plan.md"]);
  });
});
