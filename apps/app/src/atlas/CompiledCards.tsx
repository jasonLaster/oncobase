import { useState, useEffect } from "react";
import { Link, useSearchParams } from "react-router";
import { entry, type Selection, type Label } from "./atlasData";
import { destination } from "./links";
import styles from "./cards.css?inline";
const human = (s: string) =>
  s.replaceAll("-", " ").replace(/^./, (c) => c.toUpperCase());
export default function Picker({
  item,
  fallback,
}: {
  item: Selection;
  fallback: string;
}) {
  const [params] = useSearchParams();
  const local = item.right.some((x) => x.type === "card");
  const source =
    params.get("from") ||
    (local
      ? item.label.key
      : item.left.find((x) => x.type === "decision")?.key || fallback);
  const [group, set] = useState<{ label: Label; right: Label[] }>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    let live = true;
    entry(source).then(
      (x) => {
        if (live) set(x);
      },
      () => {
        if (live) fail(true);
      },
    );
    return () => {
      live = false;
    };
  }, [source]);
  const current = source === item.label.key ? item : group;
  if (!current)
    return <small>{failed ? "Card list unavailable" : "Loading cards…"}</small>;
  const cards = current.right.filter((l) => l.type === "card");
  return (
    <div className="cc-picker">
      <style>{styles}</style>
      <Link
        to={destination(
          source,
          new URLSearchParams({
            case: params.get("case") || "",
            review: "Trace",
          }),
        )}
      >
        ← {current.label.title}
      </Link>
      <div>
        {cards.map((l) => (
          <Link
            key={l.key}
            aria-current={l.key === item.label.key ? "page" : undefined}
            to={
              destination(l.key, params) + "&from=" + encodeURIComponent(source)
            }
          >
            {l.title}
          </Link>
        ))}
      </div>
      {!cards.length && <small>No compiled cards linked to this record.</small>}
    </div>
  );
}
type Argument = {
  id: string;
  role: string;
  tier: string;
  statement: string;
  kind: string;
  downgrades: { domain: string; reason: string }[];
};
export function CardSummary({ item }: { item: Selection }) {
  const [params] = useSearchParams();
  const b = item.body;
  const claims: Argument[] = b.claims;
  const roles = [...new Set(claims.map((c) => c.role))];
  const model = item.left.find((l) => l.type === "decision");
  const groups: Record<string, string> = {
    for: "Supporting evidence",
    against: "Arguments against",
    "open-question": "Open questions",
  };
  return (
    <div className="cc">
      <style>{styles}</style>
      {!params.has("case") && model && (
        <details>
          <summary>Switch compiled card</summary>
          <Picker item={item} fallback={model.key} />
        </details>
      )}
      <div className="cc-tier">
        <div>
          <small>Compiled tier</small>
          <strong>{human(b.tier)}</strong>
        </div>
        <div>
          <small>Rule</small>
          {human(b.tierRule)}
        </div>
      </div>
      <div className="cc-counts">
        {Object.entries(b.inputs).map(([key, n]) => (
          <div key={key}>
            <strong>{String(n)}</strong>
            {human(key)}
          </div>
        ))}
      </div>
      {roles.map((role) => {
        const list = claims.filter((c) => c.role === role);
        return (
          <section key={role} data-role={role}>
            <h3>
              {groups[role] || human(role)} <b>{list.length}</b>
            </h3>
            {list.map((c) => {
              const key = "claim:" + c.id;
              const label = item.left.find((l) => l.key === key);
              return (
                <div key={key}>
                  <Link
                    to={destination(
                      key,
                      new URLSearchParams(
                        params.get("case") ? { case: params.get("case")! } : {},
                      ),
                    )}
                  >
                    <strong>
                      {c.kind === "absence"
                        ? "Evidence gap"
                        : human(label?.title.split(" · ")[1] || c.kind)}{" "}
                      ↗
                    </strong>
                    <small>{human(c.tier)} certainty</small>
                  </Link>
                  <p>{c.statement}</p>
                  {!!c.downgrades.length && (
                    <details>
                      <summary>Why this grade?</summary>
                      {c.downgrades.map((d) => (
                        <p key={d.domain + d.reason}>
                          {human(d.domain)} · {d.reason}
                        </p>
                      ))}
                    </details>
                  )}
                </div>
              );
            })}
          </section>
        );
      })}
      {!!b.defeaters.length && (
        <details>
          <summary>Challenges ({b.defeaters.length})</summary>
          {b.defeaters.map((d: { id: string; statement: string }) => (
            <p key={d.id}>{d.statement}</p>
          ))}
        </details>
      )}
      <div className="cc-sources">
        {b.trials.map((t: { nctId: string }) => (
          <a
            key={t.nctId}
            target="_blank"
            rel="noreferrer"
            href={"https://clinicaltrials.gov/study/" + t.nctId}
          >
            {t.nctId} ↗
          </a>
        ))}
        {b.papers.map((p: { pmid: string }) => (
          <a
            key={p.pmid}
            target="_blank"
            rel="noreferrer"
            href={"https://pubmed.ncbi.nlm.nih.gov/" + p.pmid + "/"}
          >
            PMID {p.pmid} ↗
          </a>
        ))}
      </div>
      {model && (
        <Link to={destination(model.key, params)}>{model.title} ↗</Link>
      )}
    </div>
  );
}

export function DecisionOptions({
  item,
  option,
  pick,
  Jump,
}: {
  item: Selection;
  option: string | null;
  pick: (id: string) => void;
  Jump: React.ComponentType<{ item: Label }>;
}) {
  const { body: b, left } = item;
  return (
    <>
      {" "}
      {b.options?.map((o: any) => (
        <details key={o.id} open={option === o.id}>
          <summary
            onClick={(e) => {
              e.preventDefault();
              pick(option === o.id ? "" : o.id);
            }}
          >
            {o.label}
          </summary>
          {[
            ["For", o.argumentsFor],
            ["Against", o.argumentsAgainst],
            ["Uncertain", o.uncertainties],
          ].map(([label, args]) =>
            args?.length ? (
              <div key={label}>
                <h3>{label}</h3>
                {args.map((a: any) => {
                  const l = left.find(
                    (t) => t.key === "claim:" + (a.claim || a),
                  );
                  return l ? (
                    <Jump
                      key={l.key}
                      item={{
                        ...l,
                        title: a.summary || l.detail || l.title,
                      }}
                    />
                  ) : (
                    <p key={a.claim || a}>{a.summary || human(a.claim || a)}</p>
                  );
                })}
              </div>
            ) : null,
          )}
        </details>
      ))}
    </>
  );
}

import { ChevronUp, ChevronDown, Layers, Scale } from "lucide-react";
export function CardTray({
  g,
  cards,
  open,
  toggle,
  Links,
}: {
  g: Selection["grade"];
  cards: Label[];
  open: boolean;
  toggle: () => void;
  Links: React.ComponentType<{ title: string; list: Label[] }>;
}) {
  const formatLabel = (s: string) => human(s.replaceAll("_", " "));
  return (
    <footer>
      <button onClick={toggle} aria-expanded={open}>
        {g && (
          <span>
            <Scale />
            Reasoning <b>{formatLabel(g.tier)} certainty</b>
          </span>
        )}
        <span>
          <Layers />
          Compiled cards <b>{cards.length}</b>
        </span>
        {open ? <ChevronDown /> : <ChevronUp />}
      </button>
      {open && (
        <div className="tray">
          {g && (
            <div>
              <h3>
                GRADE · {formatLabel(g.start)} → {formatLabel(g.tier)}
              </h3>
              {g.ledger.map((step) => (
                <p key={step.domain + ":" + step.reason}>
                  <strong>
                    {formatLabel(step.domain)}{" "}
                    {step.steps ? "−" + step.steps : ""}
                  </strong>{" "}
                  {step.reason}
                </p>
              ))}
            </div>
          )}
          <Links title="Compiled cards" list={cards} />
        </div>
      )}
    </footer>
  );
}
