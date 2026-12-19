import { useState } from "react";
import {
  ArrowLeft, ArrowUpRight, Check, CircleAlert, CircleCheck, GitBranch, ShieldCheck, Terminal,
} from "lucide-react";
import { cases, checks, onco, schema, type Example, type TraceProps, type Trial } from "./claims-example";
import { ClaimExplorer, ExamplePicker } from "./ClaimExplorer";
import { JsonCode } from "./claims-json-code";
import { VillageTexture } from "./LandingBrands";

function ValidationExample({ data, selected }: { data: Example; selected: Trial }) {
  const { claim, dependency } = data;
  const { result, binding, evidence } = selected;
  const alternate = data === cases.dfs ? cases.os : cases.dfs;
  const [missing, setMissing] = useState(false);
  const [changed, setChanged] = useState(false);
  const [circular, setCircular] = useState(false);
  // A deliberately small, local illustration of three invariants. The server
  // never receives a record and the actual OnCo test suite stays in OnCo.
  const results = missing ? [] : [result.id];
  const endpoint = changed ? alternate.claim.outcome.endpoint : claim.outcome.endpoint;
  const premises = circular ? [dependency?.id ?? claim.id] : [];
  const findings = [
    results.includes(evidence.result) ? null : "The evidence line points to a missing result.",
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
          These local checks test the links. Clinical validity still needs review.
        </p>
      </div>
      <div className="ce-validation ft-block-shot">
        <fieldset>
          <legend>{selected.label} · {selected.title}</legend>
          <label>
            <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} />
            Delete the cited result
          </label>
          <label>
            <input type="checkbox" checked={changed} onChange={(e) => setChanged(e.target.checked)} />
            Change the claim to {alternate.endpoint.toLowerCase()}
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

function ImpactCommand({ result }: { result: Trial["result"] }) {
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
    <div className="ce-terminal">
      <div className="ce-toolbar">
        <span><Terminal size={16} /> Run in the OnCo checkout</span>
        <button type="button" onClick={copyCommand} aria-live="polite">
          {status === "Copied" && <Check size={16} />} {status}
        </button>
      </div>
      <code>{command}</code>
    </div>
  );
}

function Impact({ example, chooseResult, selected }: Pick<TraceProps, "example" | "chooseResult"> & { selected: Trial }) {
  const results = example === "capecitabine" ? [...cases.os.trials, ...cases.dfs.trials] : cases[example].trials;
  const { impact, result } = selected;
  return (
    <section className="lp-container ce-section" id="impact" aria-labelledby="impact-title">
      <div className="lp-section-heading">
        <span className="ft-kicker"><GitBranch size={17} /> Impact analysis</span>
        <h2 id="impact-title">What needs another look?</h2>
        <p>
          OnCo follows a result through the claims that depend on it to the decision cards and model inputs that need review.
        </p>
      </div>
      <div className="ce-impact ft-block-shot">
        <label>
          Trace a result
          <select value={result.id} onChange={e => chooseResult(e.target.value)}>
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
      <p className="ft-caption">Saved OnCo impact reports count published decision cards separately from model inputs.</p>
      <ImpactCommand key={result.id} result={result} />
      <a className="lp-text-link" href={`${onco}/scripts/reasoning/report.ts#L46-L47`} target="_blank" rel="noopener noreferrer">
        View the report script <ArrowUpRight size={16} />
      </a>
    </section>
  );
}

const EMPHASIZED_CLAIM_KEYS = new Set(["result", "direction", "inference"]);

export function ClaimsGuide(props: TraceProps) {
  const { example, onChange, data, query } = props;
  const selected = props.trial ?? (props.steps ? data.firstResult : data.trials[0]);
  const { id, outcome } = data.claim;
  const excerpt = JSON.stringify({ id, outcome, evidence: [selected.evidence] }, null, 2);
  const back = "/claims" + query;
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
            Follow a result through a claim, validation and impact analysis.
          </p>
          <ClaimExplorer key={example} {...props} trial={selected}>
            <div className="ce-code" data-tone={selected.evidence.direction}>
              <span>Claim · evidence line {data.trials.indexOf(selected) + 1} of {data.trials.length}</span>
              <pre><code><JsonCode code={excerpt} emphasizeKeys={EMPHASIZED_CLAIM_KEYS} /></code></pre>
            </div>
          </ClaimExplorer>
          <p className="ft-caption">
            The ID links to the result. Direction gives OnCo’s interpretation. Inference describes the comparison.{" "}
            <a href={schema} target="_blank" rel="noopener noreferrer">Read the schema <ArrowUpRight size={14} /></a>
          </p>
        </div>
      </section>
      <ValidationExample key={selected.result.id} data={data} selected={selected} />
      <Impact example={example} chooseResult={props.chooseResult} selected={selected} />
      <section className="ft-cta" aria-label="Explore the engine">
        <div className="lp-container">
          <h2>Follow the links yourself.</h2>
          <div className="ft-hero-actions">
            <a className="lp-button" href={back + "#graph"}><ArrowLeft size={16} /> Explore the graph</a>
            <a className="lp-text-link" href={`${onco}/docs/REASONING.md`} target="_blank" rel="noopener noreferrer">
              Read the engineering notes <ArrowUpRight size={16} />
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
