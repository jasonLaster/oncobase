import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snapshot from "./claims-ingestion-snapshot.json";

test("every figure the page reads has a command and the same value in the provenance list", () => {
  const { values, figures } = snapshot;
  expect(Object.keys(values).sort()).toEqual(figures.map(f => f.id).sort());
  for (const f of figures) {
    expect(f.command.length).toBeGreaterThan(10);
    expect(values[f.id as keyof typeof values]).toEqual(f.value);
  }
  expect(snapshot.source.commit).toMatch(/^[0-9a-f]{40}$/);
});

test("the shown records agree with the counts and the assignment", () => {
  const v = snapshot.values;
  expect(v["paperKind_diagnostic-accuracy"] + v["paperKind_model-discrimination"] + v["paperKind_reported-percentage"]).toBe(v.paperResults);
  expect(v.paperFrom_Results + v.paperFrom_Table2 + v.paperFrom_Supplement1).toBe(v.paperResults);
  expect(v.verify_matched_body + v.verify_matched_table + v.verify_matched_supplement).toBe(v.verify_spans);
  expect(v.ledgerPoolRuns + v.ledgerOtherRuns).toBe(v.ledgerRuns);
  expect(snapshot.ledger.assign.event.pmids).toContain(snapshot.paper.pmid);
  expect(snapshot.record.value.n).toBe(743);
  expect(snapshot.auditAdded.quote).toContain(String(snapshot.auditAdded.value.auroc));
  expect(snapshot.waves).toHaveLength(v.chartWaves);
});

test("the markdown twin prints the snapshot's figures", () => {
  const md = readFileSync(new URL("../../public/claims-ingestion.md", import.meta.url), "utf8");
  const v = snapshot.values;
  for (const id of ["ledgerRuns", "ledgerPoolRuns", "ledgerPmids", "ledgerResultsAdded", "ledgerWaves", "medianUncachedPerVerified",
    "pool453_uncachedPerVerifiedResult", "paperResults", "verify_spans", "verify_matched_supplement", "paperWorkerVerified",
    "corpusAbstractOnlyPapers", "corpusPapers"] as const) {
    expect(md).toContain(Number(v[id]).toLocaleString("en-US"));
  }
  expect(md).toContain(`$${v.modalBilledUsd}`);
  expect(md).toContain(snapshot.auditAdded.quote);
  expect(md).toContain(snapshot.source.commit);
});
