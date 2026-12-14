import { expect, test } from "bun:test";
import { cases, resolveTrace, translation } from "./claims-example";

for (const endpoint of Object.keys(cases) as (keyof typeof cases)[]) {
  const { trials, grade, claim } = cases[endpoint];
  test(`${endpoint} evidence, source links and downstream records agree`, () => {
    expect(trials.map(t => t.evidence)).toEqual(claim.evidence);
    expect(new Set(trials.map(t => t.href.split("#")[0])).size).toBe(endpoint === "os" || endpoint === "dfs" ? 3 : 1);
    expect(new Set(trials.map(t => t.id)).size).toBe(trials.length);
    const isCapecitabine = endpoint === "os" || endpoint === "dfs";
    if (isCapecitabine) expect(translation.premises).toContain(claim.id);
    for (const { result, binding, detail, impact, evidence } of trials) {
      expect(detail.length).toBeGreaterThan(0);
      expect(evidence.result).toBe(result.id);
      expect(result.endpoint).toBe(cases[endpoint].endpoint);
      expect(binding.endpoint).toBe(claim.outcome.endpoint);
      expect(impact.direct).toContain(claim.id);
      if (isCapecitabine) expect(impact.transitive).toContain(translation.id);
      const { lower, upper, levelPercent } = result.confidenceInterval;
      expect(levelPercent).toBe(95);
      expect(lower).toBeGreaterThanOrEqual(0.25);
      expect(upper).toBeLessThanOrEqual(2);
      expect(result.estimate).toBeGreaterThan(lower);
      expect(result.estimate).toBeLessThan(upper);
    }
  });

  test(`${endpoint} certainty deductions resolve to the displayed studies and final grade`, () => {
    const levels = ["high", "moderate", "low", "very-low"];
    const steps = grade.ledger.reduce((n, entry) => n + entry.steps, levels.indexOf(grade.start));
    expect(levels[steps]).toBe(grade.tier);
    for (const entry of grade.ledger) {
      expect(entry.basis.length).toBeGreaterThan(0);
      for (const id of entry.basis) expect(trials.some(t => t.result.id === id)).toBe(true);
    }
  });
}

for (const example of ["capecitabine", "olaparib", "carboplatin"] as const) {
  test(`${example} resolves each public result to its own question and claim`, () => {
    const records = example === "capecitabine" ? [cases.os, cases.dfs] : [cases[example]];
    for (const data of records) {
      for (const trial of data.trials) {
        const trace = resolveTrace(example, trial.result.id, null);
        expect(trace.data).toBe(data);
        expect(trace.trial).toBe(trial);
        expect(new URLSearchParams(trace.query).get("result")).toBe(trial.result.id);
      }
    }
    const other = example === "olaparib" ? cases.os : cases.olaparib;
    const fallback = resolveTrace(example, other.trials[0].result.id, "dfs");
    expect(fallback.data).toBe(records[0]);
    expect(fallback.trial).toBeUndefined();
    expect(fallback.query).not.toContain("result");
  });
}
