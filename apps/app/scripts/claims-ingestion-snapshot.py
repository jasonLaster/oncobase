"""Build src/pages/claims-ingestion-snapshot.json from OnCo at a pinned commit.

Usage: python3 scripts/claims-ingestion-snapshot.py <ref dir> <out json>
<ref dir> holds, from the pinned commit:
  ledger.jsonl            git show <sha>:docs/ingestion/ledger.jsonl
  pool453.json            git show <sha>:src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json
  verify-38635241.json    npx tsx scripts/reasoning/verify-fulltext-spans.ts --pmid 38635241 --json
                          (run in a detached worktree of <sha>, locally with poppler's pdftotext)

The corpus-wide counts (full-text papers, results, ledger runs) are not repeated here: the page reads them from
claims-hub-snapshot.json, pinned to the same commit, so both pages show the same numbers.
"""
import collections, json, re, sys

REF, OUT = sys.argv[1], sys.argv[2]
SHA = "49af03d02432be8b8d74f305b08f19ea49f93534"
G = f"git -C <OnCo checkout> show {SHA[:9]}:"
PMID = "38635241"
POOL_FILE = "src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json"

ev = [json.loads(l) for l in open(f"{REF}/ledger.jsonl").read().splitlines()]
verify = json.load(open(f"{REF}/verify-38635241.json"))
pool = json.load(open(f"{REF}/pool453.json"))[PMID]

assign_line, assign = next((i + 1, e) for i, e in enumerate(ev) if e["event"] == "assign" and e["pool"] == "453")
run_line = next(i + 1 for i, e in enumerate(ev) if e["event"] == "run" and e["pool"] == "453")
merge_line = next(i + 1 for i, e in enumerate(ev) if e["event"] == "merge" and e["pool"] == "453")
src = assign["sources"][PMID]

P = f"{G}{POOL_FILE} | python3 -c 'import json,sys; r=json.load(sys.stdin)[\"{PMID}\"]; "
V = "npx tsx scripts/reasoning/verify-fulltext-spans.ts --pmid 38635241 --json (local, poppler pdftotext, 2026-12-18)"
figures = []
def fig(id, label, value, command):
    figures.append({"id": id, "label": label, "value": value, "command": command})

kinds = collections.Counter(x["kind"] for x in pool)
fig("results", "PaperResult rows for PMID 38635241", len(pool), P + "print(len(r))'")
for k, v in kinds.items():
    fig("kind_" + k, f"Rows of kind {k}", v, P + f"print(sum(x[\"kind\"]==\"{k}\" for x in r))'")
fig("conflicts", "Rows that keep a second, conflicting printed value", sum("sourceConflict" in x for x in pool), P + "print(sum(\"sourceConflict\" in x for x in r))'")
for k in ["spans", "matched", "matched-body", "matched-table", "matched-supplement", "mismatch"]:
    fig("verify_" + k.replace("-", "_"), f"Verifier checks: {k}", verify["totals"][k], V + f" | .totals[\"{k}\"]")
fig("tables", "Tables in the article XML, as the assign event records", src["tables"], f"{G}docs/ingestion/ledger.jsonl | sed -n {assign_line}p | jq '.sources[\"{PMID}\"].tables'")
fig("supplements", "Supplementary files, as the assign event records", src["supplements"], f"{G}docs/ingestion/ledger.jsonl | sed -n {assign_line}p | jq '.sources[\"{PMID}\"].supplements'")

record, added = pool[6], pool[133]
assert record["model"] == "MPS2 without prostate volume" and record["validation"] == "external"
assert added["validation"] == "cross-validated" and verify["totals"]["mismatch"] == 0

snapshot = {
    "asOf": "2026-12-18",
    "source": {"repo": "jasonLaster/OnCo", "commit": SHA, "base": f"https://github.com/jasonLaster/OnCo/blob/{SHA}"},
    "paper": {"pmid": PMID, "pmcid": "PMC11190811", "doi": "10.1001/jamaoncol.2024.0455",
              "title": "Development and Validation of an 18-Gene Urine Test for High-Grade Prostate Cancer",
              "authors": "Tosoian JJ, Zhang Y, Xiao L, et al.", "journal": "JAMA Oncology", "year": 2024, "license": "CC BY"},
    "ledger": {"line": assign_line, "runLine": run_line, "mergeLine": merge_line, "wave": assign["wave"], "pool": assign["pool"]},
    "record": {"file": POOL_FILE, "lines": [165, 200], "n": record["n"], "cohort": record["evaluationPopulation"],
               "task": record["predictionTask"], "model": record["model"], "auroc": record["auroc"],
               "ci": record["confidenceInterval"], "validation": record["validation"],
               "chosenOnEvaluationData": record["development"]["chosenOnEvaluationData"],
               "location": record["source"]["location"], "context": record["context"]["text"].split(" … ")[0],
               "enrolled": int(re.match(r"Of (\d+) patients", record["context"]["text"]).group(1))},
    "check": {"lines": [5453, 5478], "quote": added["source"]["text"], "location": "Supplement 1, eTable 11 footnote, PDF page 13",
              "match": "matched-supplement", "changed": "0.803", "noMatch": "NO MATCH"},
    "audit": {"commit": "a4907b61e32094b4fcb03878aa89af23b9364bf5", "title": "Audit Wave 81"},
    "code": {"planner": ["scripts/reasoning/ingestion-ledger.ts", [141, 190]],
             "supplements": ["docs/INGESTION-WORKFLOW.md", [154, 163]],
             "schema": ["src/lib/paper-result.ts", [934, 979]],
             "verifier": ["scripts/reasoning/verify-fulltext-spans.ts", [255, 270]]},
    "values": {f["id"]: f["value"] for f in figures},
    "figures": figures,
}
json.dump(snapshot, open(OUT, "w"), indent=1, ensure_ascii=False)
open(OUT, "a").write("\n")
print(len(figures), "figures")
