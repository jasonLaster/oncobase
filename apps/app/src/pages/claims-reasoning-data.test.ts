import { expect, test } from "bun:test";
import snapshot from "./claims-reasoning-snapshot.json";
import * as data from "./claims-reasoning-data";

// The page renders claims-reasoning-data.ts. Each figure must match what the OnCo
// engine printed into the snapshot at the pinned commit.
const s = snapshot as unknown as Record<string, any>;
const short = (key: string) => key.split("/").pop();

test("the page is pinned to the snapshot's commit", () => {
  expect(data.commit).toBe(s.source.commit);
});

test("counts and kinds match the engine", () => {
  const c = s.counts;
  expect(data.counts).toEqual({
    claims: c.claims, effect: c.kinds.effect, translation: c.kinds.translation, practice: c.kinds.practice,
    typedAssumptions: c.typedAssumptions, typedClaims: c.typedClaims, untypedTranslations: c.untypedTranslations,
    defeatersAimedAtAssumption: c.defeatersAimedAtAssumption, supersededResults: c.supersededResults, composedInputs: c.composedInputs,
  });
  expect(Object.fromEntries(data.kinds)).toEqual(c.kinds);
  expect(data.kinds.map(([, v]) => v)).toEqual([...data.kinds.map(([, v]) => v)].sort((a, b) => b - a));
});

test("the pending change is labelled with the counts measured on its branch", () => {
  const p = s.pending;
  expect(data.pending).toEqual({
    untyped: p.counts.untypedTranslations, aimed: p.counts.defeatersAimedAtAssumption, typed: p.fromCommitMessages.typedIn8121c677a,
    aimedAdded: p.fromCommitMessages.aimedIn8121c677a, rekinded: p.fromCommitMessages.rekindedIn3a992d9e7,
    doubts: p.fromCommitMessages.newDoubtsFromRekind, doubtClaims: p.fromCommitMessages.claimsWithNewDoubts, left: p.counts.untyped,
  });
});

test("the transfer example is the recorded assumption, defeater and impact", () => {
  const t = s.transfer;
  const a = t.claim.assumptions[0];
  expect(data.transfer.claim).toBe(t.claim.id);
  expect(data.transfer.assumption).toEqual({
    id: a.id, kind: a.kind, bridges: a.bridges.join(", "), carries: a.carries, failsTo: a.failsTo, untestedPer: a.untestedPer, statement: a.statement,
  });
  expect(t.defeater.target).toEqual({ claim: t.claim.id, assumption: a.id });
  expect(data.transfer.defeater.id).toBe(t.defeater.id);
  expect(data.transfer.defeater.statement).toBe(t.defeater.statement);
  expect(t.statuses[0]).toEqual({ assumption: a.id, status: "contested" });
  expect([t.grade, t.gradeIfResolved]).toEqual(["very-low", "very-low"]);
  const { claims, inputs, cards, options } = t.impact;
  expect(data.transfer.impact).toEqual({ claims, inputs, cards, options });
});

test("the defeater that moves a grade is shown with the engine's ledgers", () => {
  const a = s.adc;
  expect(data.adc.claim).toBe(a.claim.id);
  expect(data.adc.statement).toBe(a.claim.statement);
  expect(data.adc.assumption).toBe(a.claim.assumptions[0].statement);
  expect(data.adc.defeater.statement).toBe(a.defeater.statement);
  expect(data.adc.defeater.quote).toBe(a.defeater.basis.quote.text);
  expect(data.adc.defeater.source).toBe(a.defeater.basis.quote.url);
  expect(a.premises.filter((p: { kind: string }) => p.kind === "effect").map((p: { tier: string }) => p.tier)).toEqual(["moderate", "moderate"]);
  for (const state of ["open", "resolved"] as const) {
    expect(data.adc[state].tier).toBe(a[state].tier);
    const entries = a[state].entries.filter((e: { domain: string }) => e.domain !== "note");
    expect(data.adc[state].entries.map(e => [e.domain, e.steps])).toEqual(entries.map((e: Record<string, unknown>) => [e.domain, e.steps]));
    for (const [i, e] of data.adc[state].entries.entries()) expect(entries[i].reason.startsWith(e.reason)).toBe(true);
  }
  // Only this aimed defeater changes its claim's tier when resolved.
  expect(s.aimedEffect.filter((d: { tier: string; tierIfResolved: string }) => d.tier !== d.tierIfResolved).map((d: { id: string }) => d.id)).toEqual([data.adc.defeater.id]);
});

test("certainty and supersession match the engine", () => {
  expect(data.certainty.claim).toBe(s.certainty.claim);
  expect(s.certainty.grade.start).toBe("high");
  expect(s.certainty.grade.tier).toBe("very-low");
  expect(data.certainty.entries).toEqual(s.certainty.grade.entries.map(({ domain, steps, reason }: Entry) => ({ domain, steps, reason })));
  const chain = [...s.supersession.chain].reverse();
  expect(data.cuts.map(c => c.id)).toEqual(chain.map((r: { id: string }) => r.id));
  for (const [i, c] of data.cuts.entries()) {
    const r = chain[i];
    expect([c.pmid, c.estimate, c.lower, c.upper, `median ${c.followUp} years`]).toEqual([r.pmid, r.estimate, r.confidenceInterval.lower, r.confidenceInterval.upper, r.followUp]);
    expect(r.citedBy).toEqual(i === chain.length - 1 ? [data.citedCut.claim] : []);
  }
});
type Entry = { domain: string; steps: number; reason: string };

test("the composition and its cases are composeEstimate's", () => {
  const worked = s.compositions.find((c: { id: string }) => c.id === data.composition.input);
  expect(data.composition.central).toBe(worked.central);
  expect(data.composition.baseline.value).toBe(s.composition.baseline.groups[0].percent);
  expect([data.composition.ratio.value, data.composition.ratio.lower, data.composition.ratio.upper])
    .toEqual([s.composition.ratio.estimate, s.composition.ratio.confidenceInterval.lower, s.composition.ratio.confidenceInterval.upper]);
  expect([data.composition.baseline.pmid, data.composition.ratio.pmid]).toEqual([s.composition.baseline.pmid, s.composition.ratio.pmid]);
  const named = worked.scenarios.filter((x: { kind: string }) => x.kind === "assumption-fails");
  const shown = data.composition.scenarios.filter(x => !x.assumption.startsWith("ratio-interval"));
  expect(shown.map(x => x.assumption).sort()).toEqual(named.map((x: { assumption: string }) => short(x.assumption)).sort());
  for (const x of shown) {
    const e = named.find((y: { assumption: string }) => short(y.assumption) === x.assumption);
    expect([x.failsTo, x.value, x.range]).toEqual([e.failsTo, e.value, e.range]);
  }
  const ends = worked.scenarios.filter((x: { kind: string }) => x.kind === "ratio-interval").map((x: { value: number }) => x.value).sort();
  expect(data.composition.scenarios.filter(x => x.assumption.startsWith("ratio-interval")).map(x => x.value).sort()).toEqual(ends);
  expect(data.compositions).toEqual(s.compositions.map(({ id, use, central, standing }: Record<string, unknown>) => ({ id, use, central, standing })));
  const cdk = s.compositions.find((c: { id: string }) => c.id === "hrpos-input-cdk46-after-olaparib-gbrca");
  expect(cdk.notes.map((x: { code: string }) => x.code)).toContain("ci-log-asymmetry");
  expect(cdk.scenarios.some((x: { kind: string }) => x.kind === "joint-ratio-interval")).toBe(false);
});

test("the back-test figures and impact reports are the pinned ones", () => {
  const b = s.backtest;
  expect(data.backtest).toEqual({ ratios: b.hazardRatiosWithInterval, rebuilt: b.standardErrorRebuilt, refused: b.refused, triangles: b.withinTrialTriangles,
    inside: b.directInsideIndirect, seMin: b.seRatioMin, seMax: b.seRatioMax, across: b.acrossTrialTriangles, pairs: b.candidatePairs });
  for (const [id, report] of Object.entries(data.impact)) {
    const { label: _label, ...rest } = report;
    expect(rest).toEqual(s.impact[id]);
  }
});
