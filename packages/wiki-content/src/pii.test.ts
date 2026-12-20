import { describe, expect, test } from "bun:test";
import {
  applyPiiRedactions,
  findRedactionSpans,
  parseSitePiiPatterns,
  shouldShowPii,
  sitePiiPatterns,
} from "./pii.ts";

describe("PII redaction", () => {
  test("redacts fallback Diana identifiers", () => {
    expect(applyPiiRedactions("Diana Laster MRN 88855655")).toBe(
      "the patient MRN [redacted MRN]",
    );
    expect(applyPiiRedactions("Laster, Diana MRN 88855655")).toBe(
      "the patient MRN [redacted MRN]",
    );
  });

  test("preserves Diana-facing labels while redacting full identifiers", () => {
    expect(
      applyPiiRedactions(
        "## Relevance to Diana\n\nDiana's plan mentions Diana Laster.",
      ),
    ).toBe("## Relevance to Diana\n\nDiana's plan mentions the patient.");
  });

  test("honors explicit redaction blocks and reveal mode", () => {
    const input = "Before\n\n:::redact[private]\nsecret\n:::\n\nAfter";
    expect(applyPiiRedactions(input)).toBe("Before\n\nprivate\n\nAfter");
    expect(applyPiiRedactions(input, { mode: "revealed" })).toContain("secret");
  });

  test("reveals inline redactions only for matching sensitive include criteria", () => {
    const input =
      'Public <redact sensitive-include="serova" fallback="">Serova-only note</redact> done.';

    expect(applyPiiRedactions(input)).toBe("Public  done.");
    expect(
      applyPiiRedactions(input, { sensitiveIncludes: ["echo"] }),
    ).toBe("Public  done.");
    expect(
      applyPiiRedactions(input, { sensitiveIncludes: ["serova"] }),
    ).toBe("Public Serova-only note done.");
  });

  test("supports fallback labels and sensitive include criteria on block redactions", () => {
    const input = `Before

:::redact sensitive-include="serova echo" fallback="Vendor detail hidden."
Serova detail for a matching reader.
:::

After`;

    expect(applyPiiRedactions(input)).toBe(
      "Before\n\nVendor detail hidden.\n\nAfter",
    );
    expect(
      applyPiiRedactions(input, { sensitiveIncludes: ["ECHO"] }),
    ).toBe("Before\n\nSerova detail for a matching reader.\n\nAfter");
  });

  test("uses site-specific patterns without Diana fallback leakage", () => {
    const patterns = parseSitePiiPatterns(["/Friend Name/g=>the friend"]);
    expect(applyPiiRedactions("Friend Name met Diana", { patterns })).toBe(
      "the friend met Diana",
    );
  });

  test("neutralizes private destinations and preserves safe links", () => {
    const input = [
      "[Diana Laster](https://example.test/Diana%20Laster)",
      "",
      "[MRN 88855655][patient-record]",
      "",
      "[patient-record]: https://example.test/files/88855655.pdf",
    ].join("\n");

    expect(applyPiiRedactions(input)).toBe(
      [
        "[the patient](#redacted)",
        "",
        "[MRN [redacted MRN]][patient-record]",
        "",
        "[patient-record]: #redacted",
      ].join("\n"),
    );
  });

  test("restores every destination of a link-heavy page exactly once", () => {
    const links = Array.from({ length: 120 }, (_, index) =>
      `[Diana Laster ${index}](sources/annual-${index}.pdf)`);
    expect(applyPiiRedactions(links.join("\n"))).toBe(
      links.map((_, index) => `[the patient ${index}](sources/annual-${index}.pdf)`).join("\n"),
    );
  });

  test("redacts Diana-only identifiers, even with extra configured rules", () => {
    const patterns = sitePiiPatterns("diana", ["/SECRET/g=>private"]);
    for (const value of [
      "Pechter", "LASTER", "79476001", "64500001", "88855001", "A1830001",
      "12/11/1989", "12-11-1989", "1989-12-11", "19891211", "11-Dec-1989",
      "Dec 11, 1989", "December 11, 1989", "12/11/89", "100 Coronado", "Coronado Ave",
      "Coronado Avenue", "(914) 806-0000", "+1 914.806.0000", "9148060000",
      "jason. laster. 11@ gmail. com", "diana . pechter [at] gmail [dot] com",
      "card ending 0000", "s3://diana-omics-test/abc",
    ]) {
      expect(applyPiiRedactions(value, { patterns })).toMatch(/^\[.*\]$/);
      expect(applyPiiRedactions(value, { patterns: sitePiiPatterns("alpha") })).toBe(value);
    }
    expect(applyPiiRedactions("Jason Laster, Diana Pechter, SECRET plaster blaster", { patterns }))
      .toBe("the caregiver, the patient, private plaster blaster");
    expect(applyPiiRedactions("[mail](mailto:diana.pechter%40gmail.com) [profile](https://example.org/jason-laster-123)"))
      .toBe("[mail](#redacted) [profile](#redacted)");
    expect(applyPiiRedactions("[ref]: <mailto:jason.laster.11%40gmail.com>")).toBe("[ref]: #redacted");
    expect(applyPiiRedactions("[ok](https://example.org/a%20b?q=plaster)")).toBe("[ok](https://example.org/a%20b?q=plaster)");
  });

  test("parses truthy showPII query values", () => {
    expect(shouldShowPii("true")).toBe(true);
    expect(shouldShowPii(["1"])).toBe(true);
    expect(shouldShowPii("false")).toBe(false);
  });

  test("tracks nesting when :::columns appears inside :::redact without leaking", () => {
    const input = [
      "Public intro",
      "",
      ":::redact[Private comparison]",
      ":::columns",
      "### Left",
      "secret left",
      "### Right",
      "secret right",
      ":::",
      "still secret after columns",
      ":::",
      "",
      "Public outro",
    ].join("\n");

    const redacted = applyPiiRedactions(input, { patterns: [] });
    expect(redacted).toBe("Public intro\n\nPrivate comparison\n\nPublic outro");
    expect(redacted).not.toContain("secret");
    expect(redacted).not.toContain("still secret");

    const revealed = applyPiiRedactions(input, { mode: "revealed", patterns: [] });
    expect(revealed).toContain("secret left");
    expect(revealed).toContain("still secret after columns");
    expect(revealed).toContain(":::columns");

    const spans = findRedactionSpans(input);
    expect(spans).toHaveLength(1);
    expect(spans[0]!.content).toContain("still secret after columns");
  });

  test("handles :::redact nested inside :::columns without consuming the outer closer", () => {
    const input = [
      ":::columns",
      "### Column A",
      ":::redact[Hidden note]",
      "private detail",
      ":::",
      "### Column B",
      "visible detail",
      ":::",
    ].join("\n");

    const redacted = applyPiiRedactions(input, { patterns: [] });
    expect(redacted).toBe([
      ":::columns",
      "### Column A",
      "",
      "Hidden note",
      "",
      "### Column B",
      "visible detail",
      ":::",
    ].join("\n"));
    expect(redacted).not.toContain("private detail");
  });

  test("ignores bare ::: inside fenced code blocks inside :::redact", () => {
    const input = [
      ":::redact[Hidden code]",
      "```md",
      ":::columns",
      "example",
      ":::",
      "```",
      "secret tail",
      ":::",
      "",
      "After",
    ].join("\n");

    const redacted = applyPiiRedactions(input, { patterns: [] });
    expect(redacted).toBe("Hidden code\n\nAfter");
  });
});
