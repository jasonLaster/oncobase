import type { Branch, Vertex } from "./WorkbenchGraph";
import { readable } from "./workbench-labels";

type ResultData = {
  endpoint?: string;
  cohort?: string;
  kind?: string;
  measure?: string;
  estimate?: number;
  adjustment?: string;
  groups?: { percent?: number; numerator?: number; denominator?: number }[];
  hypothesisTest?: { pValue?: number; relation?: string };
  landmark?: { value?: number; unit?: string };
};
function metric(d: ResultData) {
  if (typeof d.estimate === "number")
    return [d.measure === "hazard-ratio" ? "HR" : readable(d.measure ?? ""), d.estimate].join(" ");
  if (d.groups?.length) {
    const values = d.groups.map((g) =>
      g.percent != null
        ? g.percent + "%"
        : g.numerator != null && g.denominator != null
          ? g.numerator + "/" + g.denominator
          : "",
    );
    if (values.every(Boolean)) return values.join(" vs ");
  }
  if (d.hypothesisTest?.pValue != null && d.hypothesisTest.relation === "equal")
    return "P = " + d.hypothesisTest.pValue;
  return readable(d.kind ?? "Result");
}

type Props = {
  node: Vertex;
  selected: Vertex;
  cache: Map<string, Branch[] | "loading" | "error">;
  details: Map<string, unknown>;
  follow: (n: Vertex, parent: Vertex) => void;
  retry: (n: Vertex) => void;
};

export function StudyOverview({ node, selected, cache, details, follow, retry }: Props) {
  const trial = node.kind.toLowerCase() === "trial";
  const info = details.get(node.key) as
    | {
        name?: string;
        pmid?: string;
        year?: number;
        journal?: string;
        studyRole?: string;
        nct?: string;
        phase?: string;
      }
    | undefined;
  const value = cache.get(node.key);
  const links = Array.isArray(value) ? value : [];
  const papers = links.filter((b) => b.node.kind.toLowerCase() === "paper");
  const trials = links.filter((b) => b.node.kind.toLowerCase() === "trial");
  const sub = trial
    ? [info?.phase && "Phase " + info.phase, info?.nct]
    : [
        info?.studyRole && readable(info.studyRole),
        info?.journal,
        info?.year,
        info?.pmid && "PMID " + info.pmid,
      ];
  function results(paper: Vertex) {
    const rows = cache.get(paper.key);
    if (rows === "error") return <button onClick={() => retry(paper)}>Retry paper</button>;
    if (!Array.isArray(rows)) return <p>Loading paper results…</p>;
    const items = rows.filter((b) => b.node.kind === "Result");
    const groups = new Map<string, Vertex[]>();
    for (const { node: n } of items) {
      const d = n.data as ResultData | undefined;
      const cohort = d?.cohort ? readable(d.cohort) : "Other results";
      if (!groups.has(cohort)) groups.set(cohort, []);
      groups.get(cohort)!.push(n);
    }
    return (
      <div className="ws-results">
        <h3>
          Paper results <span>{items.length} loaded</span>
        </h3>
        {[...groups].map(([name, group]) => (
          <section key={name}>
            <h4>{name}</h4>
            {group.map((n) => {
              const d = (n.data ?? {}) as ResultData;
              const note = d.landmark
                ? [d.landmark.value, d.landmark.unit].join(" ")
                : d.kind === "interaction-test"
                  ? "Interaction"
                  : d.adjustment
                    ? readable(d.adjustment)
                    : "";
              return (
                <button
                  key={n.key}
                  className="ws-line"
                  title={n.key}
                  data-point={n.key}
                  aria-pressed={n.key === selected.key}
                  onClick={() => follow(n, paper)}
                >
                  <span>{d.endpoint || n.name}</span>
                  <small>{note}</small>
                  <b>{metric(d)}</b>
                </button>
              );
            })}
          </section>
        ))}
      </div>
    );
  }
  return (
    <div className="ws">
      {!trial && trials.length > 0 && (
        <div className="ws-trials">
          {trials.map(({ node: t, label }) => (
            <button key={t.key + label} onClick={() => follow(t, node)}>
              <small>{label.includes("citation") ? label : "Linked trial"}</small>
              {t.name} ↗
            </button>
          ))}
        </div>
      )}
      <button
        className="ws-paper"
        data-point={node.key}
        aria-pressed={node.key === selected.key}
        onClick={() => follow(node, selected)}
      >
        <small>{[trial ? "Trial" : "Paper", ...sub].filter(Boolean).join(" · ")}</small>
        {info?.name || node.name}
      </button>
      {trial ? (
        <>
          <h3>
            Linked papers <span>{papers.length}</span>
          </h3>
          {papers.map(({ node: p, label }) => (
            <section className="ws-report" key={p.key + label}>
              <div>
                <button title={p.key} data-point={p.key} onClick={() => follow(p, node)}>
                  <small>{[label, p.subtitle].filter(Boolean).join(" · ")}</small>
                  {p.name}
                </button>
                <span aria-hidden="true">→</span>
              </div>
            </section>
          ))}
          {value === "error" ? (
            <button onClick={() => retry(node)}>Retry trial</button>
          ) : Array.isArray(value) && !papers.length ? (
            <p>No linked papers returned.</p>
          ) : null}
        </>
      ) : (
        results(node)
      )}
    </div>
  );
}
