import { useState, type ReactNode } from "react";
import {
  ArrowRight, ArrowUpRight, BookOpen, ChartNoAxesCombined, ChevronDown, CircleHelp,
  FileText, GitFork, ListTree, ShieldCheck,
} from "lucide-react";
import { TrialInfo } from "./TrialInfo";
import { cases, endpoints, examples, gradeSource, type Endpoint, type Example, type ExampleId, type ExampleProps, type TraceProps, type Trial } from "./claims-example";

export function ExamplePicker({ example, onChange }: ExampleProps) {
  return (
    <span className="ce-example">
      <span aria-hidden="true">{examples[example].label}</span>
      <ChevronDown size={15} aria-hidden="true" />
      <select aria-label="Choose a Claims example" value={example} onChange={e => onChange(e.target.value as ExampleId)}>
        {Object.entries(examples).map(([id, item]) => <option key={id} value={id}>{item.label}</option>)}
      </select>
    </span>
  );
}

type DiagramNode = Trial | Example["effect"] | Example["outputs"][number];

function Branch({ items, active, outgoing = false }: {
  items: DiagramNode[]; active: string; outgoing?: boolean;
}) {
  // Curves meet the centers of evenly spaced rows, including the extra
  // subgroup in the disease-free survival graph. Phones stack sources above.
  const focused = items.some(item => item.id === active);
  return (
    <div className={outgoing ? "ce-branch ce-out" : "ce-branch"} aria-hidden="true">
      {[false, true].map(vertical => (
        <svg key={String(vertical)} viewBox="0 0 100 100" preserveAspectRatio="none">
          {items.map((item, i) => {
            const pos = (i + 0.5) * 100 / items.length;
            return <path key={item.id} data-tone={"evidence" in item ? item.evidence.direction : item.id}
              data-dim={focused && item.id !== active}
              d={vertical ? `M${pos} 0 C${pos} 55 50 45 50 100` : `M0 ${pos} C55 ${pos} 45 50 100 50`} />;
          })}
        </svg>
      ))}
    </div>
  );
}

// Log scale from 0.25 to 2. The point and interval share the same transform.
function x(value: number) {
  return `${(Math.log2(value) + 2) * 100 / 3}%`;
}

export function Estimates({ data, trial, chooseResult, steps }: TraceProps) {
  const interval = trial?.result.confidenceInterval;
  return (
    <section id="estimates" className="ce-explorer lp-browser" aria-labelledby="estimates-title">
      <div className="ce-toolbar">
        <h2 id="estimates-title"><ChartNoAxesCombined size={19} /> Trial estimates</h2>
        <span className="ce-fixed-outcome">{data.endpoint}</span>
      </div>
      <div className="ce-estimates">
        <div className="ce-axis" aria-hidden="true">
          <span>Population or comparison</span>
          <span>{[0.25, 0.5, 1, 2].map(value => <b key={value} style={{ left: x(value) }}>{value}</b>)}</span>
          <span>HR (95% CI)</span>
        </div>
        {data.trials.map(t => {
          const { lower, upper } = t.result.confidenceInterval;
          return (
            <div key={t.id} className="ce-row" data-tone={t.evidence.direction}>
              <span>
                <strong>
                  <button type="button" className="ce-hit" aria-pressed={trial === t} aria-controls="estimate-notes"
                    aria-label={`${t.label} · ${t.title} · HR ${t.result.estimate}`} onClick={() => chooseResult(t.result.id)}>{t.label}</button>
                  <TrialInfo name={t.label} />
                </strong>
                {t.title}<span className="ce-direction">{t.evidence.direction}</span>
              </span>
              <span className="ce-track" aria-hidden="true">
                <i style={{ left: x(lower), right: `calc(100% - ${x(upper)})` }} />
                <b style={{ left: x(t.result.estimate) }} />
              </span>
              <span><strong>{t.result.estimate}</strong> ({t.interval})</span>
            </div>
          );
        })}
      </div>
      <div id="estimate-notes" className="ce-notes">
        {trial && interval ? (
          <>
            <p><strong>{trial.label} · {trial.title}.</strong> {trial.result.group} versus {trial.result.referenceGroup}.{" "}
              {interval.lower <= 1 && interval.upper >= 1
                ? "The interval includes 1, consistent with no difference."
                : "The interval falls below 1, favoring treatment."}</p>
            <div className="ce-links">
              <a href={trial.href} className="lp-text-link" target="_blank" rel="noopener noreferrer">Study source <ArrowUpRight size={15} /></a>
              {steps && <a className="lp-text-link" href="#result">See step 2 ↑</a>}
            </div>
          </>
        ) : <p>Each dot shows a hazard ratio (HR) with its 95% confidence interval (CI). At 1, hazards are equal. Select a row for details.</p>}
      </div>
    </section>
  );
}

const reasons: Record<string, [string, string]> = {
  design: ["Randomization", "Randomized trials start at high certainty."],
  imprecision: ["Imprecision", "The interval for the preoperative subgroup includes 1."],
  note: ["One trial", "Overlapping results cannot show agreement across trials."],
  "risk-of-bias": ["Risk of bias", "Subgroup planning is unclear in the CREATE-X abstract. The SYSUCC-001 follow-up was post hoc."],
  indirectness: ["Indirectness", "Neither study isolates stage II–III residual disease exactly as the claim defines it."],
  inconsistency: ["Inconsistency", "OnCo marks GEICAM/CIBOMA as disputing this claim. Its interval includes no difference."],
};

function explanation(data: Example, domain: string) {
  if (domain === "risk-of-bias" && data.brca) return "Both subgroups come from exploratory analyses within the same trial.";
  if (domain === "indirectness" && data.brca) return "None of the estimates isolates the exact residual disease population.";
  if (domain === "risk-of-bias" && data.carbo) return "The comparison that isolates carboplatin was post hoc.";
  if (domain === "inconsistency" && data.carbo) return "One comparison tests adding veliparib alone.";
  return reasons[domain][1];
}

const levels = ["High", "Moderate", "Low", "Very low"];

function Tier({ step, claim }: { step: number; claim?: boolean }) {
  return <span className="ce-tier"><span aria-hidden="true">{levels.map((level, i) =>
    <i key={level} data-filled={i < levels.length - step} />)}</span>{levels[step]}{claim && " certainty"}</span>;
}

export function Certainty({ data }: { data: Example }) {
  const tier = data.grade.tier.replace("-", " ");
  const start = levels.findIndex(level => level.toLowerCase() === data.grade.start);
  return (
    <section id="certainty" className="ce-explorer lp-browser" aria-labelledby="certainty-title">
      <div className="ce-toolbar">
        <h2 id="certainty-title"><ShieldCheck size={19} /> Certainty</h2>
        <a href={gradeSource} className="lp-text-link" target="_blank" rel="noopener noreferrer">Grading rules <ArrowUpRight size={15} /></a>
      </div>
      <div className="ce-ledger">
        <ol>
          {data.grade.ledger.map((entry, index) => {
            const step = data.grade.ledger.slice(0, index + 1).reduce((sum, item) => sum + item.steps, start);
            if (entry.domain === "note") return null;
            const [title] = reasons[entry.domain];
            return (
              <li key={entry.domain}>
                <Tier step={step} />
                <strong>{title}</strong>
                <p>{explanation(data, entry.domain)}</p>
                <small>{[...new Set(data.trials.filter(t => entry.basis.includes(t.result.id)).map(t => t.label))]
                  .map(name => <span key={name}>{name}<TrialInfo name={name} /></span>)}</small>
              </li>
            );
          })}
        </ol>
        {data.grade.ledger.some(entry => entry.domain === "note") && <p className="ce-overlap">{reasons.note[1]}</p>}
      </div>
      <div className="ce-notes">
        <p><strong>{tier[0].toUpperCase() + tier.slice(1)} certainty.</strong> This grade concerns {data.endpoint.toLowerCase()} for the group. Individual benefit remains uncertain.</p>
      </div>
    </section>
  );
}

function NodeNotes({ selected, guide, query }: { selected: DiagramNode; guide: boolean; query: string }) {
  const isTrial = "result" in selected;
  const walkthrough = isTrial && !guide ? "/claims/how-it-works" + query : "";
  return (
    <div id="node-notes" className="ce-notes" aria-live="polite" aria-atomic="true">
      <p><strong>{selected.label}.</strong> {selected.detail}</p>
      <div className="ce-links">
        <a href={selected.href} className="lp-text-link" rel="noopener noreferrer" target="_blank">
          {isTrial ? <><BookOpen size={16} /> Read paper</> : "View record"} <ArrowUpRight size={15} />
        </a>
        {walkthrough && <a className="lp-text-link" href={walkthrough + "#graph"}>Evidence line <ArrowRight size={15} /></a>}
        {isTrial && (
          <a className="lp-text-link" href={walkthrough + "#impact"}>
            Trace impact <ArrowRight size={15} />
          </a>
        )}
      </div>
    </div>
  );
}

export function Outcome({ example, data, trial, chooseResult }: TraceProps) {
  function changeOutcome(endpoint: Endpoint) {
    const next = cases[endpoint];
    // The preoperative subgroup only has a disease-free survival estimate.
    const cohort = trial?.id === "geicam-ciboma-neoadjuvant" ? "geicam-ciboma-itt" : trial?.id;
    chooseResult(next.trials.find(t => t.id === cohort)?.result.id, next);
  }

  return example === "capecitabine" ? <div className="ce-picker">
    <select aria-label="Outcome" value={data === cases.dfs ? "dfs" : "os"}
      onChange={e => changeOutcome(e.target.value as Endpoint)}>
      {Object.entries(endpoints).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </select>
    <ChevronDown size={15} aria-hidden="true" />
  </div> : <span className="ce-fixed-outcome">{data.endpoint}</span>;
}

export function ClaimExplorer(props: TraceProps & { children?: ReactNode }) {
  const { example, data, trial, chooseResult, children, steps, query } = props;
  const [current, setCurrent] = useState("claim");
  const { trials, effect, outputs } = data;
  const guide = Boolean(children);
  const selected = trial ?? (guide ? trials[0] : outputs.find(item => item.id === current) ?? effect);

  function select(item: DiagramNode) {
    if (!("result" in item)) setCurrent(item.id);
    chooseResult("result" in item ? item.result.id : undefined);
  }

  function node(item: DiagramNode) {
    const action = {
      "aria-controls": "node-notes", "aria-pressed": selected.id === item.id, onClick: () => select(item),
    };
    if ("result" in item) return (
      <div key={item.id} className="ce-node" data-tone={item.evidence.direction}>
        <span className="ce-trial">
          <strong>
            <button type="button" data-node="result" className="ce-hit" {...action}
              aria-label={`${item.label} · ${item.title} · HR ${item.result.estimate}`}>{item.label}</button>
            <TrialInfo name={item.label} />
          </strong>
          <span>{item.evidence.direction}</span>
        </span>
        <span className="ce-subtitle">{item.title}</span>
        <span className="ce-ratio">HR {item.result.estimate} <span>95% CI {item.interval}</span></span>
      </div>
    );
    const Icon = item.id === "claim" ? FileText : item.id === "option" ? ListTree : CircleHelp;
    return (
      <button type="button" key={item.id} className="ce-node" data-node={item.id} {...action}>
        <span className="ce-label"><Icon size={17} aria-hidden="true" /> {item.label}</span>
        <strong>{item.title}</strong>
        <span className="ce-subtitle">{item.subtitle}</span>
        {item === effect && <Tier claim step={levels.findIndex(level => level.toLowerCase() === data.grade.tier.replace("-", " "))} />}
      </button>
    );
  }

  return (
    <section id="graph" className="ce-explorer lp-browser" aria-labelledby="graph-title">
      {!guide && !steps && <div className="ce-scenario" aria-live="polite">
        <div><span className="ce-label"><FileText size={16} /> Example patient</span>{examples[example].background}</div>
        <div><span className="ce-label"><CircleHelp size={16} /> Clinical question</span><strong>{data.question}</strong></div>
      </div>}
      <div className="ce-toolbar">
        <h2 id="graph-title"><GitFork size={19} aria-hidden="true" /> {guide ? "Evidence line" : "Evidence graph"}</h2>
        {(!steps || guide) && <Outcome {...props} />}
      </div>
      <div className={guide ? "ce-canvas ce-model" : "ce-canvas"} role="group" aria-label="Select a node to inspect its evidence">
        <div className="ce-pair ce-sources">{trials.map(node)}</div>
        <Branch items={trials} active={selected.id} />
        {children ?? (
          <>
            {node(effect)}
            <Branch items={outputs} active={selected.id} outgoing />
            <div className="ce-pair">{outputs.map(node)}</div>
          </>
        )}
      </div>
      <NodeNotes selected={selected} guide={guide} query={query} />
    </section>
  );
}
