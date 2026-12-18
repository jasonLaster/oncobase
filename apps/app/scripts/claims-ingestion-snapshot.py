"""Build src/pages/claims-ingestion-snapshot.json from OnCo at a pinned commit.

Usage: python3 scripts/claims-ingestion-snapshot.py <ref dir> <out json> <OnCo worktree at the commit>
<ref dir> holds docs/ingestion/ledger.jsonl as ledger.jsonl, docs/ops/trends/series.json as series.json and
src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json as pool453.json, each from `git show <sha>:<path>`.

Inputs: files extracted with `git show <sha>:<path>` into ref/, the verifier JSON from
`npx tsx scripts/reasoning/verify-fulltext-spans.ts --pmid 38635241 --json` and the ledger report from
`ingestion-ledger.ts report --json`, both run in a detached worktree of that commit.
"""
import collections, json, sys

REF, OUT = sys.argv[1], sys.argv[2]
SHA = "33085788ae81cb294c227434490a7b5d82313398"
G = f"git -C <OnCo checkout> show {SHA[:9]}:"
PMID = "38635241"

ledger_lines = open(f"{REF}/ledger.jsonl").read().splitlines()
ev = [json.loads(l) for l in ledger_lines]
runs = [e for e in ev if e["event"] == "run"]
assigns = [e for e in ev if e["event"] == "assign"]
merges = [e for e in ev if e["event"] == "merge"]
disp = [e for e in ev if e["event"] == "disposition"]
report = json.load(open(f"{REF}/report.json"))
series = json.load(open(f"{REF}/series.json"))
verify = json.load(open(f"{REF}/verify-38635241.json"))
pool = json.load(open(f"{REF}/pool453.json"))[PMID]

def line_of(pred):
    for i, e in enumerate(ev):
        if pred(e):
            return i + 1, e
    raise SystemExit("missing ledger event")

assign_line, assign = line_of(lambda e: e["event"] == "assign" and e["pool"] == "453")
run_line, run = line_of(lambda e: e["event"] == "run" and e["pool"] == "453")
merge_line, merge = line_of(lambda e: e["event"] == "merge" and e["pool"] == "453")
row453 = next(r for r in report["rows"] if r["pool"] == "453")

L = f"{G}docs/ingestion/ledger.jsonl | python3 -c 'import json,sys; ev=[json.loads(l) for l in sys.stdin]; "
P = f"{G}src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json | python3 -c 'import json,sys,collections; r=json.load(sys.stdin)[\"38635241\"]; "
figures = []
def fig(id, label, value, command):
    figures.append({"id": id, "label": label, "value": value, "command": command})

kinds = collections.Counter(e.get("kind", "pool") for e in runs)
fig("ledgerRuns", "Recorded worker runs", len(runs), L + "print(sum(e[\"event\"]==\"run\" for e in ev))'")
fig("ledgerPoolRuns", "Runs recorded as ingestion pools", kinds["pool"], L + "print(sum(e[\"event\"]==\"run\" and e.get(\"kind\",\"pool\")==\"pool\" for e in ev))'")
fig("ledgerOtherRuns", "Runs recorded as other tasks (fix, coordinator, research)", len(runs) - kinds["pool"], "ledgerRuns minus ledgerPoolRuns")
fig("ledgerRunIds", "Distinct pool or task ids among runs", len({e["pool"] for e in runs}), L + "print(len({e[\"pool\"] for e in ev if e[\"event\"]==\"run\"}))'")
fig("ledgerFirstRun", "First run recorded (UTC)", min(e["at"] for e in runs), L + "print(min(e[\"at\"] for e in ev if e[\"event\"]==\"run\"))'")
fig("ledgerLastRun", "Last run recorded (UTC)", max(e["at"] for e in runs), L + "print(max(e[\"at\"] for e in ev if e[\"event\"]==\"run\"))'")
fig("ledgerPmids", "Distinct PubMed ids across runs", len({p for e in runs for p in e["pmids"]}), L + "print(len({p for e in ev if e[\"event\"]==\"run\" for p in e[\"pmids\"]}))'")
fig("ledgerResultsAdded", "Results added, summed over runs", sum(e.get("resultsAdded", 0) for e in runs), L + "print(sum(e.get(\"resultsAdded\",0) for e in ev if e[\"event\"]==\"run\"))'")
fig("ledgerAssigns", "Assign events", len(assigns), L + "print(sum(e[\"event\"]==\"assign\" for e in ev))'")
fig("ledgerWaves", "Waves named in assign events", len({e.get("wave") for e in assigns if e.get("wave")}), L + "print(len({e[\"wave\"] for e in ev if e[\"event\"]==\"assign\" and e.get(\"wave\")}))'")
fig("ledgerMerges", "Merge events", len(merges), L + "print(sum(e[\"event\"]==\"merge\" for e in ev))'")
fig("ledgerDropped", "PubMed ids dropped at merge as duplicates", sum(len(e["dropped"]) for e in merges), L + "print(sum(len(e[\"dropped\"]) for e in ev if e[\"event\"]==\"merge\"))'")
fig("ledgerDispositions", "Disposition events (blocked, failed, retracted, no results)", len(disp), L + "print(sum(e[\"event\"]==\"disposition\" for e in ev))'")
fig("ledgerImprove", "Process changes logged as improve events", sum(e["event"] == "improve" for e in ev), L + "print(sum(e[\"event\"]==\"improve\" for e in ev))'")
fig("ledgerReconstructedRuns", "Runs rebuilt after the fact (no verified credit)", sum(1 for e in runs if e.get("reconstructed")), L + "print(sum(1 for e in ev if e[\"event\"]==\"run\" and e.get(\"reconstructed\")))'")

R = "npx tsx scripts/reasoning/ingestion-ledger.ts report --json (ONCO_LEDGER_SOURCE=file)"
m = report["medians"]
fig("medianPools", "Pools in the report's medians", m["pools"], R + " | .medians.pools")
fig("medianUncachedPerVerified", "Median uncached input tokens per verified result, per pool", m["uncachedPerVerifiedResult"], R + " | .medians.uncachedPerVerifiedResult")
fig("medianOutputPerVerified", "Median output tokens per verified result, per pool", m["outputPerVerifiedResult"], R + " | .medians.outputPerVerifiedResult")
fig("firstBatchAssessed", "Pools whose first Modal batch could be assessed", report["firstBatch"]["assessed"], R + " | .firstBatch.assessed")
fig("firstBatchPassed", "Pools whose first Modal batch passed", report["firstBatch"]["passed"], R + " | .firstBatch.passed")
for k, label in [("resultsAdded", "Pool 453 results added (both papers)"), ("verifiedResults", "Pool 453 verified results at the worker's gate"),
                 ("uncachedInput", "Pool 453 uncached input tokens"), ("outputTokens", "Pool 453 output tokens"),
                 ("uncachedPerVerifiedResult", "Pool 453 uncached input tokens per verified result"), ("minutes", "Pool 453 agent minutes"),
                 ("modalMinutes", "Pool 453 Modal minutes"), ("toolCalls", "Pool 453 tool calls")]:
    fig("pool453_" + k, label, row453[k], R + f" | .rows[] | select(.pool==\"453\") | .{k}")
fig("paperWorkerVerified", "Results for PMID 38635241 counted as verified at the worker's gate", run["verification"]["byPmid"][PMID], L + "print([e for e in ev if e[\"event\"]==\"run\" and e[\"pool\"]==\"453\"][0][\"verification\"][\"byPmid\"][\"38635241\"])'")

fig("paperResults", "PaperResult rows for PMID 38635241", len(pool), P + "print(len(r))'")
for k, v in collections.Counter(x["kind"] for x in pool).items():
    fig("paperKind_" + k, f"Rows of kind {k}", v, P + f"print(sum(x[\"kind\"]==\"{k}\" for x in r))'")
loc = collections.Counter(x["source"]["location"].split(",")[0] for x in pool)
for k, v in loc.items():
    fig("paperFrom_" + k.replace(" ", ""), f"Rows quoted from {k}", v, P + f"print(sum(x[\"source\"][\"location\"].startswith(\"{k}\") for x in r))'")
fig("paperSourceConflicts", "Rows that keep a second, conflicting printed value", sum("sourceConflict" in x for x in pool), P + "print(sum(\"sourceConflict\" in x for x in r))'")

V = "npx tsx scripts/reasoning/verify-fulltext-spans.ts --pmid 38635241 --json (local, with poppler pdftotext, 2026-12-18)"
for k in ["spans", "matched", "matched-body", "matched-table", "matched-supplement", "mismatch", "in-supplementary-appendix"]:
    fig("verify_" + k.replace("-", "_"), f"Verifier checks: {k}", verify["totals"][k], V + f" | .totals[\"{k}\"]")

import glob
fig("pool350_verified", "Results verified from the author manuscript PMC11384335 (pool 350)", next(e for e in runs if e["pool"] == "350")["verification"]["byPmid"]["38504017"],
    L + "print([e for e in ev if e[\"event\"]==\"run\" and e[\"pool\"]==\"350\"][0][\"verification\"][\"byPmid\"][\"38504017\"])'")
fig("audit82_source", "Audit Wave 82 before and after values for 39164471-crc-dfs", "cohort, group, nAnalysed, timeOrigin",
    "git -C <OnCo checkout> show 8dc74d6b2 -- src/data/paper-results-fulltext-pool455-mrd-2026-12.json")
WT = sys.argv[3]
sec = collections.Counter(); papers = collections.defaultdict(set)
files = glob.glob(f"{WT}/src/data/*paper-results*.json")
for f in files:
    d = json.load(open(f))
    for pmid, rs in (d.items() if isinstance(d, dict) else []):
        for r in rs if isinstance(rs, list) else []:
            s = r.get("source", {}).get("section"); sec[s] += 1; papers[pmid].add(s)
C = "python3 over src/data/*paper-results*.json (raw JSON batches only; results registered in TypeScript are not counted): "
fig("corpusJsonFiles", "Raw JSON result files", len(files), C + "count files")
fig("corpusRows", "Result rows in those files", sum(sec.values()), C + "count rows")
fig("corpusAbstractRows", "Rows quoted from an abstract", sec["abstract"], C + "rows with source.section == \"abstract\"")
fig("corpusPapers", "Papers (PubMed ids) in those files", len(papers), C + "distinct keys")
fig("corpusAbstractOnlyPapers", "Papers whose every row quotes the abstract", sum(1 for v in papers.values() if v == {"abstract"}), C + "papers whose rows are all abstract")

days = [d for d in series["days"] if d.get("modal")]
fig("modalBilledUsd", "Modal dollars billed, 11 to 17 December (UTC)", round(sum(d["modal"]["billedUsd"] or 0 for d in days), 2),
    f"{G}docs/ops/trends/series.json | jq '[.days[].modal.billedUsd // 0] | add'")

waves = [w for w in series["waves"] if w["verified"]]
fig("chartWaves", "Waves with verified results in the cost series", len(waves), f"{G}docs/ops/trends/series.json | jq '[.waves[] | select(.verified)] | length'")

snapshot = {
    "asOf": "2026-12-18",
    "source": {"repo": "jasonLaster/OnCo", "commit": SHA, "base": f"https://github.com/jasonLaster/OnCo/blob/{SHA}"},
    "note": "Every figure is computed from OnCo at the pinned commit; each entry in figures names its command, run from the OnCo checkout. The page reads values. Regenerate with apps/app/scripts/claims-ingestion-snapshot.py.",
    "paper": {"pmid": PMID, "pmcid": "PMC11190811", "doi": "10.1001/jamaoncol.2024.0455",
              "title": "Development and Validation of an 18-Gene Urine Test for High-Grade Prostate Cancer",
              "authors": "Tosoian JJ, Zhang Y, Xiao L, et al.", "journal": "JAMA Oncology", "year": 2024, "license": "CC BY",
              "resolvedWith": "https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=EXT_ID:38635241%20AND%20SRC:MED&resultType=core&format=json"},
    "ledger": {"assign": {"line": assign_line, "event": assign}, "runLine": run_line, "mergeLine": merge_line},
    "record": {"file": "src/data/paper-results-fulltext-pool453-diagnostics-2026-12.json", "lines": [165, 200], "value": pool[6]},
    "conflict": {"lines": [519, 568], "note": next(x for x in pool if "sourceConflict" in x)["sourceConflict"]["note"]},
    "auditAdded": {"lines": [5453, 5478], "value": {k: pool[133][k] for k in ["model", "validation", "auroc", "n", "endpointDefinition"]}, "quote": pool[133]["source"]["text"]},
    "verify": {"check": {k: next(c for c in verify["checks"] if c["result"].endswith("[133]"))[k] for k in ["location", "status"]}},
    "waves": [{"wave": w["wave"].replace("2026-12-", ""), "pools": w["pools"], "verified": w["verified"],
               "uncachedPerVerified": w["uncachedPerVerified"], "outputPerVerified": w["outputPerVerified"],
               "modalUsd": w["modalUsd"], "modalUsdPerVerified": w["modalUsdPerVerified"]} for w in waves],
    "reading": {
        "command": "npx tsx scripts/reasoning/fulltext-digest.ts --pmid 38635241 --pmcid PMC11190811 [--supplement]",
        "sections": 18, "tables": ["Table 1, 19 by 11", "Table 2, 29 by 6"], "figures": 3,
        "supplements": [["Supplement 1", "jamaoncol-e240455-s001.pdf", "PDF, 24 pages"], ["Supplement 2", "jamaoncol-e240455-s002.xlsx", "Spreadsheet"],
                        ["Supplement 3", "jamaoncol-e240455-s003.xlsx", "Spreadsheet"], ["Supplement 4", "jamaoncol-e240455-s004.pdf", "PDF, 2 pages"],
                        ["Supplement 5", "jamaoncol-e240455-s005.pdf", "PDF, 1 page"]],
        "textPage": {"page": 13, "heading": "eTable 11. Model Coefficients from MPS2 Redevelopment Using Maximum Grade Group From All"},
        "imagePage": {"page": 19, "heading": "eFigure 6. MPS2 and MPS2+ Cross-Validated Area Under the ROC Curves for High-Grade Prostate",
                      "textLayer": "pdftotext -layout -f 19 -l 19 jamaoncol-e240455-s001.pdf: the caption and legend only; the areas are drawn inside the image"},
    },
    "check": {
        "command": "npx tsx scripts/reasoning/fulltext-digest.ts --pmid 38635241 --pmcid PMC11190811 --supplement --check \"<span>\"",
        "match": "Match\tjamaoncol-e240455-s001.pdf p13 (layout)",
        "changed": "0.803",
        "noMatch": "NO MATCH",
        "lineBreak": "pdftotext -layout prints \"(0.821\" at the end of one line and \"vs. 0.822).\" at the start of the next",
    },
    "manuscript": {"pool": "350", "pmid": "38504017", "pmcid": "PMC11384335", "manuscriptId": "NIHMS2015817",
                   "europePmcOpenAccess": "N", "verifiedResults": next(e for e in runs if e["pool"] == "350")["verification"]["byPmid"]["38504017"],
                   "ledgerLine": next(i + 1 for i, e in enumerate(ev) if e["event"] == "assign" and e["pool"] == "350")},
    "audits": {
        "wave81": {"commit": "a4907b61e32094b4fcb03878aa89af23b9364bf5", "date": "2026-12-18", "title": "Audit Wave 81: add development-cohort accuracy for the 18-gene urine test and say where two HLA survival ratios start",
                   "excerpt": "All 186 quotations that sit only in supplementary files were checked against the publishers' own files and match after whitespace is normalised; each table row was also checked by column, block and page. No result was dropped."},
        "wave82": {"commit": "8dc74d6b2bafb4ec1e2ebe52a9eb24b8d4c08066", "date": "2026-12-18", "title": "Audit Wave 82: place a bowel cancer hazard ratio on the six-week blood test it belongs to, and mark a blood score as outlook",
                   "pmid": "39164471", "pmcid": "PMC11393307", "paper": "Li X, Liu T, Bacchiocchi A, et al. EMBO Molecular Medicine, 2024", "doi": "10.1038/s44321-024-00115-0",
                   "result": "39164471-crc-dfs", "file": "src/data/paper-results-fulltext-pool455-mrd-2026-12.json", "lines": [1127, 1173],
                   "changes": [["cohort", "p455-l-crc", "p455-l-crc-landmark"], ["group", "Postoperative ctDNA detected", "ctDNA detected within six weeks of surgery"],
                               ["nAnalysed", "32", "28"], ["timeOrigin", "surgery", "surgery"]],
                   "quote": "The post-OP ctDNA positive patients had shorter disease-free survival (DFS) than ctDNA negative patients [hazard ratio (HR), 39.24, 95% confidence interval (CI): 8.00–192.61; log-rank p < 0.0001] (Fig. 4D).",
                   "context": "Of the 32 patients, 26 had plasma samples collected before surgery and 28 had plasma samples collected at landmark (within six weeks after surgery)."},
    },
    "values": {f["id"]: f["value"] for f in figures},
    "figures": figures,
}
assert pool[6]["model"] == "MPS2 without prostate volume" and pool[6]["validation"] == "external"
assert pool[133]["validation"] == "cross-validated"
json.dump(snapshot, open(OUT, "w"), indent=1, ensure_ascii=False)
open(OUT, "a").write("\n")
print(len(figures), "figures")
