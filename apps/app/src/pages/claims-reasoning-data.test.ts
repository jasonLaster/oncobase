import { expect, test } from "bun:test";
import snapshot from "./claims-reasoning-snapshot.json";
import hub from "./claims-hub-snapshot.json";
import * as data from "./claims-reasoning-data";

// The page renders claims-reasoning-data.ts. Each figure must match what the OnCo
// engine printed into the snapshot at the pinned commit.
const s = snapshot as unknown as Record<string, any>;
const short = (key: string) => key.split("/").pop();

test("the page is pinned to the snapshot's commit, the same one as the hub", () => {
  expect(data.commit).toBe(s.source.commit);
  expect(hub.sourceCommit).toBe(s.source.commit);
});

test("counts match the engine and the hub", () => {
  const c = s.counts;
  expect(data.counts).toEqual({
    claims: c.registryClaims, typedAssumptions: c.registryTypedAssumptions, typedClaims: c.registryTypedClaims,
    defeatersAimedAtAssumption: c.defeatersAimedAtAssumption, composedInputs: c.composedInputs,
  });
  const figure = (id: string) => hub.figures.find(f => f.id === id)?.value;
  expect([figure("claims"), figure("typed-assumptions"), hub.counts["claims-with-typed-assumptions"]])
    .toEqual([data.counts.claims, data.counts.typedAssumptions, data.counts.typedClaims]);
});

test("the worked translation is the recorded claim, assumptions, defeater and impact", () => {
  const t = s.transfer;
  expect(data.transfer.claim).toBe(t.claim.id);
  expect(t.claim.premises).toContain(data.transfer.source.claim);
  expect(data.transfer.assumptions).toEqual(t.claim.assumptions.map((a: Record<string, any>, i: number) => ({
    id: a.id, kind: a.kind, bridges: a.bridges.join(", "), carries: a.carries, failsTo: a.failsTo,
    status: t.statuses[i].status, statement: a.statement,
  })));
  expect(t.claim.assumptions[0].untestedPer).toBe(data.transfer.untestedPer);
  expect(t.defeater.target).toEqual({ claim: t.claim.id, assumption: data.transfer.assumptions[0].id });
  expect([data.transfer.defeater.id, data.transfer.defeater.statement]).toEqual([t.defeater.id, t.defeater.statement]);
  expect([t.grade, t.gradeIfResolved]).toEqual(["very-low", "very-low"]);
  const { claims, inputs, cards, options } = t.impact;
  expect(data.transfer.impact).toEqual({ claims, inputs, cards, options });
});

test("the source trial figures and quotation are the recorded result", () => {
  const r = s.composition.ratio;
  const src = data.transfer.source;
  expect([src.pmid, src.estimate, src.lower, src.upper, src.quote])
    .toEqual([r.pmid, r.estimate, r.confidenceInterval.lower, r.confidenceInterval.upper, r.source.text]);
});

test("the composition and its fallbacks are composeEstimate's", () => {
  const c = data.composition;
  const worked = s.compositions.find((x: { id: string }) => x.id === c.input);
  expect([c.central, c.claim]).toEqual([worked.central, worked.claim]);
  const base = s.composition.baseline;
  expect([c.baseline.id, c.baseline.pmid, c.baseline.value, c.baseline.n]).toEqual([base.id, base.pmid, base.groups[0].percent, base.groups[0].n]);
  expect([c.ratio.id, c.ratio.value]).toEqual([s.composition.ratio.id, s.composition.ratio.estimate]);
  const named = worked.scenarios.filter((x: { kind: string }) => x.kind === "assumption-fails");
  expect(c.cases.map(x => x.assumption).sort()).toEqual(named.map((x: { assumption: string }) => short(x.assumption)).sort());
  for (const x of c.cases) {
    const e = named.find((y: { assumption: string }) => short(y.assumption) === x.assumption);
    const shown = e.value !== undefined ? `${e.value}%` : e.range ? `${e.range[0]}–${e.range[1]}%` : "No figure";
    expect([x.failsTo, x.value]).toEqual([e.failsTo, shown]);
  }
  const ends = Object.fromEntries(worked.scenarios.filter((x: { kind: string }) => x.kind === "ratio-interval").map((x: { end: string; value: number }) => [x.end, x.value]));
  expect(c.interval as Record<string, number>).toEqual(ends);
  expect(s.compositions.length).toBe(data.counts.composedInputs);
});

test("the defeater that moves a grade is shown with the engine's ledgers", () => {
  const a = s.adc;
  expect([data.adc.claim, data.adc.statement]).toEqual([a.claim.id, a.claim.statement]);
  expect(data.adc.assumption).toEqual({ id: a.claim.assumptions[0].id, statement: a.claim.assumptions[0].statement });
  expect(a.defeater.target.assumption).toBe(data.adc.assumption.id);
  expect([data.adc.defeater.id, data.adc.defeater.quote, data.adc.defeater.source]).toEqual([a.defeater.id, a.defeater.basis.quote.text, a.defeater.basis.quote.url]);
  expect(a.premises.filter((p: { kind: string }) => p.kind === "effect").map((p: { tier: string }) => p.tier)).toEqual([data.adc.start, data.adc.start]);
  for (const state of ["open", "resolved"] as const) {
    expect(a[state].start).toBe(data.adc.start);
    const indirect = a[state].entries.find((e: { domain: string }) => e.domain === "indirectness");
    expect({ tier: a[state].tier, steps: indirect.steps }).toEqual(data.adc[state]);
  }
  // Only this aimed defeater changes its claim's tier when resolved.
  expect(s.aimedEffect.filter((d: { tier: string; tierIfResolved: string }) => d.tier !== d.tierIfResolved).map((d: { id: string }) => d.id)).toEqual([data.adc.defeater.id]);
  expect(s.aimedEffect.length).toBe(data.counts.defeatersAimedAtAssumption);
});

test("kernel figures are KERNEL.md's measured table, labelled with the commit it was measured at", () => {
  const k = s.kernel;
  const t = k.measuredAtTip;
  expect(data.kernel.measuredAt).toBe(k.source.measuredAt);
  expect(data.kernel.doc).toContain(k.source.docCommit);
  expect(data.measured).toEqual({
    doubts: t["Doubts the program raised from result metadata"], high: t["Tier: high"], moderate: t["Tier: moderate"], low: t["Tier: low"],
    veryLow: t["Tier: very low"], untested: t["Tier: untested"], ledger: t["Ledger entries"], pairs: t["Option pairs across the 77 decision models"],
    headToHead: t["Pairs with a head-to-head claim"], incomparable: t["Pairs left incomparable"], gates: t["Safety gates (`SAFETY_GATES`)"],
  });
  const m = data.measured;
  expect(m.high + m.moderate + m.low + m.veryLow + m.untested).toBe(t["Claims graded"]);
  expect(m.headToHead + m.incomparable).toBe(m.pairs);
});
