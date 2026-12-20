import { useState, type ReactNode } from "react";
import type { Branch, Vertex } from "./WorkbenchGraph";
import { WorkbenchJson } from "./WorkbenchJson";
import { readable } from "./workbench-labels";

import { type Fields, fields, text, list, decisionOptions } from "./workbench-fields";
function Excerpt({ body }: { body: string }) {
  const [full, show] = useState(false);
  if (!body) return null;
  const truncate = body.length > 360 && !full;
  return (
    <p>
      {truncate ? body.slice(0, 340).replace(/\s+\S*$/, "") + "…" : body}{" "}
      {body.length > 360 && <button onClick={() => show(!full)}>{full ? "Less" : "Read more"}</button>}
    </p>
  );
}
function TrialFacts({ d }: { d: Fields }) {
  const nct = text(d.nct);
  return (
    <>
      <div className="wi-links">
        {text(d.phase) && <span>Phase {text(d.phase)}</span>}
        {text(d.enrolled) && <span>{text(d.enrolled)} enrolled</span>}
        {/^NCT[0-9]+$/.test(nct) && (
          <a href={"https://clinicaltrials.gov/study/" + nct} target="_blank" rel="noreferrer">
            {nct} ↗
          </a>
        )}
      </div>
      <Excerpt body={text(d.setting) || text(d.tldr)} />
      {text(d.summary) && (
        <details>
          <summary>OnCo summary</summary>
          <Excerpt body={text(d.summary)} />
        </details>
      )}
    </>
  );
}

function PaperFacts({ d }: { d: Fields }) {
  const pmid = text(d.pmid);
  return (
    <>
      <div className="wi-meta">{[d.journal, d.year].map(text).filter(Boolean).join(" · ")}</div>
      {text(d.authors) && <div className="wi-authors">{text(d.authors)}</div>}
      <div className="wi-links">
        {pmid && (
          <a
            href={"https://pubmed.ncbi.nlm.nih.gov/" + encodeURIComponent(pmid) + "/"}
            target="_blank"
            rel="noreferrer"
          >
            PubMed abstract ↗
          </a>
        )}
        {text(d.doi) && (
          <a href={"https://doi.org/" + text(d.doi)} target="_blank" rel="noreferrer">
            Publisher ↗
          </a>
        )}
        {pmid && <small>PMID {pmid}</small>}
      </div>
      {d.abstract || d.summary || d.tldr ? (
        <>
          <h3>{text(d.abstract) ? "Abstract" : "OnCo summary"}</h3>
          <Excerpt body={text(d.abstract) || text(d.summary) || text(d.tldr)} />
        </>
      ) : null}
    </>
  );
}

function ResultFacts({ d }: { d: Fields }) {
  const ci = fields(d.confidenceInterval),
    source = fields(d.source),
    lm = fields(d.landmark);
  return (
    <>
      <div className="wi-estimate">
        <small>
          {text(d.endpoint)} {text(lm.value)} {text(lm.unit)}
        </small>
        {text(d.estimate) && (
          <strong>
            {readable(text(d.measure) || "estimate")} {text(d.estimate)}
          </strong>
        )}
        {d.kind === "interaction-test" && (
          <strong>
            Interaction test{" "}
            {fields(d.hypothesisTest).relation === "equal" && text(fields(d.hypothesisTest).pValue)
              ? "· P = " + text(fields(d.hypothesisTest).pValue)
              : ""}
          </strong>
        )}
        {text(ci.lower) && text(ci.upper) && (
          <span>
            {text(ci.levelPercent) && text(ci.levelPercent) + "% "}CI {text(ci.lower)}–{text(ci.upper)}
          </span>
        )}
        {list(d.groups).map((g) => (
          <div key={text(g.group) || JSON.stringify(g)}>
            {text(g.group)}{" "}
            <b>
              {text(g.percent)
                ? text(g.percent) + "%"
                : text(g.denominator)
                  ? text(g.numerator) + " / " + text(g.denominator)
                  : text(g.numerator)}
            </b>
          </div>
        ))}
      </div>
      {text(d.group) && (
        <p>
          {text(d.group)}
          {text(d.referenceGroup) && " vs. " + text(d.referenceGroup)}
        </p>
      )}
      <Excerpt body={text(d.population)} />
      {text(source.text) && (
        <details>
          <summary>Source quote · {text(source.section) || "paper"}</summary>
          <blockquote>{text(source.text)}</blockquote>
        </details>
      )}
    </>
  );
}

function Facts({ node, data }: { node: Vertex; data: Fields }) {
  const d = data;
  if (node.kind === "trial" || d.kind === "trial") return <TrialFacts d={d} />;
  if (node.kind === "Certainty")
    return (
      <p>
        {readable(text(d.basis))} route · {list(d.ledger).length} grading entries
      </p>
    );
  if (node.kind === "Compiled card")
    return (
      <div className="wi-estimate">
        <small>{readable(text(d.tool))}</small>
        <strong>{readable(text(d.tier))} certainty</strong>
        {readable(text(d.rule))}
      </div>
    );
  if (node.kind.toLowerCase() === "paper" || d.kind === "paper") return <PaperFacts d={d} />;
  if (node.kind === "Result") return <ResultFacts d={d} />;
  const body = [d.statement, d.description, d.quoteText, d.reason, d.summary, d.tldr, d.text, d.quote]
    .map(text)
    .find(Boolean);
  return body ? <Excerpt body={body} /> : node.subtitle ? <p>{node.subtitle}</p> : null;
}

type Follow = (node: Vertex) => void;
function chosenOption(options: ReturnType<typeof decisionOptions>, option: string, root: Vertex) {
  return (
    options.find((o) => o.id === option) ??
    options.find((o) => o.groups.some((g) => g.items.some((i) => "claim:" + i.id === root.key))) ??
    options[0]
  );
}
export function DecisionOverview({
  data,
  links,
  follow,
  root,
  option,
  selectOption,
}: {
  data: unknown;
  links: Branch[];
  follow: Follow;
  root: Vertex;
  option: string;
  selectOption: (id: string) => void;
}) {
  const options = decisionOptions(data);
  const active = chosenOption(options, option, root);
  if (!active) return null;
  const targets = new Map(links.map((b) => [b.node.key, b.node]));
  return (
    <div className="wi-decision">
      <label>
        Decision option · {options.length} available
        <select value={active.id} onChange={(e) => selectOption(e.target.value)}>
          {options.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <div className="wi-groups">
        {active.groups.map((g) => (
          <section key={g.label}>
            <h3>
              {g.label} <span>{g.items.length}</span>
            </h3>
            {g.items.map((i) => {
              const target = targets.get("claim:" + i.id);
              return target ? (
                <button
                  className={target.key === root.key ? "wi-origin" : ""}
                  key={i.id}
                  title={target.name}
                  onClick={() => follow(target)}
                >
                  {i.summary || target.name}
                </button>
              ) : null;
            })}
          </section>
        ))}
      </div>
    </div>
  );
}

function Refs({ title, links, follow }: { title: string; links: Branch[]; follow: Follow }) {
  const [all, setAll] = useState(false);
  return (
    <section className="wi-refs">
      <h3>
        {title} <span>{links.length}</span>
      </h3>
      {!links.length && <small>No links in this record</small>}
      {links.slice(0, all ? undefined : 3).map(({ node, label }) => (
        <button key={node.key + label} title={node.key} onClick={() => follow(node)}>
          <span>
            {node.name}
            {node.subtitle && <small>{node.subtitle}</small>}
          </span>
          <em>{label === "references" ? "→" : label.replace(/^[←→] /, "")}</em>
        </button>
      ))}
      {links.length > 3 && (
        <button className="wi-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : "Show " + (links.length - 3) + " more"}
        </button>
      )}
    </section>
  );
}

export function Inspector({
  node,
  data,
  links,
  follow,
  json,
  switchView,
  children,
  status,
  option,
  root,
}: {
  node: Vertex;
  data: unknown;
  links: Branch[];
  follow: Follow;
  json: boolean;
  switchView: (on: boolean) => void;
  children?: ReactNode;
  status: ReactNode;
  option: string;
  root: Vertex;
}) {
  const d = fields(data);
  const options = decisionOptions(data);
  const active = chosenOption(options, option, root);
  const [entire, showEntire] = useState(false);
  const roles = new Map(
    active?.groups.flatMap((g) => g.items.map((i) => ["claim:" + i.id, g.label] as const)),
  );
  const refs = links.filter((b) => !b.incoming && b.node.level < 4);
  const current =
    active && !entire
      ? refs.filter((b) => roles.has(b.node.key)).map((b) => ({ ...b, label: roles.get(b.node.key)! }))
      : refs;
  const back = links.filter((b) => b.incoming && b.node.level < 4);
  return (
    <div className="wi">
      <div className="wi-head">
        <small>
          L{node.level} · {node.key.startsWith("claim:") ? "Claim" : node.kind}
        </small>
        <div className="wb-switch" role="group" aria-label="Inspector view">
          {["Visual", "JSON"].map((name, i) => (
            <button key={name} aria-pressed={json === !!i} onClick={() => switchView(!!i)}>
              {name}
            </button>
          ))}
        </div>
      </div>
      <h2>{text(d.title) || text(d.name) || node.name}</h2>
      {json ? (
        <>
          <code className="wg-ref">{node.key}</code>
          <WorkbenchJson data={data} />
        </>
      ) : (
        <>
          <Facts node={node} data={d} />
          {options.length > 0 && (
            <div className="wi-estimate">
              <small>{entire ? "All options" : "Selected option"}</small>
              <strong>{entire ? options.length + " options" : active?.name}</strong>
              <button onClick={() => showEntire(!entire)}>
                {entire ? "Show selected option" : "All " + refs.length + " model references"}
              </button>
            </div>
          )}
          {status}
          {(!status || links.length > 0) && (
            <>
              <Refs key={option + entire} title="References" links={current} follow={follow} />
              <Refs title="Referenced by" links={back} follow={follow} />
            </>
          )}
          {children}
        </>
      )}
    </div>
  );
}
