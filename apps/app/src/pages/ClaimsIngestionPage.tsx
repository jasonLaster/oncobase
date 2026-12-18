import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, BookOpen } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsIngestionRouteMetadata } from "../marketing-route-metadata";
import { asOf, audit, check, code, ledger, paper, record, source, values } from "./claims-ingestion-snapshot.json";
import { counts, editionSeq, figures, sourceCommit } from "./claims-hub-snapshot.json";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { ClaimsSectionNav } from "./ClaimsSectionNav";
import "./marketing-styles";
import claimsStyles from "./claims.css?inline";
import styles from "./claims-ingestion.css?inline";

adoptStyles("claims", claimsStyles);
adoptStyles("claims-ingestion", styles);

const num = (value: number) => value.toLocaleString("en-US");
const v = (id: keyof typeof values) => num(values[id]);
const hub = (id: string) => num(figures.find(f => f.id === id)?.value ?? 0);
const at = (path: string, lines?: readonly number[]) => `${source.base}/${path}${lines ? `#L${lines[0]}-L${lines[1]}` : ""}`;
const codeAt = (key: keyof typeof code) => at(code[key][0] as string, code[key][1] as number[]);
const explorer = "https://onco.jlast.io";
const ledgerFile = "docs/ingestion/ledger.jsonl";

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children} <ArrowUpRight size={14} aria-hidden="true" /></a>;
}

const totals = [
  { value: hub("full-text-papers"), label: "papers with full-text results", href: `${explorer}/catalog?kind=paper`, where: "Paper catalog" },
  { value: hub("results"), label: "results, each stored with its source sentence", href: `${explorer}/catalog?kind=paper`, where: "Paper catalog" },
  { value: num(counts["ledger-runs"]), label: `logged worker runs over ${num(counts["ledger-pmids"])} papers`, href: `${explorer}/ingest`, where: "Ingest queue" },
];

const steps: { name: string; does: string; here: ReactNode; links: [string, string][] }[] = [
  { name: "Select", does: "A planner assigns a worker only papers whose full text PubMed Central can serve, skipping any already covered or taken.",
    here: <>Wave <code>{ledger.wave.replace("2026-12-", "")}</code>, pool {ledger.pool}. The assignment pins the base commit and hashes the article XML: {v("tables")} tables, {v("supplements")} supplementary files.</>,
    links: [[`ledger.jsonl L${ledger.line}–${ledger.mergeLine}`, at(ledgerFile, [ledger.line, ledger.mergeLine])], ["Planner", codeAt("planner")]] },
  { name: "Read", does: "The worker reads the article and its supplements through their text layer. A number inside an image is a lead to check, never evidence.",
    here: <>{v("verify_matched_supplement")} of its {v("verify_spans")} quoted passages sit in the supplement PDF, not the article.</>,
    links: [["Supplement rules", codeAt("supplements")]] },
  { name: "Extract", does: "Each finding becomes one typed PaperResult: who was studied, what was measured, how, how sure, and the sentence it came from.",
    here: <>{v("results")} results: {v("kind_diagnostic-accuracy")} test accuracy, {v("kind_model-discrimination")} model discrimination, {v("kind_reported-percentage")} percentages. {v("conflicts")} keep a second value where the paper contradicts itself.</>,
    links: [["Result file", at(record.file)], ["Schema", codeAt("schema")]] },
  { name: "Verify", does: "A separate program fetches the sources itself and must find every quote, character for character.",
    here: <>{v("verify_matched")} of {v("verify_spans")} found: {v("verify_matched_body")} in the text, {v("verify_matched_table")} in tables, {v("verify_matched_supplement")} in the supplement.</>,
    links: [["Verifier", codeAt("verifier")]] },
  { name: "Audit", does: "A later wave rereads the sources and corrects or adds results.",
    here: <>{audit.title} added two cross-validated results printed only in a supplement footnote: the quote checked below.</>,
    links: [[`Commit ${audit.commit.slice(0, 9)}`, `https://github.com/jasonLaster/OnCo/commit/${audit.commit}`]] },
];

const ci = record.ci;
const fields: { field: string; keys: string; value: string; why: string }[] = [
  { field: "Who was studied", keys: "evaluationPopulation, n",
    value: `${num(record.n)} men referred for prostate biopsy in an external validation cohort (${num(record.enrolled)} enrolled; the test ran on ${num(record.n)}).`,
    why: "Your situation is compared with this group. Each difference becomes an assumption the claim must state." },
  { field: "What was measured", keys: "predictionTask, auroc, confidenceInterval",
    value: `Finding grade group 2 or higher cancer on biopsy: area under the curve ${record.auroc} (95% CI ${ci.lower} to ${ci.upper}, on the paper’s percentage scale).`,
    why: "A claim can only carry over the outcome the study measured, on the scale it was printed." },
  { field: "How it was tested", keys: "validation, development",
    value: `${record.validation === "external" ? "External validation" : record.validation}: the model was fixed first and ${record.chosenOnEvaluationData ? "tuned" : "not tuned"} on these men.`,
    why: "A result tested on new people carries further than one fitted to the same data." },
  { field: "Where it is printed", keys: "source.location, source.text",
    value: `${record.location}, quoted word for word.`,
    why: "Anyone can open the paper and find the number." },
];

function Check() {
  const [changed, setChanged] = useState(false);
  const [before, after] = check.quote.split("0.802");
  return (
    <div className="ci-check">
      <p className="ci-where">{check.location}</p>
      <q>{before}<mark>{changed ? check.changed : "0.802"}</mark>{after}</q>
      <div className="ci-verdict" data-ok={!changed} aria-live="polite">
        <code>{changed ? check.noMatch : check.match}</code>
        <span>{changed ? "One digit changed, and the verifier finds nothing. The result stays a lead." : "Found in the supplement’s text layer, on the page the record names."}</span>
      </div>
      <button type="button" className="lp-button" aria-pressed={changed} onClick={() => setChanged(c => !c)}>
        {changed ? "Restore 0.802" : `Change 0.802 to ${check.changed}`}
      </button>
    </div>
  );
}

export default function ClaimsIngestionPage() {
  useEffect(() => {
    updateClientRouteMetadata(claimsIngestionRouteMetadata());
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="landing-page ft-page ce-page ci-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#ingestion-main">Skip to content</a>
        <PublicHeader current="claims" />
        <ClaimsSectionNav current="/claims/ingestion" />
        <main id="ingestion-main">
          <section className="ft-hero-band" aria-labelledby="ingestion-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker">Ingestion</div>
              <h1 id="ingestion-title">Every result, quoted <span>from the paper.</span></h1>
              <p className="ft-hero-lede">
                There is rarely a trial of people exactly like you, so OnCo translates the closest ones. That needs every result
                stored with who was studied, what was measured and the sentence it is printed in.
              </p>
              <dl className="ci-totals">
                {totals.map(t => (
                  <div key={t.label}>
                    <dd>{t.value}</dd>
                    <dt>{t.label}</dt>
                    <dd className="ci-data"><a href={t.href} target="_blank" rel="noopener noreferrer">{t.where} <ArrowUpRight size={14} aria-hidden="true" /></a></dd>
                  </div>
                ))}
              </dl>
              <p className="ci-asof">OnCo {sourceCommit.slice(0, 9)} and Explorer edition {editionSeq}, counted {asOf}.</p>
            </div>
          </section>

          <section className="lp-container ce-section" id="steps" aria-labelledby="steps-title">
            <div className="lp-section-heading">
              <span className="ft-kicker"><BookOpen size={16} /> One paper, five steps</span>
              <h2 id="steps-title">An 18-gene urine test for prostate cancer.</h2>
              <p>
                {paper.authors} <i>{paper.journal}</i>, {paper.year}: can a urine test find cancers worth treating better than a PSA
                blood test? <span className="ci-cite"><Ext href={`https://doi.org/${paper.doi}`}>DOI</Ext>{" "}
                  <Ext href={`https://pubmed.ncbi.nlm.nih.gov/${paper.pmid}/`}>PubMed {paper.pmid}</Ext>{" "}
                  <Ext href={`https://pmc.ncbi.nlm.nih.gov/articles/${paper.pmcid}/`}>Full text</Ext></span>
              </p>
            </div>
            <div className="ci-table">
              <table>
                <thead><tr><th scope="col">Step</th><th scope="col">What happens</th><th scope="col">For this paper</th><th scope="col">Source</th></tr></thead>
                <tbody>
                  {steps.map((s, i) => (
                    <tr key={s.name}>
                      <th scope="row"><span className="ci-no">{i + 1}</span>{s.name}</th>
                      <td>{s.does}</td>
                      <td>{s.here}</td>
                      <td><ul>{s.links.map(([label, href]) => <li key={href}><Ext href={href}>{label}</Ext></li>)}</ul></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="lp-container ce-section" id="record" aria-labelledby="record-title">
            <div className="lp-section-heading">
              <span className="ft-kicker">The record</span>
              <h2 id="record-title">What translation reads from one result.</h2>
              <p>The paper’s headline result, the {record.model} score, as OnCo stores it.</p>
            </div>
            <div className="ci-table">
              <table className="ci-fields">
                <thead><tr><th scope="col">Field</th><th scope="col">This result</th><th scope="col">Why translation needs it</th></tr></thead>
                <tbody>
                  {fields.map(f => (
                    <tr key={f.field}>
                      <th scope="row">{f.field}<code>{f.keys}</code></th>
                      <td>{f.value}</td>
                      <td>{f.why}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ci-links">
              <Ext href={at(record.file, record.lines)}>The record, lines {record.lines[0]}–{record.lines[1]}</Ext>
              <Ext href={codeAt("schema")}>PaperResult schema</Ext>
            </p>
          </section>

          <section className="lp-container ce-section" id="verify" aria-labelledby="verify-title">
            <div className="lp-section-heading">
              <span className="ft-kicker">The check</span>
              <h2 id="verify-title">Change one digit and the check fails.</h2>
              <p>
                The verifier collapses runs of spaces and line breaks; every digit, sign and its order must match. Both outputs
                below are real runs on {asOf}.
              </p>
            </div>
            <Check />
            <p className="ci-next">
              A match proves the number is printed in the paper. Whether it applies to you is the next step:{" "}
              <a href="/claims/reasoning">Reasoning</a> writes down what has to be assumed to carry it over.
            </p>
          </section>

          <section className="ft-cta" aria-labelledby="next-title">
            <div className="lp-container">
              <h2 id="next-title">Next: how results become claims.</h2>
              <div className="ft-hero-actions">
                <a className="lp-button" href="/claims/reasoning">Reasoning <ArrowRight size={16} /></a>
                <a className="lp-text-link" href="/claims/how-it-works">How it works <ArrowRight size={16} /></a>
                <a className="lp-text-link" href="/claims/docs/ingestion">Ingestion docs <ArrowRight size={16} /></a>
              </div>
            </div>
          </section>
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/claims-ingestion.md">For agents</a>
                <a href={at("docs/INGESTION-WORKFLOW.md")} target="_blank" rel="noopener noreferrer"><BookOpen size={15} /> Ingestion workflow</a>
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
