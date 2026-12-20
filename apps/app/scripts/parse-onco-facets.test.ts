import { describe, expect, test } from "bun:test";
import { extractFacets, normalizeTrialName } from "./parse-onco-facets";

describe("onco-ref-inspired facet parser", () => {
  test("extracts canonical drugs, trials, targets, and topics from oncology tweets", () => {
    const text =
      "TROPION-Breast02 showed Dato-DXd improved OS in 1L mTNBC vs chemo. Compare with Trodelvy (ASCENT-03) and HER3-DXd in HER3+ tumors.";
    const res = extractFacets(text);
    expect(res.topics).toContain("tnbc");
    expect(res.topics).toContain("adc");
    expect(res.drugs).toContain("dato-dxd");
    expect(res.drugs).toContain("sacituzumab-govitecan");
    expect(res.drugs).toContain("her3-dxd");
    expect(res.targets).toContain("her3");
    expect(res.trials.map((t) => t.label)).toEqual(["TROPION-Breast02", "ASCENT-03"]);
  });

  test("normalizes trial acronym variants to one canonical label", () => {
    expect(normalizeTrialName("KEYNOTE522")).toEqual({ id: "keynote-522", label: "KEYNOTE-522" });
    expect(normalizeTrialName("KEYNOTE 522")).toEqual({ id: "keynote-522", label: "KEYNOTE-522" });
    expect(normalizeTrialName("SERENA6")).toEqual({ id: "serena-6", label: "SERENA-6" });
    expect(normalizeTrialName("destiny-breast04")).toEqual({ id: "destiny-breast04", label: "DESTINY-Breast04" });
    expect(normalizeTrialName("TROPICS02")).toEqual({ id: "tropics-02", label: "TROPiCS-02" });
  });
});
