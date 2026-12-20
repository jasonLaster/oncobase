import { expect, test } from "bun:test";
import { records } from "../../public/workbench/guided.json";

test("references resolve and compiled configs stay in source", () => {
  const ids = new Set(records.map((r) => r.id));
  expect(ids.size).toBe(records.length);
  for (const record of records) {
    for (const ref of record.refs) expect(ids.has(ref.to)).toBe(true);
    if (record.kind === "CompileConfig") expect(record.table).toBe("");
    if (record.kind === "PaperResult") {
      expect(JSON.parse(record.code).source.text).toBe(record.quote);
      expect(record.value.split("/")[1]).toBe(record.id);
    }
  }
});

for (const trace of ["create-x", "pacific"]) {
  test(`${trace} connects every layer to its paper via references and backlinks`, () => {
    const nodes = records.filter((r) => r.trace === trace || r.trace === "shared");
    expect(new Set(nodes.map((n) => n.layer))).toEqual(new Set([1, 2, 3, 4, 5]));
    const seen = new Set([nodes.find((n) => n.layer === 1)!.id]);
    for (const id of seen) {
      for (const node of nodes) {
        if (node.refs.some((r) => r.to === id)) seen.add(node.id);
        if (node.id === id)
          for (const ref of node.refs) {
            if (nodes.some((n) => n.id === ref.to)) seen.add(ref.to);
          }
      }
    }
    expect(seen.size).toBe(nodes.length);
  });
}

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import edition from "./workbench-data/edition.json";

function projection(name: string | number) {
  const file = new URL(`../../public/workbench/${edition.commit.slice(0, 9)}/${name}.gz`, import.meta.url);
  return JSON.parse(gunzipSync(readFileSync(file)).toString());
}

test("every indexed claim resolves to its revision bucket and all card and premise links resolve", () => {
  const rows = projection("evidence") as [string, string][];
  const keys = rows.filter(([kind]) => kind === "claim").map(([, key]) => key);
  const ids = new Set(keys.map((key) => key.slice(key.indexOf("/") + 1)));
  const indexed = new Set<string>();
  for (let bucket = 0; bucket < edition.buckets; bucket++) {
    const grades = projection(bucket);
    for (const key of Object.keys(grades)) {
      const grade = grades[key];
      if (parseInt(grade.rev.slice(0, 2), 16) % edition.buckets !== bucket) throw Error(key);
      for (const id of grade.backlinks) if (!ids.has(id)) throw Error(id);
      for (const card of grade.cards)
        for (const claim of card.claims) if (!ids.has(claim.id)) throw Error(claim.id);
      indexed.add(key);
    }
  }
  expect(indexed.size).toBe(edition.count);
  expect(keys.every((key) => indexed.has(key))).toBe(true);
  const references = projection("citations") as Record<string, string[]>;
  expect(Object.values(references).every((targets) => targets.every((key) => indexed.has(key)))).toBe(true);
});

import { claimTitle, resultLabel, readable } from "./workbench-labels";

test("graph labels describe outcomes while keeping study and population qualifiers", () => {
  expect(claimTitle("capecitabine-os-residual-tnbc-without-io")).toBe(
    "Capecitabine · overall survival in residual TNBC without immunotherapy",
  );
  expect(claimTitle("wave9h-pacific-os-hr-claim")).toBe("PACIFIC · overall survival hazard ratio");
  expect(readable("olympia-tnbc-neoadjuvant")).toBe("OlympiA TNBC neoadjuvant");
  expect(readable("ascent-03-itt")).toBe("ASCENT-03 intention-to-treat");
});
test("evidence labels use the reported endpoint and estimate without assuming a measure", () => {
  const record = records.find((r) => r.id === "create-x-os-hr-tnbc")!;
  const body = JSON.parse(record.code);
  expect(resultLabel(record.value, body)).toEqual({
    name: "CREATE-X TNBC",
    subtitle: "Overall survival · HR 0.52",
  });
  expect(resultLabel(record.value, undefined).subtitle).toBe("");
});

test("trial links resolve to corpus records and distinguish publication citations", () => {
  const index = projection("studies") as [string, string, string, string, string, number, string, string][];
  const ids = new Map((projection("entities") as [string, string, string][]).map(([kind, id]) => [id, kind]));
  const pairs = new Set<string>();
  for (const [trial, , paper] of index) {
    if (ids.get(trial) !== "trial" || ids.get(paper) !== "paper") throw Error(trial + " / " + paper);
    pairs.add(trial + "/" + paper);
  }
  expect(pairs.size).toBe(index.length);
  expect(
    index
      .filter((row) => row[0] === "geicam-ciboma")
      .map((row) => row[3])
      .sort(),
  ).toEqual(["31804894", "36346687", "40569606"]);
  expect(index.find((row) => row[0] === "create-x" && row[3] === "28564564")?.[7]).toBe("DOI");
});
