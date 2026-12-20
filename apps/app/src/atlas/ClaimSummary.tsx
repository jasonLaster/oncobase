import type { ComponentType, ReactNode } from "react";
import type { Label, Selection } from "./atlasData";
import css from "./claim.css?inline";

const human = (s: string) =>
  s.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
function Tier({ tier }: { tier: string }) {
  const n = ["very-low", "low", "moderate", "high"].indexOf(tier) + 1;
  return (
    <span className="cs-tier" data-tier={tier}>
      {n > 0 && (
        <span aria-hidden="true">
          {[1, 2, 3, 4].map((j) => (
            <i key={j} data-on={j <= n} />
          ))}
        </span>
      )}
      {human(tier)}
    </span>
  );
}
function group(l: Label) {
  if (l.relation === "Premise") {
    if (l.title.startsWith("Evidence gap · ")) return "Evidence gap";
    const [, endpoint, ...extra] = l.title.split(" · ");
    return endpoint && !extra.length ? human(endpoint) : "Premises";
  }
  return l.type === "result" ? l.title : human(l.type);
}
export default function ClaimSummary({
  item,
  Jump,
}: {
  item: Selection;
  Jump: ComponentType<{ item: Label; children: ReactNode }>;
}) {
  const { grade: g, left } = item;
  const groups = new Map<string, Label[]>();
  for (const link of left) {
    const name = group(link);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(link);
  }
  const gap = groups.get("Evidence gap");
  groups.delete("Evidence gap");
  return (
    <section className="cs">
      <style>{css}</style>
      {gap && (
        <div className="cs-gap">
          <h3>Evidence gap</h3>
          {gap.map((l) => (
            <Jump key={l.key} item={l}>
              {l.detail || l.title} ↗
            </Jump>
          ))}
        </div>
      )}
      {left.length > 0 && (
        <h3>
          References <b>{left.length}</b>
        </h3>
      )}
      {[...groups].map(([name, links]) => (
        <section key={name} className="cs-group">
          <h4>{name}</h4>
          {links.map((l) => {
            const title =
              l.type === "result"
                ? l.study || l.title
                : name === "Evidence gap"
                  ? l.detail || l.title
                  : l.relation === "Premise" && name !== "Premises"
                    ? l.title.split(" · ")[0]
                    : l.title;
            return (
              <div key={l.key} className="cs-row">
                <Jump item={l}>
                  <span>{humanTitle(title)} ↗</span>
                  {l.tier && <Tier tier={l.tier} />}{" "}
                  {l.value && <strong>{l.value}</strong>}
                </Jump>
                {l.relation === "Premise" && l.detail && l.detail !== title && (
                  <p>{l.detail}</p>
                )}
                {l.type === "result" && (
                  <small>
                    {[l.relation, l.context].filter(Boolean).join(" · ")}
                  </small>
                )}
                {l.estimates?.map((r) => (
                  <Jump
                    key={r.key}
                    item={{
                      ...r,
                      type: "result",
                      detail: [r.title, r.context, r.relation]
                        .filter(Boolean)
                        .join(" · "),
                    }}
                  >
                    <span>
                      {r.study}
                      {l.estimates!.length > 1 && " · " + r.title}
                      {r.relation !== "supports" && " · " + r.relation}
                    </span>
                    <strong>{r.value}</strong>
                  </Jump>
                ))}
              </div>
            );
          })}
        </section>
      ))}
      {g && (
        <div className="cs-grade">
          <h3>GRADE certainty</h3>
          <div className="cs-path">
            <Tier tier={g.start} />
            <span aria-hidden="true">→</span>
            <Tier tier={g.tier} />
          </div>
          {g.ledger.map((step) => (
            <details key={step.domain + step.reason}>
              <summary>
                {human(step.domain)}{" "}
                {step.steps > 0 && <strong>−{step.steps}</strong>}
              </summary>
              {step.reason}
            </details>
          ))}
        </div>
      )}
    </section>
  );
}
function humanTitle(s: string) {
  return s.replace(/^./, (c) => c.toUpperCase());
}
const hints: Record<string, string> = {
  estimate: "Point estimate reported for this comparison.",
  confidenceInterval:
    "Interval around the estimate at the reported confidence level.",
  cohort: "Group of participants included in this analysis.",
  evidence: "Paper results and how they relate to the claim.",
  source: "Verbatim excerpt and location recorded for this result.",
  premises: "Other claims used to derive this one.",
  assumptions: "Conditions the inference depends on.",
  direction: "Whether this result supports or disputes the claim.",
  situation: "Population and treatment setting for this claim.",
  applicability: "Limits on transferring the result to this population.",
  tier: "Certainty category assigned by the reasoning kernel.",
  referenceGroup: "Comparator arm for the reported effect.",
  endpoint: "Outcome measured in the study.",
  intervention: "Treatment or strategy being evaluated.",
};
export function Json({ data }: { data: object }) {
  const source = JSON.stringify(data, null, 2);
  const parts: React.ReactNode[] = [];
  let offset = 0;
  const tokens =
    /"(?:[^"\\]|\\.)*"|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/g;
  for (const match of source.matchAll(tokens)) {
    const start = match.index!,
      token = match[0];
    parts.push(source.slice(offset, start));
    offset = start + token.length;
    const field = token.slice(1, -1);
    parts.push(
      source[offset] === ":" ? (
        <b
          key={start}
          title={
            hints[field] ||
            human(field.replace(/[A-Z]/g, (v) => " " + v.toLowerCase()))
          }
        >
          {token}
        </b>
      ) : (
        <span
          key={start}
          className={token.startsWith('"') ? "string" : "number"}
        >
          {token}
        </span>
      ),
    );
  }
  return (
    <>
      <style>{css}</style>
      <pre>
        {parts}
        {source.slice(offset)}
      </pre>
    </>
  );
}

export function ResultSummary({
  item,
  context,
}: {
  item: Selection;
  context: ReactNode;
}) {
  const { label: i, body: b } = item;
  const ci = b.confidenceInterval;
  return (
    <>
      <style>{css}</style>
      <p>
        {i.study} · {b.group} {b.referenceGroup && "vs " + b.referenceGroup}
      </p>
      <div className="metric">
        {i.value}
        <small>{context}</small>
        {ci && (
          <small>
            {ci.levelPercent}% CI &nbsp; {ci.lower} – {ci.upper}
          </small>
        )}
      </div>
      {b.groups?.map((g: { group: string; percent?: number }) => (
        <p key={g.group}>
          {g.group} {g.percent != null && g.percent + "%"}
        </p>
      ))}
      <p>{b.population}</p>
      {b.source?.text && (
        <details>
          <summary>Paper excerpt</summary>
          <blockquote>{b.source.text}</blockquote>
        </details>
      )}
    </>
  );
}
