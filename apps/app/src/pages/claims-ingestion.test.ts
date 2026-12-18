import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import snapshot from "./claims-ingestion-snapshot.json";
import hub from "./claims-hub-snapshot.json";

test("every figure the page reads has a command and the same value in the provenance list", () => {
  const { values, figures } = snapshot;
  expect(Object.keys(values).sort()).toEqual(figures.map(f => f.id).sort());
  for (const f of figures) {
    expect(f.command.length).toBeGreaterThan(10);
    expect(values[f.id as keyof typeof values]).toEqual(f.value);
  }
  expect(snapshot.source.commit).toMatch(/^[0-9a-f]{40}$/);
  // Pinned to the overview's commit, so the counts the two pages share agree.
  expect(snapshot.source.commit).toBe(hub.sourceCommit);
});

test("the counts add up and the shown record matches them", () => {
  const v = snapshot.values;
  expect(v["kind_diagnostic-accuracy"] + v["kind_model-discrimination"] + v["kind_reported-percentage"]).toBe(v.results);
  expect(v.verify_matched_body + v.verify_matched_table + v.verify_matched_supplement).toBe(v.verify_spans);
  expect(v.verify_matched).toBe(v.verify_spans);
  expect(snapshot.record.n).toBe(743);
  expect(snapshot.record.context).toContain(`${snapshot.record.enrolled} patients`);
  expect(snapshot.check.quote).toContain("0.802");
});

test("the markdown twin prints the snapshot's figures and the overview's counts", () => {
  const md = readFileSync(new URL("../../public/claims-ingestion.md", import.meta.url), "utf8");
  for (const value of Object.values(snapshot.values)) expect(md).toContain(Number(value).toLocaleString("en-US"));
  for (const id of ["full-text-papers", "results"]) expect(md).toContain(hub.figures.find(f => f.id === id)!.value.toLocaleString("en-US"));
  for (const id of ["ledger-runs", "ledger-pmids"] as const) expect(md).toContain(hub.counts[id].toLocaleString("en-US"));
  expect(md).toContain(snapshot.check.quote);
  expect(md).toContain(snapshot.source.commit);
});
