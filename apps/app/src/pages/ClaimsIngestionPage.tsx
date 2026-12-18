import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useSearchParams } from "react-router";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Info, Network } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsIngestionRouteMetadata } from "../special-route-metadata";
import { asOf, auditAdded, audits, check, conflict, ledger, manuscript, paper, reading, record, source, values, verify, waves } from "./claims-ingestion-snapshot.json";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { CostCharts } from "./ClaimsIngestionChart";
import "./marketing-styles";
import claimsStyles from "./claims.css?inline";
import styles from "./claims-ingestion.css?inline";

adoptStyles("claims", claimsStyles);
adoptStyles("claims-ingestion", styles);

type FigureId = keyof typeof values;
const n = (id: FigureId) => Number(values[id]).toLocaleString("en-US");
const onco = source.base;
const at = (path: string, lines?: readonly number[]) => `${onco}/${path}${lines ? `#L${lines[0]}-L${lines[1]}` : ""}`;
const pmc = `https://pmc.ncbi.nlm.nih.gov/articles/${paper.pmcid}/`;
const ledgerFile = "docs/ingestion/ledger.jsonl";

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

/** The Claims pages' ⓘ: a plain idea first, the technical term on demand. */
function Note({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  return (
    <span className="ce-info" onPointerLeave={e => { if (e.pointerType === "mouse") tip.current?.hidePopover(); }}>
      <button type="button" aria-label={label} aria-describedby={id} popoverTarget={id}
        onPointerEnter={e => { if (e.pointerType === "mouse") tip.current?.showPopover(); }}
        onFocus={e => { if (e.target.matches(":focus-visible")) tip.current?.showPopover(); }}
        onBlur={() => tip.current?.hidePopover()}>
        <Info size={15} />
      </button>
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser"><b>{title}</b>{children}</span>
    </span>
  );
}

function Code({ label, children }: { label: string; children: string }) {
  return <div className="ce-code ci-code"><span>{label}</span><pre><code>{children}</code></pre></div>;
}

function Detail({ children }: { children: ReactNode }) {
  return <details className="ci-detail"><summary>Technical detail</summary><div>{children}</div></details>;
}

const assign = ledger.assign.event;
const sources = assign.sources[paper.pmid as keyof typeof assign.sources];

function Selection() {
  return (
    <>
      <p className="ci-lead">OnCo only assigns a paper to a worker when it can read the whole article, not just the abstract.</p>
      <p>
        A planner ranks the papers that would add the most, drops any already covered or already taken, and checks that
        PubMed Central has the article’s full text before it hands out a batch.
        Each assignment is a line in an append-only ledger. This is the one that gave the urine test paper to pool {assign.pool}.
        <Note label="About pools and waves" title="Pools and waves">
          A pool is one worker given one or two papers. A wave is a set of pools planned together from the same commit, so no
          paper goes to two workers.
        </Note>
      </p>
      <Code label={`${ledgerFile}, line ${ledger.assign.line}`}>{JSON.stringify(assign, null, 2)}</Code>
      <p className="ci-small">
        The entry pins the commit the worker starts from, the hash of the article XML and what that XML contains: {sources.tables} tables
        and {sources.supplements} supplementary files. <Ext href={at(ledgerFile, [ledger.assign.line, ledger.mergeLine])}>
          Read lines {ledger.assign.line} to {ledger.mergeLine} <ArrowUpRight size={14} /></Ext>
      </p>
      <Detail>
        <p>Before any network call, <code>filterCandidates</code> skips a paper for one of four reasons, in these words:</p>
        <ul>
          <li>“reserved for the blinded cohort pilot”</li>
          <li>“already has full-text results”</li>
          <li>“reviewed without cancer results”</li>
          <li>“assigned to pool <i>N</i>, not yet merged”</li>
        </ul>
        <p>
          <code>preflight</code> then maps PubMed ids to PubMed Central ids 200 at a time. A paper with no mapping is skipped
          with “no PMC mapping”. For the rest it fetches the article body, preferring the PubMed Central cloud archive, and stops as
          soon as the wave is full. Papers are dealt to pools in ranked order, so each pool gets a share of the most valuable ones.
        </p>
        <p>
          The check is whether the full text can be fetched, not the licence label. Europe PMC marks the Nature Medicine author
          manuscript {manuscript.manuscriptId} as not open access, yet PubMed Central serves its text, and pool {manuscript.pool} verified{" "}
          {manuscript.verifiedResults} results from it (<Ext href={at(ledgerFile, [manuscript.ledgerLine, manuscript.ledgerLine])}>ledger line {manuscript.ledgerLine}</Ext>).
        </p>
        <p><Ext href={at("scripts/reasoning/ingestion-ledger.ts", [125, 181])}>View the planner code <ArrowUpRight size={14} /></Ext></p>
      </Detail>
    </>
  );
}

function Reading() {
  return (
    <>
      <p className="ci-lead">The worker reads the article and its supplement in pieces, and keeps pictures of numbers out of the evidence.</p>
      <p>
        A reader script fetches the article once and prints only what the worker asks for: an outline, one table, one section or
        one supplement page. This paper’s main text has {reading.sections} sections, {reading.tables.length} tables
        and {reading.figures} figures. Much of the detail sits in the first supplement, a {reading.supplements[0][2].replace("PDF, ", "").replace(" pages", "-page")} PDF.
      </p>
      <ul className="ci-files" aria-label="Supplementary files">
        {reading.supplements.map(([name, file, kind]) => <li key={file}><b>{name}</b><span>{file}</span><span>{kind}</span></li>)}
      </ul>
      <div className="ci-pages">
        <figure data-kind="text">
          <span className="ci-page-no">PDF page {reading.textPage.page}</span>
          <strong>{reading.textPage.heading}…</strong>
          <figcaption>Has a text layer. A quote found here can be verified.</figcaption>
        </figure>
        <figure data-kind="image">
          <span className="ci-page-no">PDF page {reading.imagePage.page}</span>
          <strong>{reading.imagePage.heading}…</strong>
          <figcaption>The areas are drawn inside the image. Its numbers are a lead to check, never a fact.</figcaption>
        </figure>
      </div>
      <Detail>
        <p>
          Supplement text comes from the file’s own text layer: poppler’s <code>pdftotext</code> for a PDF, the document XML for a
          Word file. Optical character recognition can suggest where to look, but its output is never passed to the quote check.
          Spreadsheets are inventoried for structure and never verify a quotation.
        </p>
        <Code label="The reader, as the worker runs it">{`${reading.command}\n# ${reading.imagePage.textLayer}`}</Code>
        <p><Ext href={at("docs/INGESTION-WORKFLOW.md", [129, 165])}>Read the supplement rules <ArrowUpRight size={14} /></Ext></p>
      </Detail>
    </>
  );
}

const fields = [
  { key: "cohort", label: "Cohort", keys: ["evaluationPopulation", "n", "context"],
    text: `Who was counted: ${record.value.n} men with a valid urine result, out of 813 in the external validation group. The context quote holds both numbers so the denominator can be checked.` },
  { key: "endpoint", label: "Endpoint", keys: ["model", "predictionTask", "metric", "auroc"],
    text: "What was measured: how well the test separates men with grade group 2 or higher cancer on biopsy from men without it, as an area under the curve." },
  { key: "origin", label: "Time origin", keys: [],
    text: "None, and none is invented. Accuracy is judged at the biopsy, so this result has no clock. Survival results must say where follow-up starts: surgery, randomisation or diagnosis." },
  { key: "analysis", label: "Analysis", keys: ["validation", "development", "decisionCurve"],
    text: "How far to trust the setting: the model was locked and then tested in a separate cohort (external validation), and it was not chosen on these data." },
  { key: "uncertainty", label: "Uncertainty", keys: ["confidenceInterval", "endpointDefinition"],
    text: "The 95% interval, kept on the percentage scale the authors print. OnCo never converts a printed number; the definition says why the scales differ." },
  { key: "supersedes", label: "Supersedes", keys: [],
    text: "Empty: no earlier data cut of this study exists. When a trial reports again, the newer result names the older one here, and claims cite the newer one." },
] as const;

/** Pretty-print a record and tag each line with its top-level key, so a field can be highlighted. */
function recordLines(value: Record<string, unknown>) {
  const lines: { key?: string; text: string }[] = [{ text: "{" }];
  const entries = Object.entries(value);
  entries.forEach(([key, v], i) => {
    const body = JSON.stringify(v, null, 2).split("\n");
    body.forEach((line, j) => lines.push({
      key, text: `${j ? "  " : `  "${key}": `}${line}${j === body.length - 1 && i < entries.length - 1 ? "," : ""}`,
    }));
  });
  lines.push({ text: "}" });
  return lines;
}

function Extraction() {
  const [field, setField] = useState<(typeof fields)[number]["key"]>("cohort");
  const chosen = fields.find(f => f.key === field) ?? fields[0];
  const lines = recordLines(record.value);
  const shown = new Set<string>(chosen.keys);
  return (
    <>
      <p className="ci-lead">Each finding becomes one typed record that says who, what, how and how sure.</p>
      <p>
        The worker turned this paper into {n("paperResults")} records: {n("paperKind_diagnostic-accuracy")} accuracy rows,{" "}
        {n("paperKind_model-discrimination")} model comparisons and {n("paperKind_reported-percentage")} counts. Here is the headline
        one, the 18-gene test in the external validation group.
        <Note label="About PaperResult" title="PaperResult">
          The schema every extracted result must pass. A field that does not apply is left out rather than guessed.
        </Note>
      </p>
      <div className="ci-record ft-block-shot">
        <fieldset>
          <legend>Show a field</legend>
          {fields.map(f => (
            <label key={f.key}>
              <input type="radio" name="ci-field" checked={field === f.key} onChange={() => setField(f.key)} />
              {f.label}
            </label>
          ))}
        </fieldset>
        <div className="ce-code ci-code" aria-label={`${record.file}, lines ${record.lines[0]} to ${record.lines[1]}`} role="group">
          <span>{record.file.replace("src/data/", "")}</span>
          <pre><code>{lines.map((line, i) => (
            <span key={i} className="ci-line" data-on={shown.has(line.key ?? "") || undefined}>{line.text}{"\n"}</span>
          ))}</code></pre>
        </div>
        <p className="ci-field-note" aria-live="polite"><strong>{chosen.label}.</strong> {chosen.text}</p>
      </div>
      <p className="ci-small">
        <Ext href={at(record.file, record.lines)}>View the record <ArrowUpRight size={14} /></Ext>{" "}
        <Ext href={at("src/lib/paper-result.ts", [414, 430])}>Read the schema <ArrowUpRight size={14} /></Ext>
      </p>
      <Detail>
        <p>
          When the paper disagrees with itself, the record keeps both readings. {n("paperSourceConflicts")} of this paper’s records
          carry a <code>sourceConflict</code>. One of them:
        </p>
        <blockquote>{conflict.note}</blockquote>
        <p>
          A study with three or more arms gets one record per pairwise comparison, so no estimate is ever read as a head-to-head
          comparison that nobody made. <Ext href={at(record.file, conflict.lines)}>
            View the conflict <ArrowUpRight size={14} /></Ext>
        </p>
      </Detail>
    </>
  );
}

function Verification() {
  const [changed, setChanged] = useState(false);
  const quote = auditAdded.quote;
  const shown = changed ? quote.replace("0.802", check.changed) : quote;
  const [before, after] = shown.split(changed ? check.changed : "0.802");
  return (
    <>
      <p className="ci-lead">Every number must sit inside a quotation that a separate program finds, character for character, in the source.</p>
      <p>
        The worker copies the sentence that holds each number. A verifier then fetches the article and its supplement itself and
        searches for that exact text. A run of spaces or line breaks counts as one space; digits, signs and their order must match exactly.
      </p>
      <div className="ci-check ft-block-shot">
        <div className="ci-quote">
          <span className="ce-label">{verify.check.location}</span>
          <q>{before}<mark>{changed ? check.changed : "0.802"}</mark>{after}</q>
        </div>
        <div className="ci-verdict" data-ok={!changed} aria-live="polite">
          <code>{changed ? `${check.noMatch}` : `${verify.check.status} · ${check.match.split("\t")[1]}`}</code>
          <p>{changed
            ? "One digit changed, and the verifier finds nothing. The record would stay a lead and could not count as verified."
            : "Found in the supplement PDF’s text layer, on the page the record names."}</p>
        </div>
        <button type="button" className="lp-button" aria-pressed={changed} onClick={() => setChanged(c => !c)}>
          {changed ? "Restore 0.802" : `Change 0.802 to ${check.changed}`}
        </button>
      </div>
      <p className="ci-small">Both outputs are real: we ran the check on {source.commit.slice(0, 9)} on {asOf}.</p>
      <dl className="ci-tally" aria-label="Verifier results for this paper">
        <div><dt>In the article text</dt><dd>{n("verify_matched_body")}</dd></div>
        <div><dt>In a table</dt><dd>{n("verify_matched_table")}</dd></div>
        <div><dt>In the supplement</dt><dd>{n("verify_matched_supplement")}</dd></div>
        <div><dt>Not found</dt><dd>{n("verify_mismatch")}</dd></div>
      </dl>
      <Detail>
        <p>
          The {n("verify_spans")} checks include a separate check of each table’s column headings. In this quote, the PDF breaks the
          line inside the last pair of numbers; {check.lineBreak.replace("pdftotext -layout prints", "the text layer prints")}. Whitespace
          is collapsed before matching, so the quote still matches. Boundaries are checked too, so a quote of 12 cannot match inside 120.
        </p>
        <p>
          The worker’s own gate ran on Modal, which has no <code>pdftotext</code>, so supplement quotes stayed leads there: {n("paperWorkerVerified")}{" "}
          of this paper’s results counted as verified when the pool finished. The supplement quotes matched when checked locally with poppler.
        </p>
        <p>
          When only the abstract can be read, results quote the abstract and the record says so. In the raw result files,{" "}
          {n("corpusAbstractOnlyPapers")} of {n("corpusPapers")} papers rest on the abstract alone. An abstract rarely states a
          clock or harms, so those papers can never score full marks.
        </p>
        <p>
          <Ext href={at("scripts/reasoning/verify-fulltext-spans.ts", [146, 162])}>View the matching rule <ArrowUpRight size={14} /></Ext>{" "}
          <Ext href={at("scripts/reasoning/verify-fulltext-spans.ts", [253, 266])}>View the supplement search <ArrowUpRight size={14} /></Ext>
        </p>
      </Detail>
    </>
  );
}

function Audit() {
  const w81 = audits.wave81;
  const w82 = audits.wave82;
  return (
    <>
      <p className="ci-lead">After each wave, a second pass rereads the sources and fixes what the first pass got wrong or missed.</p>
      <p>
        The audit for this paper found two results that lived only in a supplement footnote. In the cohort the model was built in,
        the cross-validated area under the curve was 0.802 for the test without prostate volume and 0.821 with it.
        The footnote prints a second value beside each without naming which is which, so the records say that too.
      </p>
      <Code label={`Added by ${w81.title.split(":")[0]}`}>{JSON.stringify(auditAdded.value, null, 2)}</Code>
      <p className="ci-small">
        <Ext href={`https://github.com/jasonLaster/OnCo/commit/${w81.commit}`}>Read commit {w81.commit.slice(0, 9)} <ArrowUpRight size={14} /></Ext>{" "}
        “{w81.excerpt}”
      </p>
      <h4 className="ci-subhead">The next wave over: a result filed against the wrong group</h4>
      <p>
        In <Ext href={`https://doi.org/${w82.doi}`}>Li and colleagues’ blood test study</Ext>, a hazard ratio of 39.24 for
        bowel cancer coming back had been recorded for all 32 patients. The figure prints it only for the people with a blood sample
        within six weeks of surgery. The audit moved it to that group.
      </p>
      <table className="ci-diff">
        <caption>Result {w82.result}</caption>
        <thead><tr><th scope="col">Field</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>{w82.changes.map(([field, was, now]) => (
          <tr key={field} data-same={was === now || undefined}><th scope="row"><code>{field}</code></th><td>{was}</td><td>{now}</td></tr>
        ))}</tbody>
      </table>
      <Detail>
        <blockquote>{w82.quote}</blockquote>
        <blockquote>{w82.context}</blockquote>
        <p>
          The quote does not say which samples it covers; Figure 4D does. That is why the fix also adds a note on what is missing
          rather than a new number. <Ext href={`https://github.com/jasonLaster/OnCo/commit/${w82.commit}`}>Read commit {w82.commit.slice(0, 9)} <ArrowUpRight size={14} /></Ext>{" "}
          <Ext href={at(w82.file, w82.lines)}>View the result <ArrowUpRight size={14} /></Ext>
        </p>
      </Detail>
    </>
  );
}

function Cost() {
  return (
    <>
      <p className="ci-lead">Every run is logged with what it cost and what it added, so the process can be measured and made cheaper.</p>
      <dl className="ci-stats">
        <div><dt>Worker runs recorded</dt><dd>{n("ledgerRuns")}</dd></div>
        <div><dt>Papers</dt><dd>{n("ledgerPmids")}</dd></div>
        <div><dt>Results added</dt><dd>{n("ledgerResultsAdded")}</dd></div>
        <div><dt>Waves planned</dt><dd>{n("ledgerWaves")}</dd></div>
      </dl>
      <p className="ci-small">
        From {values.ledgerFirstRun.slice(0, 10)} to {values.ledgerLastRun.slice(0, 10)}, UTC. {n("ledgerPoolRuns")} runs were ingestion pools and{" "}
        {n("ledgerOtherRuns")} were fixes or coordination. Results added are rows written, counted before verification.
      </p>
      <p>
        Pool {assign.pool} took {values.pool453_minutes} minutes and {values.pool453_toolCalls} tool calls for both of its papers, and its
        checks ran for {values.pool453_modalMinutes} minutes on Modal. It used {n("pool453_uncachedInput")} fresh input tokens,
        or {n("pool453_uncachedPerVerifiedResult")} per verified result; the median pool used {n("medianUncachedPerVerified")}.
        <Note label="About tokens per verified result" title="Tokens per verified result">
          Fresh (uncached) input tokens a worker sent, divided by the results whose quotes the verifier matched. Cached tokens are
          re-sent context and cost less, so they are counted separately.
        </Note>
      </p>
      <CostCharts waves={waves} />
      <Detail>
        <ul>
          <li>{n("ledgerMerges")} merges dropped {n("ledgerDropped")} papers that two pools had both extracted.</li>
          <li>{n("firstBatchPassed")} of {n("firstBatchAssessed")} pools passed their first batch of checks.</li>
          <li>{n("ledgerImprove")} process changes were logged, each with the measure it should move.</li>
          <li>Modal billed ${values.modalBilledUsd.toFixed(2)} for checks from 11 to 17 December. The ledger records model tokens, not model dollars, so the cost of the models themselves is not shown here.</li>
          <li>{n("ledgerReconstructedRuns")} runs were rebuilt after the fact and claim no verified results.</li>
        </ul>
        <p>
          <Ext href={at("docs/ops/trends/series.json")}>Series data <ArrowUpRight size={14} /></Ext>{" "}
          <Ext href={at("docs/ops/trends/curves.svg")}>OnCo’s cost curves <ArrowUpRight size={14} /></Ext>{" "}
          <Ext href={at("docs/ops/reviews/2026-12-18-cost-curves.md")}>The cost review <ArrowUpRight size={14} /></Ext>
        </p>
      </Detail>
    </>
  );
}

const stages = [
  { id: "selection", label: "Selection", title: "Pick a paper OnCo can read in full", body: Selection },
  { id: "reading", label: "Reading", title: "Read the article and its supplement", body: Reading },
  { id: "extraction", label: "Extraction", title: "Turn each finding into a record", body: Extraction },
  { id: "verification", label: "Verification", title: "Check every quote against the source", body: Verification },
  { id: "audit", label: "Audit", title: "Reread and correct", body: Audit },
  { id: "ledger", label: "Ledger and cost", title: "Count what it cost", body: Cost },
] as const;

function Pipeline() {
  const [params, setParams] = useSearchParams();
  const index = Math.max(0, stages.findIndex(s => s.id === params.get("stage")));
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const go = (i: number, focus = false) => {
    setParams(i ? { stage: stages[i].id } : {}, { replace: true, preventScrollReset: true });
    if (focus) tabs.current[i]?.focus();
  };
  const onKey = (e: KeyboardEvent) => {
    const next = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: stages.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    go((next + stages.length) % stages.length, true);
  };
  const stage = stages[index];
  const Body = stage.body;
  return (
    <section className="lp-container ce-section ci-pipeline" id="pipeline" aria-labelledby="pipeline-title">
      <div className="lp-section-heading">
        <span className="ft-kicker"><Network size={17} /> The pipeline</span>
        <h2 id="pipeline-title">Six steps, one paper.</h2>
        <p>Step through what happened to the urine test paper, from the planner’s queue to the cost ledger.</p>
      </div>
      <div className="ci-rail" role="tablist" aria-label="Ingestion steps">
        {stages.map((s, i) => (
          <button key={s.id} ref={el => { tabs.current[i] = el; }} type="button" role="tab" id={`tab-${s.id}`}
            aria-selected={i === index} aria-controls="stage-panel" tabIndex={i === index ? 0 : -1}
            data-done={i < index || undefined} onClick={() => go(i)} onKeyDown={onKey}>
            <span className="ci-step-no">{i + 1}</span>{s.label}
          </button>
        ))}
      </div>
      <div className="ci-panel ft-block-shot" role="tabpanel" id="stage-panel" aria-labelledby={`tab-${stage.id}`}>
        <h3>{index + 1}. {stage.title}</h3>
        <Body />
        <div className="ci-nav">
          {index > 0 && <button type="button" onClick={() => go(index - 1)}><ArrowLeft size={16} /> {stages[index - 1].label}</button>}
          {index < stages.length - 1 && <button type="button" className="lp-button" onClick={() => go(index + 1)}>
            Next: {stages[index + 1].label} <ArrowRight size={16} /></button>}
        </div>
      </div>
    </section>
  );
}

const nav = [["paper", "The paper"], ["pipeline", "Pipeline"], ["limits", "Limits"]] as const;

export default function ClaimsIngestionPage() {
  useEffect(() => {
    updateClientRouteMetadata(claimsIngestionRouteMetadata());
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="landing-page ft-page ce-page ci-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#ingestion-main">Skip to content</a>
        <PublicHeader items={nav} navLabel="Ingestion sections" />
        <main id="ingestion-main">
          <section className="ft-hero-band" aria-labelledby="ingestion-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Ingestion</div>
              <h1 id="ingestion-title">From a paper <span>to a verified result.</span></h1>
              <p className="ft-hero-lede">
                You want to make a decision about your care, and you want something you can act on. There is rarely a large randomized
                trial for exactly your situation, and the other options may have none. So you decide on imperfect information, drawing on
                evidence from many places.
              </p>
              <p className="ft-hero-lede">
                That only works if each piece of evidence says exactly what was measured, in whom, and where the number came from. This
                page follows one published paper through the steps that make it checkable.
              </p>
            </div>
          </section>
          <section className="lp-container ce-section ci-paper" id="paper" aria-labelledby="paper-title">
            <div>
              <span className="ft-kicker"><BookOpen size={16} /> The paper we follow</span>
              <h2 id="paper-title">{paper.title}</h2>
              <p>{paper.authors} <i>{paper.journal}</i>, {paper.year}. Open access ({paper.license}).</p>
              <p className="ci-links">
                <Ext href={`https://doi.org/${paper.doi}`}>doi.org/{paper.doi} <ArrowUpRight size={14} /></Ext>
                <Ext href={`https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`}>PubMed {paper.pmid} <ArrowUpRight size={14} /></Ext>
                <Ext href={pmc}>Full text {paper.pmcid} <ArrowUpRight size={14} /></Ext>
              </p>
            </div>
            <div className="ci-why">
              <p>
                <strong>What the study asked.</strong> Can a urine test for 18 genes find prostate cancers worth treating better than the
                PSA blood test, so that fewer men have a biopsy they did not need? The authors built the test in one group of men and
                tested it in a second group of {record.value.n}.
              </p>
              <p>
                <strong>Why this paper.</strong> Its full text and supplement were read, most of its numbers are in the supplement, and a
                later audit added two results that appear only there.
              </p>
            </div>
          </section>
          <Pipeline />
          <section className="lp-container ce-section" id="limits" aria-labelledby="limits-title">
            <div className="lp-section-heading">
              <span className="ft-kicker">What this does not show</span>
              <h2 id="limits-title">Verified means quoted correctly, not proven.</h2>
            </div>
            <ul className="ci-limits">
              <li>A matched quote shows the number is in the paper. It does not show that the study was sound or that the number applies to you.</li>
              <li>This study compared tests on the same men. It did not compare men offered the test with men who were not, so it cannot show the test changes outcomes. OnCo’s pool for it says so and wires no treatment claim to it.</li>
              <li>Papers that cannot be read in full are kept to their abstract, and the record says so.</li>
              <li>This page explains how evidence is gathered. It is not medical advice and does not recommend a test or treatment. Discuss decisions with your care team.</li>
            </ul>
          </section>
          <section className="ft-cta" aria-labelledby="next-title">
            <div className="lp-container">
              <h2 id="next-title">See how verified results become claims.</h2>
              <div className="ft-hero-actions">
                <a className="lp-button" href="/claims">Explore the claims graph <ArrowRight size={16} /></a>
                <a className="lp-text-link" href="/claims/how-it-works">Technical walkthrough <ArrowRight size={16} /></a>
              </div>
            </div>
          </section>
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/claims"><ArrowLeft size={15} /> Claims engine</a>
                <a href="/claims-ingestion.md">For agents</a>
                <Ext href={at("docs/INGESTION-WORKFLOW.md")}><BookOpen size={15} /> Ingestion workflow</Ext>
              </nav>
            </div>
            <p className="ft-footer-credit">
              Figures come from OnCo at commit {source.commit.slice(0, 9)}, checked {asOf}. Discuss treatment decisions with your care team.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
