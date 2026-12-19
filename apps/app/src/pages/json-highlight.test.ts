import { describe, expect, test } from "bun:test";
import { formatJsonPretty, highlightJsonHast, tokenizeJson, tokenizePseudo } from "./json-highlight";

describe("tokenizeJson", () => {
  test("losslessly tokenizes JSON and JSONC with keys, strings, numbers, booleans, null, punctuation, and comments", () => {
    const sample = `// PaperResult
{
  "id": "create-x-os-hr-tnbc",
  "estimate": 0.52,
  "delta": -1.25e-3,
  "active": true,
  "shadow": false,
  "supersedes": null,
  "quote": "HR: \\"0.52\\" (a: b)" /* inline */
}`;
    const tokens = tokenizeJson(sample);
    expect(tokens.map((t) => t.text).join("")).toBe(sample);

    const byKind = (kind: string) => tokens.filter((t) => t.kind === kind).map((t) => t.text);
    expect(byKind("comment")).toEqual(["// PaperResult", "/* inline */"]);
    expect(byKind("key")).toEqual(['"id"', '"estimate"', '"delta"', '"active"', '"shadow"', '"supersedes"', '"quote"']);
    expect(byKind("str")).toEqual(['"create-x-os-hr-tnbc"', '"HR: \\"0.52\\" (a: b)"']);
    expect(byKind("num")).toEqual(["0.52", "-1.25e-3"]);
    expect(byKind("bool")).toEqual(["true", "false"]);
    expect(byKind("null")).toEqual(["null"]);
    expect(byKind("punct")).toContain("{");
    expect(byKind("punct")).toContain("}");
  });

  test("does not misclassify words containing keywords or digits inside identifiers", () => {
    const sample = '{ "label": "true-story", "n": 42 } // nullish 123abc';
    const tokens = tokenizeJson(sample);
    expect(tokens.map((t) => t.text).join("")).toBe(sample);
    expect(tokens.filter((t) => t.kind === "bool")).toHaveLength(0);
    expect(tokens.filter((t) => t.kind === "null")).toHaveLength(0);
    expect(tokens.filter((t) => t.kind === "num").map((t) => t.text)).toEqual(["42"]);
  });

  test("highlightJsonHast builds HAST span nodes for non-plain tokens", () => {
    const nodes = highlightJsonHast('{"ok": true}');
    expect(nodes.some((n) => n.type === "element" && n.properties.className[0] === "jh-key")).toBe(true);
    expect(nodes.some((n) => n.type === "element" && n.properties.className[0] === "jh-bool")).toBe(true);
  });

  test("formatJsonPretty formats compact JSON with 2-space indent and preserves JSONC", () => {
    expect(formatJsonPretty('{"a":1,"b":[2,3]}')).toBe('{\n  "a": 1,\n  "b": [\n    2,\n    3\n  ]\n}');
    const jsonc = '// comment\n{\n  "a": 1\n}';
    expect(formatJsonPretty(jsonc)).toBe(jsonc);
  });

  test("tokenizePseudo losslessly highlights keywords, calls, strings, numbers, and comments", () => {
    const sample = '// check\nfunction gradeClaim(x):\n  if x == "high": return 1';
    const tokens = tokenizePseudo(sample);
    expect(tokens.map((t) => t.text).join("")).toBe(sample);
    expect(tokens.filter((t) => t.kind === "comment").map((t) => t.text)).toEqual(["// check"]);
    expect(tokens.filter((t) => t.kind === "bool").map((t) => t.text)).toEqual(["function", "if", "return"]);
    expect(tokens.filter((t) => t.kind === "key").map((t) => t.text)).toEqual(["gradeClaim"]);
    expect(tokens.filter((t) => t.kind === "str").map((t) => t.text)).toEqual(['"high"']);
    expect(tokens.filter((t) => t.kind === "num").map((t) => t.text)).toEqual(["1"]);
  });
});
