import { useEffect, useState, useId, type ReactNode } from "react";
import { createPortal } from "react-dom";

const definitions: Record<string, string> = {
  options: "Alternatives represented in this decision model.",
  argumentsFor: "Claims the model uses in favor of the option.",
  argumentsAgainst: "Claims the model uses against the option.",
  uncertainties: "Open questions linked to this option.",
  appliesTo: "Conditions the model associates with the option.",
  situation: "Clinical setting represented by this decision model.",
  summary: "Summary recorded by OnCo. It may differ from the published abstract.",
  authors: "Authors listed on the paper record.",
  journal: "Publication that carried this paper.",
  doi: "Persistent identifier for the publication.",
  findings: "Findings recorded in the OnCo corpus.",
  caveats: "Limitations recorded for this paper.",
  statement: "Text of the recorded claim or argument.",
  population: "Study participants covered by this result.",
  measure: "Statistic used for this result.",
  pmid: "PubMed identifier for the paper.",
  rev: "Revision of the canonical record in Convex.",
  id: "Identifier within this record’s collection.",
  resultId: "Evidence result referenced by this claim.",
  estimate: "Reported value of the measure for this population and endpoint.",
  confidenceInterval: "Reported uncertainty bounds around the estimate.",
  levelPercent: "Confidence level in percent.",
  direction: "How this evidence relates to the claim. This label does not test statistical significance.",
  inference: "Study design or analysis used for this evidence line.",
  cohort: "Population associated with the result. Several results can come from the same cohort.",
  group: "Group being evaluated against the reference group.",
  referenceGroup: "Comparator for this result.",
  timeOrigin: "Event from which follow-up starts.",
  endpoint: "Outcome measured in the study.",
  applicability: "Recorded differences between the study and the claim’s setting.",
  assumptions: "Conditions needed to transfer a finding to another setting.",
  premises: "Other claims this argument depends on.",
  defeaters: "Challenges to the evidence or an assumption behind the claim.",
  tier: "OnCo certainty category for this claim or card.",
  steps: "Number of certainty levels deducted by this ledger entry.",
  basis: "Records or reasoning supporting this judgment.",
  source: "Provenance of the extracted result, including the original wording when available.",
  claims: "Claim references used by this model or card.",
  companion: "Answer conditions used to display a companion card.",
  binding: "Compiler mapping between a model and the card it produces.",
};

export function WorkbenchJson({ data }: { data: unknown }) {
  const tooltipId = useId();
  const [tip, setTip] = useState<{
    key: string;
    path: string;
    type: string;
    x: number;
    y: number;
    above: boolean;
  }>();
  useEffect(() => {
    if (!tip) return;
    const hide = () => setTip(undefined);
    window.addEventListener("scroll", hide, true);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("scroll", hide, true);
      window.removeEventListener("resize", hide);
    };
  }, [tip]);
  function show(el: HTMLElement, key: string, path: string, value: unknown) {
    const r = el.getBoundingClientRect();
    setTip({
      key,
      path,
      type: Array.isArray(value)
        ? "array · " + value.length + " items"
        : value === null
          ? "null"
          : typeof value,
      x: Math.max(8, Math.min(r.left, window.innerWidth - 300)),
      above: r.top >= 170,
      y: r.top >= 170 ? r.top - 8 : r.bottom + 8,
    });
  }
  function render(value: unknown, path: string, depth: number): ReactNode {
    if (!value || typeof value !== "object")
      return <span className={"wj-" + typeof value}>{JSON.stringify(value)}</span>;
    const array = Array.isArray(value),
      entries = Object.entries(value),
      indent = "  ".repeat(depth);
    return (
      <>
        {array ? "[" : "{"}
        {entries.map(([k, v], i) => {
          const p = array ? path + "[" + k + "]" : path + "." + k;
          return (
            <span key={k}>
              {"\n" + indent + "  "}
              {!array && (
                <>
                  <button
                    className="wj-key"
                    aria-describedby={tip?.path === p ? tooltipId : undefined}
                    type="button"
                    onMouseEnter={(e) => show(e.currentTarget, k, p, v)}
                    onMouseLeave={() => setTip(undefined)}
                    onFocus={(e) => show(e.currentTarget, k, p, v)}
                    onBlur={() => setTip(undefined)}
                    onClick={(e) => show(e.currentTarget, k, p, v)}
                  >
                    {JSON.stringify(k)}
                  </button>
                  {": "}
                </>
              )}
              {render(v, p, depth + 1)}
              {i < entries.length - 1 ? "," : ""}
            </span>
          );
        })}
        {entries.length ? "\n" + indent : ""}
        {array ? "]" : "}"}
      </>
    );
  }
  return (
    <pre
      className="wj"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Escape") setTip(undefined);
      }}
      onScroll={() => setTip(undefined)}
    >
      <code>{render(data, "$", 0)}</code>
      {tip &&
        createPortal(
          <div
            id={tooltipId}
            role="tooltip"
            className="wj-tip"
            style={{ left: tip.x, top: tip.y, transform: tip.above ? "translateY(-100%)" : undefined }}
          >
            <strong>{tip.key}</strong> · {tip.type}
            <code>{tip.path}</code>
            {definitions[tip.key] ?? "Field in the selected source record."}
          </div>,
          document.body,
        )}
    </pre>
  );
}
