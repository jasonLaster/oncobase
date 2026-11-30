import { describe, expect, test } from "bun:test";
import { buildDictationVocabulary, extractKeywords, markdownToPlainText } from "./dictation-vocabulary";

// Synthetic case text only: this repository is public.
const SUMMARY = `---
title: "For experts"
---

# For experts

**Sam is being treated for stage II TNBC at Example Health.** After KEYNOTE-522 and surgery, pathology showed [residual cancer burden (RCB)](/wiki/rcb) class II. Dr. Okafor and Mireille Dubois discussed pembrolizumab, capecitabine and the ASCENT-05 trial on November 3.

## Snapshot as of November 19, 2026

- **41 × 20 mm** residual disease; ctDNA was negative on the Signatera draw.
- See [[wiki/care/treatment-plan|the treatment plan]].

| Finding | Result |
|---|---|
| Lymphovascular invasion | Focal |
`;

const GLOSSARY = `# Terminology

<span id="dcis">**Ductal carcinoma in situ (DCIS)**</span> — Abnormal cells confined to a duct, discussed by Someone Important.

**BRCAness: a resemblance that needs evidence** — A tumor that looks BRCA-deficient. Olaparib is a PARP inhibitor.
`;

describe("dictation vocabulary", () => {
  test("pulls codes, drugs and names before labelled phrases", () => {
    const keywords = extractKeywords(SUMMARY);
    for (const term of ["TNBC", "KEYNOTE-522", "ASCENT-05", "ctDNA", "pembrolizumab", "capecitabine", "Okafor", "Mireille Dubois", "Signatera", "residual cancer burden", "RCB", "Lymphovascular invasion"]) {
      expect(keywords).toContain(term);
    }
    expect(keywords.indexOf("pembrolizumab")).toBeLessThan(keywords.indexOf("residual cancer burden"));
  });

  test("drops dates, measurements and vague link labels", () => {
    const keywords = extractKeywords(SUMMARY);
    expect(keywords).not.toContain("41 × 20 mm");
    expect(keywords).not.toContain("Snapshot as of November 19, 2026");
    expect(keywords).not.toContain("the treatment plan");
    expect(keywords).not.toContain("II");
  });

  test("glossary pages give terms but not proper names from prose", () => {
    const keywords = extractKeywords(GLOSSARY, { names: false });
    expect(keywords).toEqual(expect.arrayContaining(["Ductal carcinoma in situ", "DCIS", "BRCAness", "PARP", "olaparib"]));
    expect(keywords).not.toContain("Someone Important");
  });

  test("builds a prompt within the API limit and dedupes keywords", () => {
    const vocabulary = buildDictationVocabulary([SUMMARY + "\n\n" + "Long context sentence about the case. ".repeat(120)], [GLOSSARY, GLOSSARY]);
    expect(vocabulary.prompt!.length).toBeLessThanOrEqual(1800);
    expect(vocabulary.prompt).toContain("Sam is being treated");
    const lower = vocabulary.keywords!.map(term => term.toLowerCase());
    expect(new Set(lower).size).toBe(lower.length);
    expect(vocabulary.keywords!.every(term => !/[<>\r\n]/.test(term))).toBe(true);
  });

  test("works with no pages", () => {
    const vocabulary = buildDictationVocabulary([], []);
    expect(vocabulary.prompt).toMatch(/^A reader dictating/);
    expect(vocabulary.keywords).toBeUndefined();
  });

  test("plain text keeps link labels", () => {
    expect(markdownToPlainText("See [[a/b|the plan]] and [RCB](/x) **now**.")).toBe("See the plan and RCB now.");
  });
});
