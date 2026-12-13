import { useState } from "react";
import {
  ArrowRight, ArrowUpRight, BookOpen, Braces, ChartNoAxesCombined, ChevronDown, CircleHelp,
  FileText, GitFork, ListTree, Network, ShieldCheck,
} from "lucide-react";
import { cases, endpoints, examples, gradeSource, type Endpoint, type Example, type ExampleId, type ExampleProps } from "./claims-example";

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

const views = { Graph: Network, Estimates: ChartNoAxesCombined, Certainty: ShieldCheck, JSON: Braces };
type View = keyof typeof views;
type Trial = Example["trials"][number];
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

function Estimates({ trials, active, select }: { trials: Trial[]; active: string; select: (id: string) => void }) {
  return (
    <div className="ce-estimates" role="group" aria-label="Trial estimates">
      <div className="ce-axis" aria-hidden="true">
        <span>Population or comparison</span>
        <span>{[0.25, 0.5, 1, 2].map(value => <b key={value} style={{ left: x(value) }}>{value}</b>)}</span>
        <span>HR (95% CI)</span>
      </div>
      {trials.map(t => {
        const { lower, upper } = t.result.confidenceInterval;
        return (
          <button key={t.id} type="button" aria-pressed={active === t.id} data-tone={t.evidence.direction}
            aria-controls="node-notes" onClick={() => select(t.id)}>
            <span><strong>{t.label}</strong>{t.title}<span className="ce-direction">{t.evidence.direction}</span></span>
            <span className="ce-track" aria-hidden="true">
              <i style={{ left: x(lower), right: `calc(100% - ${x(upper)})` }} />
              <b style={{ left: x(t.result.estimate) }} />
            </span>
            <span><strong>{t.result.estimate}</strong> ({t.interval})</span>
          </button>
        );
      })}
      <p>Each point is a hazard ratio. The line shows its 95% confidence interval. A ratio of 1 means equal hazards. Each estimate belongs to its own population and comparison.</p>
    </div>
  );
}

const reasons: Record<string, [string, string]> = {
  design: ["Randomization", "OnCo starts with the design of the supporting evidence."],
  imprecision: ["Imprecision", "The analysis is interim. The interval for the preoperative subgroup includes 1."],
  note: ["One trial", "These results overlap. Agreement across independent trials cannot be assessed."],
  "risk-of-bias": ["Risk of bias", "The CREATE-X abstract leaves subgroup planning unclear. The SYSUCC-001 follow-up was post hoc."],
  indirectness: ["Indirectness", "Neither study isolates stage II–III residual disease exactly as the claim defines it."],
  inconsistency: ["Inconsistency", "OnCo marks GEICAM/CIBOMA as disputing this claim. Its interval includes no difference."],
};

function explanation(data: Example, domain: string) {
  if (domain === "risk-of-bias" && data.brca) return "Both subgroups come from exploratory analyses within the same trial.";
  if (domain === "indirectness" && data.brca) return "None of the estimates isolates the exact residual disease population.";
  if (domain === "risk-of-bias" && data.carbo) return "The comparison that isolates carboplatin was post hoc.";
  if (domain === "inconsistency" && data.carbo) return "One line tests adding veliparib. It cannot establish the effect of adding carboplatin.";
  return reasons[domain][1];
}

function Certainty({ data }: { data: Example }) {
  const levels = ["High", "Moderate", "Low", "Very low"];
  const start = levels.findIndex(level => level.toLowerCase() === data.grade.start);
  return (
    <div className="ce-ledger">
      <h3>How OnCo graded this claim</h3>
      <ol>
        {data.grade.ledger.map((entry, index) => {
          const step = data.grade.ledger.slice(0, index + 1).reduce((sum, item) => sum + item.steps, start);
          if (entry.domain === "note") return null;
          const [title] = reasons[entry.domain];
          return (
            <li key={entry.domain}>
              <span className="ce-tier"><span aria-hidden="true">{levels.map((level, i) =>
                <i key={level} data-filled={i < levels.length - step} />)}</span>{levels[step]}</span>
              <strong>{title}</strong>
              <p>{explanation(data, entry.domain)}</p>
              <small>{[...new Set(data.trials.filter(t => entry.basis.includes(t.result.id)).map(t => t.label))].join(" · ")}</small>
            </li>
          );
        })}
      </ol>
      {data.grade.ledger.some(entry => entry.domain === "note") && <p className="ce-overlap">{reasons.note[1]}</p>}
    </div>
  );
}

type Selection = { data: Example; selected: DiagramNode };

function Records({ data, selected, all, select }: Selection & { all: DiagramNode[]; select: (id: string) => void }) {
  return (
    <div className="ce-records">
      <div className="ce-record-menu" role="group" aria-label="Record">
        {all.map(item => (
          <button key={item.id} type="button" aria-pressed={selected.id === item.id} onClick={() => select(item.id)}>
            {(data.brca || data.carbo) && "result" in item ? item.title : item.label}{item.id === "geicam-ciboma-neoadjuvant" && " · Subgroup"}
          </button>
        ))}
      </div>
      <div className="ce-code">
        <span>Selected fields · {selected.label}</span>
        <textarea aria-label="Selected JSON fields" key={selected.id + data.endpoint} readOnly spellCheck={false}
          value={JSON.stringify(selected.fields, null, 2)} />
      </div>
    </div>
  );
}

function NodeNotes({ data, selected, grading, example }: Selection & { grading: boolean; example: ExampleId }) {
  const href = grading ? gradeSource : selected.href;
  const isTrial = "result" in selected;
  const tier = data.grade.tier.replace("-", " ");
  return (
    <div id="node-notes" className="ce-notes" aria-live="polite" aria-atomic="true">
      {grading
        ? <p><strong>{tier[0].toUpperCase() + tier.slice(1)} certainty.</strong> This is OnCo’s rule-based assessment of the {data.endpoint.toLowerCase()} claim. Each step records a reason for review. It isn’t a clinical guideline or an estimate of individual benefit.</p>
        : <p><strong>{selected.label}.</strong> {selected.detail}</p>}
      <div className="ce-links">
        <a href={href} className="lp-text-link" rel="noopener noreferrer" target="_blank">
          {grading ? "Grading rules" : isTrial ? <><BookOpen size={16} /> Read paper</> : "View record"} <ArrowUpRight size={15} />
        </a>
        {isTrial && !grading && (
          <a className="lp-text-link" href={`/claims/how-it-works?example=${example}&result=${selected.result.id}#impact`}>
            Trace impact <ArrowRight size={15} />
          </a>
        )}
      </div>
    </div>
  );
}

export function ClaimExplorer({ example }: { example: ExampleId }) {
  const [endpoint, setEndpoint] = useState<Endpoint>("os");
  const [current, select] = useState("claim");
  const [view, setView] = useState<View>("Graph");
  const data = cases[example === "capecitabine" ? endpoint : example];
  const { trials, effect, outputs } = data;
  const all = [...trials, effect, ...outputs];
  const selected = (view === "Estimates" ? trials : all).find(item => item.id === current)
    ?? (view === "Estimates" ? trials[0] : effect);
  const isTrial = "result" in selected;
  const grading = view === "Certainty";

  function node(item: DiagramNode) {
    const trial = "result" in item;
    const Icon = item.id === "claim" ? FileText : item.id === "option" ? ListTree : CircleHelp;
    return (
      <button type="button" key={item.id} className="ce-node"
        data-node={trial ? "result" : item.id} data-tone={trial ? item.evidence.direction : item.id}
        aria-controls="node-notes" aria-pressed={selected.id === item.id} onClick={() => select(item.id)}>
        {trial ? (
          <>
            <span className="ce-trial"><strong>{item.label}</strong><span>{item.evidence.direction}</span></span>
            <span className="ce-subtitle">{item.title}</span>
            <span className="ce-ratio">HR {item.result.estimate} <span>95% CI {item.interval}</span></span>
          </>
        ) : (
          <>
            <span className="ce-label"><Icon size={17} aria-hidden="true" /> {item.label}</span>
            <strong>{item.title}</strong>
            <span className="ce-subtitle">{item.subtitle}</span>
          </>
        )}
      </button>
    );
  }

  return (
    <section id="graph" className="ce-explorer lp-browser" aria-labelledby="graph-title">
      <div className="ce-toolbar">
        <h2 id="graph-title"><GitFork size={19} aria-hidden="true" /> Evidence graph</h2>
        {example === "capecitabine" ? <div className="ce-picker">
          <select aria-label="Outcome" value={endpoint} onChange={e => {
            setEndpoint(e.target.value as Endpoint);
            if (current === "geicam-ciboma-neoadjuvant") select("geicam-ciboma-itt");
          }}>
            {Object.entries(endpoints).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          <ChevronDown size={15} aria-hidden="true" />
        </div> : <span className="ce-fixed-outcome">{data.endpoint}</span>}
        <div className="ce-switch" role="group" aria-label="Evidence view">
          {(Object.keys(views) as View[]).map(name => {
            const Icon = views[name];
            return (
              <button type="button" key={name} aria-pressed={view === name} onClick={() => {
                if (name === "Estimates" && !isTrial) select(trials[0].id);
                setView(name);
              }}>
                <Icon size={15} aria-hidden="true" /> {name}
              </button>
            );
          })}
        </div>
      </div>
      {view === "JSON" ? (
        <Records all={all} selected={selected} select={select} data={data} />
      ) : view === "Estimates" ? (
        <Estimates trials={trials} active={selected.id} select={select} />
      ) : grading ? <Certainty data={data} /> : (
        <div className="ce-canvas" role="group" aria-label="Select a node to inspect its evidence">
          <div className="ce-pair ce-sources">{trials.map(node)}</div>
          <Branch items={trials} active={selected.id} />
          {node(effect)}
          <Branch items={outputs} active={selected.id} outgoing />
          <div className="ce-pair">{outputs.map(node)}</div>
        </div>
      )}
      <NodeNotes data={data} selected={selected} grading={grading} example={example} />
    </section>
  );
}
