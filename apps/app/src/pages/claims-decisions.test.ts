import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import snapshot from "./claims-decisions-snapshot.json";
import hub from "./claims-hub-snapshot.json";
import { answerKey, decide } from "./claims-decisions";

const { aid, figures, engine, safety, statements } = snapshot;
const all = aid.inputs.reduce<Record<string, string>[]>(
  (out, input) => out.flatMap(a => input.options.map(([value]) => ({ ...a, [input.id]: value }))), [{}]);

test("the snapshot is pinned to one OnCo commit and its figures match its own records", () => {
  // The same OnCo commit and Explorer edition as the /claims overview (claims-hub-snapshot.json).
  expect(snapshot.source.commit).toBe(hub.sourceCommit);
  expect(snapshot.explorer.edition).toBe(hub.editionSeq);
  expect(figures.decisionModels.value).toBe(hub.figures.find(f => f.id === "decision-models")!.value);
  expect(figures.options.value).toBe(hub.counts["decision-options"]);
  expect(snapshot.explorer.decisionModels).toBe(figures.decisionModels.value);
  expect(snapshot.explorer.slice.id).toBe(aid.model.replace(/-decision$/, ""));
  expect(figures.aidAnswerSets.value).toBe(all.length);
  expect(aid.table.index).toHaveLength(all.length);
  expect(figures.aidDistinctResults.value).toBe(aid.table.rows.length);
  expect(figures.aidTableMismatches.value).toBe(0);
  // Commands live in public/claims-decisions.md so the bundle carries data only.
  const text = readFileSync(new URL("../../public/claims-decisions.md", import.meta.url), "utf8");
  for (const f of Object.values(figures)) {
    expect(Object.keys(f).sort()).toEqual(["label", "value"]);
    expect(text).toContain(`| ${Number(f.value).toLocaleString("en-GB")} | ${f.label} | \``);
  }
});

test("every answer set maps to known cards, each card once, and every card is reachable", () => {
  const seen = new Set<string>();
  for (const a of all) {
    const shown = decide(answerKey(a));
    expect(new Set(shown.map(s => s.id)).size).toBe(shown.length);
    for (const s of shown) {
      seen.add(s.id);
      for (const d of s.depends ?? []) expect(aid.labels).toContain(d);
    }
  }
  expect([...seen].sort()).toEqual(aid.cards.map(c => c.id).sort());
});

test("the press-release situation leaves PACIFIC undetermined on PD-L1 alone", () => {
  const shown = decide(answerKey({ surgery: "no", treatment: "together", driver: "neither", pdl1: "unknown" }));
  expect(shown.find(s => s.id === "siii-pacific")?.depends).toEqual(["PD-L1 tumour proportion score"]);
  expect(shown.find(s => s.id === "siii-low")?.depends).toEqual(["PD-L1 tumour proportion score"]);
  const below = decide(answerKey({ surgery: "no", treatment: "together", driver: "neither", pdl1: "negative" })).map(s => s.id);
  expect(below).toContain("siii-low");
  expect(below).not.toContain("siii-pacific");
});

test("the engine output lists missing dimensions in schema order", () => {
  const pacific = engine.lite.find(r => r.option === "siii-pacific")!;
  expect(pacific).toEqual({ option: "siii-pacific", eligibility: "undetermined", missingDimensions: ["driverAlteration", "pdl1TumourCells"] });
});

test("safety findings and statements are real engine records with hashes and dates", () => {
  expect(safety.plan.findings[0]).toMatchObject({ gate: "anthracycline-cumulative", severity: "hold", drugs: ["doxorubicin"] });
  expect(safety.validatePlan.valid).toBe(false);
  expect(safety.validatePlan.issues[0].detail).toBe("siii-pacific and siii-gem exclude each other");
  for (const s of statements) {
    expect(s.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(s.id.endsWith(s.sha256.slice(0, 12))).toBe(true);
    // OnCo's hashStatement: SHA-256 of the NFC text with whitespace runs collapsed and the ends trimmed.
    const normal = s.text.normalize("NFC").replace(/\s+/g, " ").trim();
    expect(createHash("sha256").update(normal, "utf8").digest("hex")).toBe(s.sha256);
    expect(s.checkedOn).toMatch(/^2026-12-\d\d$/);
  }
  expect(statements.map(s => s.id)).toContain("nice:ta798:7270c819484f");
});

test("the compiler's witness and program row for PACIFIC agree with the compiled table", () => {
  const { witness, program } = snapshot.compile;
  const shown = decide(answerKey(witness.answers as Record<string, string>));
  expect(shown.find(s => s.id === witness.card)).toEqual({ id: "siii-pacific" });
  expect(program.rel.map(r => r.length)).toEqual(aid.inputs.map(i => i.options.length));
  // An "m" answer keeps the option in play; a "d" answer anywhere rules it out.
  for (const a of all) {
    const out = aid.inputs.some((input, i) => program.rel[i][input.options.findIndex(([v]) => v === a[input.id])] === "d");
    expect(decide(answerKey(a)).some(s => s.id === "siii-pacific")).toBe(!out);
  }
});
