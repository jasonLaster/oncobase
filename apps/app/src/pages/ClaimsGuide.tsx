import { useState } from "react";
import { useSearchParams } from "react-router";
import {
  ArrowLeft, ArrowUpRight, Check, CircleAlert, CircleCheck, CodeXml, GitBranch, ShieldCheck, Terminal,
} from "lucide-react";
import { cases, checks, examples, exampleQuery, onco, schema, type Example, type ExampleId, type ExampleProps } from "./claims-example";
import { ExamplePicker } from "./ClaimExplorer";
import { VillageTexture } from "./LandingBrands";

function ValidationExample({ data }: { data: Example }) {
  const { claim, trials } = data;
  const { result, binding } = trials[0].fields;
  const downstream = data.outputs[0].fields;
  const [missing, setMissing] = useState(false);
  const [changed, setChanged] = useState(false);
  const [circular, setCircular] = useState(false);
  // A deliberately small, local illustration of three invariants. The server
  // never receives a record and the actual OnCo test suite stays in OnCo.
  const results = missing ? [] : [result.id];
  const endpoint = changed ? "disease-free-survival" : claim.outcome.endpoint;
  const dependency = "premises" in downstream ? downstream : null;
  const premises = circular ? [dependency?.id ?? claim.id] : [];
  const findings = [
    results.includes(claim.evidence[0].result) ? null : "The evidence line points to a missing result.",
    endpoint === binding.endpoint ? null : `The result measures ${data.endpoint.toLowerCase()}. Explain the endpoint difference or cite another result.`,
    dependency && premises.includes(dependency.id) && dependency.premises.includes(claim.id)
      ? "The effect claim now depends on a translation that already depends on it."
      : premises.includes(claim.id) ? "The effect claim now depends on itself." : null,
  ];
  const count = findings.filter(Boolean).length;
  return (
    <section className="lp-container ce-section" id="validate" aria-labelledby="validation-title">
      <div className="lp-section-heading">
        <span className="ft-kicker"><ShieldCheck size={17} /> Validation</span>
        <h2 id="validation-title">Try breaking the argument.</h2>
        <p>
          Edit a small copy of the example. These three checks run here in your browser.
          The full OnCo test suite also checks numbers, replaced estimates and missing explanations.
        </p>
      </div>
      <div className="ce-validation ft-block-shot">
        <fieldset>
          <legend>Change the example</legend>
          <label>
            <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />
            Delete the cited result
          </label>
          <label>
            <input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} />
            Change the claim to disease-free survival
          </label>
          <label>
            <input type="checkbox" checked={circular} onChange={(e) => setCircular(e.target.checked)} />
            Make the effect claim depend on {dependency ? "its translation" : "itself"}
          </label>
        </fieldset>
        <div className="ce-report" aria-live="polite" aria-atomic="true">
          <strong>{count ? `${count} ${count === 1 ? "issue" : "issues"} to review` : "All three checks pass"}</strong>
          {["Result ID resolves", "Endpoints match", "No circular premises"].map((name, i) => (
            <div key={name} data-gap={Boolean(findings[i])}>
              {findings[i] ? <CircleAlert size={17} /> : <CircleCheck size={17} />}
              {findings[i] || name}
            </div>
          ))}
        </div>
      </div>
      <a className="lp-text-link" href={checks} target="_blank" rel="noopener noreferrer">
        See the full checks in OnCo <ArrowUpRight size={16} />
      </a>
    </section>
  );
}

function Impact({ example }: { example: ExampleId }) {
  const results = example === "capecitabine" ? [...cases.os.trials, ...cases.dfs.trials] : cases[example].trials;
  const [params, setParams] = useSearchParams();
  const selected = results.find(r => r.result.id === params.get("result")) ?? results[0];
  const { impact, result } = selected;
  const command = `npx tsx scripts/reasoning/report.ts --impact ${result.id}`;
  const [status, setStatus] = useState("Copy command");
  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(command);
      setStatus("Copied");
    } catch {
      setStatus("Select the command to copy it");
    }
  }
  return (
    <section className="lp-container ce-section" id="impact" aria-labelledby="impact-title">
      <div className="lp-section-heading">
        <span className="ft-kicker"><GitBranch size={17} /> Impact analysis</span>
        <h2 id="impact-title">What needs another look?</h2>
        <p>
          Claims and their premises form a directed acyclic graph. Starting with a result ID,
          OnCo finds the claims that cite it, then follows each chain of dependent claims
          to the cards and model inputs a reviewer should revisit.
        </p>
      </div>
      <div className="ce-impact ft-block-shot">
        <label>
          Trace a result
          <select value={result.id} onChange={e => {
            setParams({ example, result: e.target.value }, { replace: true });
            setStatus("Copy command");
          }}>
            {results.map(t => <option key={t.result.id} value={t.result.id}>
              {t.label} · {example === "capecitabine" ? t.result.endpoint : t.title}{t.result.cohort === "geicam-ciboma-neoadjuvant" && " · Subgroup"}
            </option>)}
          </select>
        </label>
        <dl aria-live="polite" aria-atomic="true">
          {([
            ["Direct claims", impact.direct], ["Dependent claims", impact.transitive],
            ["Objections", impact.defeaters], ["Decision cards", impact.cards],
            ["Model inputs", impact.inputs], ["Trial records", impact.trials],
          ] as const).map(([name, ids]) => (
            <div key={name}>
              <dt><b>{ids.length}</b> {name}</dt>
              <dd>{ids.length ? ids.map(id => <code key={id}>{id}</code>) : "None linked"}</dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="ft-caption">These are saved results from OnCo’s impact report.{" "}
        {example === "capecitabine" ? "Try SYSUCC-001 disease-free survival to see a result that reaches three claims directly."
          : example === "olaparib" ? "Compare the full trial with its subgroups to see which records cite each estimate."
          : "The BrighTNess claim appears in a decision model. The report counts published decision cards separately."}</p>
      <div className="ce-terminal">
        <div className="ce-toolbar">
          <span><Terminal size={16} /> Run in the OnCo checkout</span>
          <button type="button" onClick={copyCommand} aria-live="polite">
            {status === "Copied" && <Check size={16} />} {status}
          </button>
        </div>
        <code>{command}</code>
      </div>
      <a className="lp-text-link" href={`${onco}/scripts/reasoning/report.ts#L46-L47`} target="_blank" rel="noopener noreferrer">
        View the report script <ArrowUpRight size={16} />
      </a>
    </section>
  );
}

export function ClaimsGuide({ example, onChange }: ExampleProps) {
  const data = cases[examples[example].key];
  const { claim } = data;
  const excerpt = JSON.stringify({ id: claim.id, kind: claim.kind, outcome: claim.outcome, evidence: claim.evidence.slice(0, 1) }, null, 2);
  const back = "/claims" + exampleQuery(example);
  return (
    <>
      <section className="ft-hero-band" id="model" aria-labelledby="guide-title">
        <VillageTexture />
        <div className="ft-hero lp-container">
          <div className="ft-kicker ce-kicker">
            <a href={back}><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span>
            <ExamplePicker example={example} onChange={onChange} />
          </div>
          <h1 id="guide-title">Inside the <span>argument graph.</span></h1>
          <p className="ft-hero-lede">
            A result records what a trial measured. An evidence line connects the result
            to a claim and says how it supports or challenges it.
          </p>
          <div className="ce-model lp-browser">
            <div>
              <span className="ft-kicker"><CodeXml size={17} /> Data model</span>
              <h2>An evidence line.</h2>
              <dl>
                <dt>result</dt>
                <dd>A stable ID points to the estimate, cohort and source passage.</dd>
                <dt>direction</dt>
                <dd>Evidence can support or dispute the same claim. Both stay visible.</dd>
                <dt>inference</dt>
                <dd>A randomized subgroup gets its own label. Reviewers can tell it apart from the full trial comparison.</dd>
              </dl>
            </div>
            <div className="ce-code">
              <span>Claim · selected fields</span>
              <pre><code>{excerpt.split(/("(?:result|direction|inference)")/).map((part, i) =>
                i % 2 ? <span key={part} className="ce-key">{part}</span> : part
              )}</code></pre>
            </div>
          </div>
          <p className="ft-caption">
            This excerpt shows one evidence line. The full record includes applicability notes and other estimates.{" "}
            <a href={schema} target="_blank" rel="noopener noreferrer">Read the schema <ArrowUpRight size={14} /></a>
          </p>
        </div>
      </section>
      <ValidationExample key={`validation-${example}`} data={data} />
      <Impact key={`impact-${example}`} example={example} />
      <section className="ft-cta" aria-label="Explore the engine">
        <div className="lp-container">
          <h2>Follow the links yourself.</h2>
          <div className="ft-hero-actions">
            <a className="lp-button" href={back}><ArrowLeft size={16} /> Explore the graph</a>
            <a className="lp-text-link" href={`${onco}/docs/REASONING.md`} target="_blank" rel="noopener noreferrer">
              Read the engineering notes <ArrowUpRight size={16} />
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
