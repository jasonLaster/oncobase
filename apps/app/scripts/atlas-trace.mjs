// node scripts/atlas-trace.mjs <synthetic holdout run directory>
// Only publish allowlisted tool arguments from the matched evaluation logs.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
const read = (file) => readFileSync(join(process.argv[2], file), "utf8");
const { revision, results } = JSON.parse(read("results.json"));
const cases = JSON.parse(
  readFileSync(new URL("../src/atlas/cases.json", import.meta.url), "utf8"),
);
const key = cases[0].key;
const calls = {};
await Promise.all(
  cases
    .filter((c) => c.key === key)
    .map(async (c) => {
      const r = await fetch(
        "https://expert-gazelle-103.convex.cloud/api/action",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            path: "evalInspect:runResults",
            args: { key, caseId: c.id },
          }),
        },
      );
      if (!r.ok) throw Error("Unable to verify archived run " + r.status);
      const { value } = await r.json();
      assert.equal(value.revision, revision);
      for (const arm of value.caseDetail.arms) {
        if (arm.arm !== "guided-graph") continue;
        const steps = arm.telemetry.toolSteps;

        const row = results.find((x) => x.id === c.id && x.arm === arm.arm);
        assert.equal(row.result, arm.result);
        const log = read(arm.arm + "-" + c.id + ".jsonl")
          .trim()
          .split("\n")
          .map(JSON.parse);
        assert.equal(log.length, steps.length);
        for (const [i, s] of steps.entries()) {
          const t = log[i];
          assert.equal(t.tool, s.tool);
          assert.equal(t.resultBytes, s.resultBytes);
          if (
            ![
              "evaluate_decision",
              "get_cohort",
              "get_supersession",
              "get_paper_results",
              "get_entity",
              "search_entities",
            ].includes(s.tool)
          )
            continue;
          const params = Object.fromEntries(
            [
              "id",
              "resultIdOrPmid",
              "pmid",
              "view",
              "kind",
              "query",
              "modelId",
              "fieldQuery",
              "find",
              "atoms",
              "priorDrugs",
              "patientSituation",
              "selectedOptionIds",
            ]
              .filter((k) => k in t.args)
              .map((k) => [k, t.args[k]]),
          );
          // Preserve one-based call numbers without repeating the case ID for each step.
          (calls[c.id] ??= [])[s.index - 1] = [s.tool, s.resultBytes, params];
        }
      }
    }),
);
console.log(Object.values(calls).flat().filter(Boolean).length);
writeFileSync(
  new URL("../src/atlas/trace-inputs.json", import.meta.url),
  JSON.stringify({
    revision,
    key,
    calls: Object.fromEntries(
      Object.entries(calls).sort(([a], [b]) => a.localeCompare(b)),
    ),
  }) + "\n",
);
