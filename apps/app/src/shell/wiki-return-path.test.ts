import { describe, expect, it } from "bun:test";
import { rememberWikiPath, wikiReturnPath } from "./wiki-return-path";

describe("wikiReturnPath", () => {
  it("returns the last wiki page and ignores chat and admin routes", () => {
    rememberWikiPath("/wiki/biomarkers", "?scope=public", "#her2");
    rememberWikiPath("/chat");
    rememberWikiPath("/chat/abc");
    rememberWikiPath("/admin/roles");
    expect(wikiReturnPath()).toBe("/wiki/biomarkers?scope=public#her2");
  });

  it("prefers a same-origin returnTo param", () => {
    rememberWikiPath("/about");
    expect(wikiReturnPath("?returnTo=%2Fwiki%2Ftimeline")).toBe("/wiki/timeline");
    expect(wikiReturnPath("?returnTo=%2F%2Fevil.example")).toBe("/about");
    expect(wikiReturnPath("?returnTo=https%3A%2F%2Fevil.example")).toBe("/about");
    expect(wikiReturnPath("?returnTo=%2Fchat%2Fabc")).toBe("/about");
  });
});
