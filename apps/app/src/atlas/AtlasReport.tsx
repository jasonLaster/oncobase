const Picker = lazy(() => import("./CompiledCards"));
import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import { destination } from "./links";
import type { Selection } from "./atlasData";
import styles from "./eval.css?inline";
import { Link } from "react-router";
import { MessagesSquare, FileText, FlaskConical, GitFork } from "lucide-react";
import { type Arm, type useEvaluation, type Step } from "./evaluations";
type Eval = ReturnType<typeof useEvaluation>;
function Grade({ arm }: { arm: Arm }) {
  const g = arm.grade;
  if (!g) return <p>Ungraded</p>;
  const missing = [
    ...g.missingCaveats,
    ...g.missingFigures,
    ...g.missingReferences,
  ];
  return (
    <div className="marks">
      <span>Answer {g.answerPass ? "✓" : "×"}</span>
      <span>Citations {g.citationPass ? "✓" : "×"}</span>
      {!!missing.length && <span>Missing · {missing.join(", ")}</span>}
      {!!g.traps.length && <span>Traps · {g.traps.join(", ")}</span>}
    </div>
  );
}
function Records({
  evaluation,
  params,
}: {
  evaluation: Eval;
  params: URLSearchParams;
}) {
  const ids = evaluation.arm?.telemetry.readIds ?? [];
  return (
    <div className="read-records">
      {!ids.length && <p>No paper or trial IDs were recorded for this arm.</p>}
      {ids.map((id) => {
        const label = evaluation.labels?.get(id);
        const calls = evaluation.arm?.telemetry.toolSteps
          .filter((step) => step.readIds.includes(id))
          .map((step) => "#" + step.index)
          .join(", ");
        return label ? (
          <Link key={id} to={destination(label.key, params)}>
            <small>
              {id} · {calls}
            </small>
            {label.title} ↗
          </Link>
        ) : (
          <a
            key={id}
            href={
              id.startsWith("NCT")
                ? "https://clinicaltrials.gov/study/" + encodeURIComponent(id)
                : "https://pubmed.ncbi.nlm.nih.gov/" +
                  encodeURIComponent(id) +
                  "/"
            }
            target="_blank"
            rel="noreferrer"
          >
            <small>
              {id} · {calls}
            </small>
            Outside Atlas ·{" "}
            {id.startsWith("NCT") ? "ClinicalTrials.gov" : "PubMed"} ↗
          </a>
        );
      })}
    </div>
  );
}
function evidenceIds(item: Selection) {
  const ids = new Set(
    [item.label, ...item.left]
      .filter((l) => l.type === "result")
      .map((l) => l.key.slice(7).split("/")[0]),
  );
  if (item.body.pmid) ids.add(String(item.body.pmid));
  if (item.body.nct) ids.add(item.body.nct);
  return ids;
}
const descriptions: Record<string, string> = {
  search_claims: "Search the claim graph by text and filters.",
  get_claim:
    "Read a claim, its evidence and any challenges. Select the claim to inspect it.",
  get_cohort:
    "Look up a study group and the eligibility criteria that define who was included.",
  get_supersession:
    "Trace earlier and later estimates linked to a paper or result.",
  get_paper_results: "Read the structured outcomes extracted from a paper.",
  evaluate_decision:
    "Inspect the model or evaluate a supplied case. Only calls with case inputs evaluate the patient.",
  get_entity: "Open a record in the evidence corpus.",
  search_entities: "Find matching records in the evidence corpus.",
};
function Trace({
  item,
  evaluation,
  steps,
  params,
}: {
  evaluation: Eval;
  item: Selection;
  steps: Step[];
  params: URLSearchParams;
}) {
  const { scenario: c, labels } = evaluation;
  if (!c || !labels) return null;
  const ids = evidenceIds(item);
  const targetKey = (step: Step) => {
    if (step.target?.claimId) return "claim:" + step.target.claimId;
    if (step.target?.modelId && c.decision.endsWith("/" + step.target.modelId))
      return c.decision;
  };
  const direct = new Set(
    steps.filter((step) => targetKey(step) === item.label.key),
  );
  const matched = new Set(
    steps.filter((step) => step.readIds.some((id) => ids.has(id))),
  );
  const follow = (key: string, text: string, type: string, title = text) => {
    const Icon =
      type === "decision"
        ? GitFork
        : type === "paper"
          ? FileText
          : type === "trial"
            ? FlaskConical
            : MessagesSquare;
    return (
      <Link
        className="ev-link"
        title={type + " · " + title}
        key={key}
        to={destination(key, params)}
        aria-current={params.get("node") === key ? "page" : undefined}
        onClick={(event) => {
          if (
            key !== item.label.key ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          event.preventDefault();
          const canvas = event.currentTarget.closest(".canvas")!;
          centerRecord(canvas);
          canvas.closest("main")?.scrollTo({ top: 0 });
        }}
      >
        <Icon aria-label={type} size={14} />
        <span>{text}</span>
      </Link>
    );
  };
  const ref = (id: string) => {
    const link = labels.get(id);
    const text = /^\d+$/.test(id) ? "PMID " + id : id;
    return link ? (
      follow(link.key, text, link.type, link.title)
    ) : (
      <span key={id}>{text}</span>
    );
  };
  return (
    <div className="ev-trace">
      {!steps.length && <small>No recorded calls.</small>}
      {steps.map((step) => {
        const key = targetKey(step);
        const target = key && labels.get(key);
        const {
          modelId,
          claimId,
          query,
          find,
          fieldQuery,
          id,
          cohortId,
          resultIdOrPmid,
          pmid,
          ...rest
        } = step.target || {};
        const input = String(resultIdOrPmid ?? pmid ?? cohortId ?? id ?? "");
        const decision = step.tool === "evaluate_decision";
        const read = step.tool === "get_claim";
        const returned = read ? [] : step.readIds.filter((x) => x !== input);
        const help =
          fieldQuery != null
            ? "Look up matching input names and allowed values. No patient is evaluated."
            : find != null
              ? "Find a literal passage in the response, ignoring case. This does not select a treatment."
              : descriptions[step.tool];
        return (
          <div
            key={step.index}
            className="ev-step"
            data-match={direct.size ? direct.has(step) : matched.has(step)}
            data-target={direct.has(step)}
          >
            <span>#{step.index}</span>
            {help ? (
              <button
                type="button"
                className="ev-tool"
                aria-label={step.tool}
                aria-describedby={"tool-" + step.index}
              >
                {step.tool}
                <span role="tooltip" id={"tool-" + step.index}>
                  {help}
                </span>
              </button>
            ) : (
              <code>{step.tool}</code>
            )}
            <div className="ev-target">
              {target
                ? follow(
                    target.key,
                    decision ? c.label : target.title,
                    target.type,
                    target.detail || target.title,
                  )
                : claimId || modelId || (input && ref(input))}
              {typeof query === "string" && <q>{query}</q>}
              {fieldQuery != null && (
                <span className="ev-filter">
                  Input lookup <q>{String(fieldQuery)}</q>
                </span>
              )}
              {find != null && (
                <span className="ev-filter">
                  Find in response <q>{String(find)}</q>
                </span>
              )}
              {decision && Object.keys(rest).length > 0 && (
                <details className="ev-inputs">
                  <summary>Case inputs</summary>
                  {Object.entries(rest).flatMap(([name, value]) =>
                    Object.entries(
                      value &&
                        typeof value === "object" &&
                        !Array.isArray(value)
                        ? value
                        : { [name]: value },
                    ).map(([k, v]) => (
                      <div key={name + k}>
                        <span>
                          {k.replace(/[A-Z]/g, (m) => " " + m.toLowerCase())}
                        </span>{" "}
                        {Array.isArray(v) ? v.join(", ") : String(v)}
                      </div>
                    )),
                  )}
                </details>
              )}
              {!decision &&
                Object.entries(rest).map(([name, value]) => (
                  <span key={name} className="ev-filter">
                    {name} <strong>{String(value)}</strong>
                  </span>
                ))}
              {!target && !step.target && (
                <span className="ev-muted">Inputs unavailable</span>
              )}
              {!!returned.length && (
                <span className="ev-return">
                  <span>Returned</span>
                  {returned.map(ref)}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
// The graph can be taller than the space above the run panel. Center the
// selected record within that space, without scrolling the inspector or trace.
function centerRecord(canvas: Element) {
  const viewport = canvas.querySelector<HTMLElement>(".map-scroll")!;
  const card = viewport.querySelector<HTMLElement>(".center")!;
  const box = viewport.getBoundingClientRect(),
    node = card.getBoundingClientRect();
  viewport.scrollTop += node.top + node.height / 2 - box.top - box.height / 2;
}
function useGraphCenter() {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const canvas = panel.current?.closest(".canvas");
    if (!canvas) return;
    const row =
      canvas.querySelector<HTMLElement>('.ev-step[data-target="true"]') ??
      canvas.querySelector<HTMLElement>('.ev-step[data-match="true"]');
    if (row) {
      const list = row.closest(".ev-scroll")!;
      list.scrollTop +=
        row.getBoundingClientRect().top - list.getBoundingClientRect().top - 36;
    }
    const viewport = canvas.querySelector(".map-scroll")!;
    const plot = canvas.querySelector(".plot")!;
    const align = () => centerRecord(canvas);
    align();
    const observer = new ResizeObserver(align);
    observer.observe(viewport);
    observer.observe(plot);
    return () => observer.disconnect();
  }, []);
  return panel;
}
export default function Evaluation({
  item,
  evaluation,
  params,
  update,
}: {
  evaluation: Eval;
  params: URLSearchParams;
  item: Selection;
  update: (k: string, v: string) => void;
}) {
  const panel = useGraphCenter();
  const { scenario: c, arm, archive, failed, retry } = evaluation;
  if (!c) return null;
  const tab = params.get("review")?.replace(/^Compare$/, "Trace") || "Trace";
  return (
    <section className="eval-body" ref={panel}>
      <style>{styles}</style>
      <div className="ev-heading">
        <strong>{c.title}</strong>
        <a
          href={"https://onco.jlast.io/evals/runs/" + c.key + "?case=" + c.id}
          target="_blank"
          rel="noreferrer"
        >
          {c.name} ↗
        </a>
      </div>
      {failed ? (
        <button onClick={retry}>Run unavailable · Retry</button>
      ) : !archive ? (
        <p>Reading archived tool calls…</p>
      ) : !arm ? (
        <p>Graph + skill was not recorded for this case.</p>
      ) : (
        <>
          <div className="ev-tabs">
            {["Trace", "Compiled cards", "Records", "Question", "Answer"].map(
              (t) => (
                <button
                  key={t}
                  aria-pressed={t === tab}
                  onClick={() => update("review", t)}
                >
                  {t}
                </button>
              ),
            )}
          </div>
          <div className="ev-scroll" key={tab + arm.arm}>
            <ReportTab
              item={item}
              evaluation={evaluation}
              params={params}
              tab={tab}
            />
          </div>
        </>
      )}
    </section>
  );
}

function ReportTab({
  evaluation,
  params,
  item,
  tab,
}: {
  evaluation: Eval;
  params: URLSearchParams;
  item: Selection;
  tab: string;
}) {
  const { arm, archive } = evaluation;
  if (!arm || !archive) return null;
  switch (tab) {
    case "Compiled cards":
      return (
        <Suspense fallback={null}>
          <Picker item={item} fallback={evaluation.scenario!.decision} />
        </Suspense>
      );
    case "Records":
      return <Records evaluation={evaluation} params={params} />;
    case "Question":
      return <p>{archive.caseDetail.question}</p>;
    case "Answer":
      return (
        <>
          <Grade arm={arm} />
          <p>{arm.result}</p>
        </>
      );
    default:
      return (
        <Trace
          item={item}
          evaluation={evaluation}
          params={params}
          steps={arm.telemetry.toolSteps}
        />
      );
  }
}

import { searchIndex, type Label } from "./atlasData";
let lookup: Promise<Map<string, Label>> | undefined;
export function references() {
  return (lookup ??= searchIndex()
    .then((items) => {
      const labels = new Map<string, Label>();
      for (const item of items) {
        if (item.type === "claim" || item.type === "decision")
          labels.set(item.key, item);
        if (item.type !== "paper" && item.type !== "trial") continue;
        for (const field of item.detail?.split(" · ") || [])
          if (/^(?:NCT)?\d{5,}$/.test(field)) labels.set(field, item);
      }
      return labels;
    })
    .catch((e) => {
      lookup = undefined;
      throw e;
    }));
}
