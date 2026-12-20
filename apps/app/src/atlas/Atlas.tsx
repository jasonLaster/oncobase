import { destination } from "./links";
import { useMemo, lazy, Suspense, useContext } from "react";
import { Cases } from "./Cases";
const Json = lazy(async () => ({
  default: (await import("./ClaimSummary")).Json,
}));
const ClaimSummary = lazy(() => import("./ClaimSummary"));
const CardSummary = lazy(async () => ({
  default: (await import("./CompiledCards")).CardSummary,
}));
const Visit = lazy(() => import("./VisitReport"));
const Evaluation = lazy(() => import("./AtlasReport"));
import { ReadContext, useEvaluation } from "./evaluations";
import { Divider, usePanels } from "./Panels";
import { Link, useSearchParams } from "react-router";
import { useState, useEffect, useRef, useLayoutEffect } from "react";
import {
  Search,
  ArrowLeft,
  ArrowRight,
  Link2,
  BookOpen,
  FileText,
  FlaskConical,
  ChartNoAxesColumn,
  MessagesSquare,
  GitFork,
  Braces,
  PanelRight,
  ChevronUp,
  ChevronDown,
  Layers,
  ShieldQuestion,
  Box,
  ArrowUpRight,
  Scale,
} from "lucide-react";
import { useSelection, warmRecord } from "./navigation";
import { searchIndex, type Label, type Selection } from "./atlasData";
import css from "./atlas.css?inline";
const home = "claim:capecitabine-os-residual-tnbc-without-io";
const human = (s?: string) =>
  s?.replace(/[-_]/g, " ").replace(/^./, (c) => c.toUpperCase());
const icons: Record<string, typeof Search> = {
  paper: FileText,
  trial: FlaskConical,
  result: ChartNoAxesColumn,
  claim: MessagesSquare,
  decision: GitFork,
  assumption: ShieldQuestion,
  defeater: ShieldQuestion,
  card: Box,
};
function Kind({ type }: { type: string }) {
  const Icon = icons[type] || BookOpen;
  return (
    <span className={"kind " + type}>
      <Icon size={15} />
      {type === "card" ? "Compiled card" : human(type)}
    </span>
  );
}
function href(key: string) {
  return "?node=" + encodeURIComponent(key);
}
function Jump({
  item,
  children,
  preview,
}: {
  item: Label;
  children?: React.ReactNode;
  preview?: boolean;
}) {
  const [route] = useSearchParams();
  const hover = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(hover.current), [item.key]);

  return (
    <Link
      to={destination(item.key, route)}
      onPointerEnter={
        preview
          ? (e) => {
              if (e.pointerType === "mouse")
                hover.current = window.setTimeout(
                  () => warmRecord(item.key),
                  120,
                );
            }
          : undefined
      }
      onPointerLeave={() => window.clearTimeout(hover.current)}
      onPointerDown={preview ? () => warmRecord(item.key) : undefined}
      onFocus={preview ? () => warmRecord(item.key) : undefined}
      title={item.detail || item.title}
    >
      {children || (
        <>
          <span>{item.title}</span>
          <ArrowUpRight size={14} />
        </>
      )}
    </Link>
  );
}
function findMatches(items: Label[], term: string, kind: string) {
  const words = term.trim().toLowerCase().split(/\s+/);
  const hits: Label[] = [];
  for (const item of items) {
    if (kind && item.type !== kind) continue;
    const text = [item.title, item.key, item.study, item.detail]
      .join(" ")
      .toLowerCase();
    if (words.every((w) => text.includes(w))) hits.push(item);
    if (hits.length === 50) break;
  }
  return hits;
}
function Finder() {
  const [term, set] = useState(""),
    [show, toggle] = useState(false),
    [items, fill] = useState<Label[]>([]),
    [kind, filter] = useState(""),
    [error, fail] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        input.current?.focus();
      }
      if (e.key === "Escape") input.current?.blur();
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);
  const hits = show ? findMatches(items, term, kind) : [];
  return (
    <div
      className="finder"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) toggle(false);
      }}
    >
      <Search size={17} />
      <input
        ref={input}
        aria-label="Search Atlas"
        value={term}
        onFocus={() => {
          toggle(true);
          fail(false);
          searchIndex()
            .then(fill)
            .catch(() => fail(true));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits.length)
            input.current?.parentElement?.querySelector("a")?.click();
        }}
        onChange={(e) => set(e.target.value)}
        placeholder="Search trials, papers, claims and decisions…"
      />
      <kbd>⌘ K</kbd>
      {show && (
        <div className="matches">
          <div>
            {["", "trial", "paper", "result", "claim", "decision", "card"].map(
              (k) => (
                <button
                  key={k}
                  aria-pressed={kind === k}
                  onClick={() => filter(k)}
                >
                  {human(k) || "All"}
                </button>
              ),
            )}
          </div>
          {hits.map((i) => (
            <Jump key={i.key + ":" + i.relation} item={i}>
              <Kind type={i.type} />
              <span>
                {i.study && i.study + " · "}
                {i.title}
                <small>{i.detail}</small>
              </span>
            </Jump>
          ))}
          {!hits.length && (
            <p>
              {error
                ? "Search unavailable. Reopen to retry."
                : items.length
                  ? "No matches"
                  : "Loading catalog…"}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
function Context({ item }: { item: Label }) {
  return (
    <>
      {human(
        item.context
          ?.replace("intention-to-treat", "ITT")
          .replace("intention to treat", "ITT")
          .replace(/\bitt\b/gi, "ITT"),
      )}
    </>
  );
}
function identity(i: Label, items: Label[]) {
  if (
    !i.study ||
    !items.some(
      (l) => l.key !== i.key && l.study === i.study && l.title === i.title,
    )
  )
    return i.study;
  if (
    items.some(
      (l) =>
        l.key !== i.key &&
        l.study === i.study &&
        l.cohort === i.cohort &&
        l.title === i.title,
    )
  )
    return [i.study, i.year].filter(Boolean).join(" · ");
  const cohort = i.cohort
    ?.toLowerCase()
    .replace(i.study.toLowerCase() + "-", "")
    .replaceAll("-", " ")
    .replace(/\b(tnbc|itt|fas|hrd|rcb)\b/g, (s) => s.toUpperCase());
  return [i.study, i.year, cohort].filter(Boolean).join(" · ");
}
function role(i: Label) {
  return [
    i.type,
    human(i.type),
    i.type + "s",
    "Source",
    "From",
    "Card",
    "Model",
    "Decision input",
  ].includes(i.relation || "")
    ? ""
    : human(i.relation);
}
function Certainty({ item }: { item: Selection }) {
  return item.grade ? (
    <b className={"certainty " + item.grade.tier}>
      {human(item.grade.tier)} certainty
    </b>
  ) : null;
}
function Branch({
  items,
  side,
  page,
  change,
  local,
  filter,
  choose,
}: {
  local: boolean;
  filter: string;
  choose: (s: string) => void;
  items: Label[];
  side: string;
  page: number;
  change: (n: number) => void;
}) {
  const reads = useContext(ReadContext);
  const size = 4;
  const endpoints = Array.from(
    new Set(items.filter((i) => i.type === "result").map((i) => i.title)),
  );
  const visible = filter ? items.filter((i) => i.title === filter) : items;
  const scroll = side === "Referenced by" && visible.length > size;
  page = Math.min(page, Math.max(0, Math.ceil(visible.length / size) - 1));
  return (
    <section className="branch">
      <div className="caption">
        {side} <b>{items.length}</b>
      </div>
      {endpoints.length > 1 && items.length > size && (
        <select
          aria-label={"Filter " + side}
          value={filter}
          onChange={(e) => choose(e.target.value)}
        >
          <option value="">All outcomes</option>
          {endpoints.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      )}
      <div
        key={filter}
        className={scroll ? "stack backlinks" : "stack"}
        role={scroll ? "region" : undefined}
        aria-label={scroll ? side : undefined}
        tabIndex={scroll ? 0 : undefined}
        onFocus={
          scroll
            ? (event) => {
                const link = event.target;
                if (link.matches("a:focus-visible"))
                  link.scrollIntoView({ block: "center", inline: "nearest" });
              }
            : undefined
        }
      >
        {(scroll
          ? visible
          : visible.slice(page * size, page * size + size)
        ).map((i) => (
          <Jump key={i.key + ":" + i.relation} item={i} preview>
            <div
              className="node"
              data-record={i.key}
              data-relation={i.relation}
            >
              <div>
                <Kind type={i.type} />
                <small>
                  {local && i.type === "result" ? i.value : role(i)}
                </small>
              </div>
              <strong>{local ? i.title : identity(i, items) || i.title}</strong>
              {i.type === "result" &&
                reads.has(i.key.slice(7).split("/")[0]) && (
                  <small className="ev-read">Paper in trace</small>
                )}
              {i.study ? (
                <span>
                  {local ? (
                    <Context item={i} />
                  ) : (
                    <>
                      {i.title} · {i.value || human(i.cohort)}
                    </>
                  )}
                </span>
              ) : i.type === "paper" ? (
                <span>{i.detail}</span>
              ) : null}
            </div>
          </Jump>
        ))}
        {!visible.length && (
          <span className="quiet">
            {side === "References"
              ? "No linked sources"
              : "No additional backlinks"}
          </span>
        )}
      </div>
      {!scroll && visible.length > size && (
        <div className="pager">
          <button
            disabled={!page}
            aria-label={"Previous " + side}
            onClick={() => change(page - 1)}
          >
            <ArrowLeft />
          </button>
          {page * size + 1}–{Math.min((page + 1) * size, visible.length)} of{" "}
          {visible.length}
          <button
            disabled={(page + 1) * size >= visible.length}
            aria-label={"Next " + side}
            onClick={() => change(page + 1)}
          >
            <ArrowRight />
          </button>
        </div>
      )}
    </section>
  );
}
const visitCards = new Set(
  ["cilta-cel", "ide-cel", "elranatamab"].map(
    (id) => "card:myeloma-treatment-decision/mm-" + id,
  ),
);
function isVisit(item: Selection, p: URLSearchParams) {
  return (
    p.get("case") === "myeloma-bcma" &&
    !p.has("tab") &&
    !p.has("option") &&
    (item.label.key ===
      "decision:myeloma-treatment/myeloma-treatment-decision" ||
      (visitCards.has(item.label.key) && p.get("review") !== "Compiled cards"))
  );
}
function graphColumns(item: Selection, params: URLSearchParams) {
  if (item.label.type === "decision" && isVisit(item, params))
    return {
      title: "Myeloma at relapse",
      before: "Shared claims",
      after: "Options discussed",
      left: item.left.filter((l) =>
        ["claim:mm-bcma-choice", "claim:mm-no-bcma-head-to-head"].includes(
          l.key,
        ),
      ),
      right: item.right.filter((l) => visitCards.has(l.key)),
    };
  return {
    title: item.label.title,
    before: "References",
    after: item.label.type === "decision" ? "Model outputs" : "Referenced by",
    left: item.left,
    right: item.right,
  };
}
function Wires({ item, viewKey }: { item: Selection; viewKey: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const [paths, draw] = useState<
    { d: string; relation?: string; opacity: number }[]
  >([]);
  useLayoutEffect(() => {
    const el = ref.current!.parentElement!;
    const stack = el.querySelector<HTMLElement>(".backlinks");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const desktop = matchMedia("(min-width: 701px)");
    // Cache unscaled link positions on layout changes. Scrolling only shifts
    // the endpoints, so it never needs to remeasure every card.
    let paint = () => {};
    const measure = () => {
      const box = el.getBoundingClientRect();
      const center = el.querySelector(".center")!.getBoundingClientRect();
      const top = (stack?.getBoundingClientRect().top ?? 0) - box.top;
      const height = stack?.clientHeight ?? 0;
      const max = (stack?.scrollHeight ?? 0) - height;
      const nodes = Array.from(
        el.querySelectorAll<HTMLElement>(".stack .node"),
        (node) => {
          const link = node.parentElement!;
          const r = link.getBoundingClientRect();
          const left = r.left < center.left;
          const moves = stack !== null && stack === link.parentElement;
          return {
            node,
            moves,
            x: (left ? r.right : r.left) - box.left,
            base:
              r.top + r.height / 2 - box.top + (moves ? stack.scrollTop : 0),
            u: (left ? center.left : center.right) - box.left,
            v: center.top + center.height / 2 - box.top,
          };
        },
      );
      paint = () => {
        const offset = stack?.scrollTop ?? 0;
        const band = Math.min(240, height * 0.4);
        if (stack) {
          stack.style.setProperty("--fade-top", `${Math.min(32, offset)}px`);
          stack.style.setProperty(
            "--fade-bottom",
            `${Math.min(32, max - offset)}px`,
          );
        }
        const next = [];
        for (const { node, moves, x, base, u, v } of nodes) {
          const y = base - (moves ? offset : 0);
          let opacity = 1;
          if (moves && desktop.matches && band) {
            const edge = Math.min(y - top, top + height - y);
            if (edge < -band) continue;
            const depth = reduced.matches
              ? 0
              : Math.max(
                  0,
                  Math.min(1, (band - y + top) / band, offset / band),
                  Math.min(
                    1,
                    (band + y - top - height) / band,
                    (max - offset) / band,
                  ),
                );
            opacity =
              (1 - 0.86 * depth * depth) *
              (reduced.matches ? 1 : Math.min(1, edge / 32));
            node.style.setProperty("--depth", String(depth * depth));
            if (edge < 0) continue;
          }
          const m = (x + u) / 2;
          next.push({
            d: `M${x} ${y} C${m} ${y} ${m} ${v} ${u} ${v}`,
            relation: node.dataset.relation,
            opacity,
          });
        }
        draw(next);
      };
      paint();
    };
    const scroll = () => paint();
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (stack) observer.observe(stack);
    el.querySelectorAll(".node").forEach((e) => observer.observe(e));
    stack?.addEventListener("scroll", scroll);
    reduced.addEventListener("change", scroll);
    return () => {
      observer.disconnect();
      stack?.removeEventListener("scroll", scroll);
      reduced.removeEventListener("change", scroll);
    };
  }, [item, viewKey]);
  return (
    <svg className="wires" ref={ref} aria-hidden>
      {paths.map((p, k) => (
        <path key={k} d={p.d} opacity={p.opacity} data-relation={p.relation} />
      ))}
    </svg>
  );
}

function MapView({
  item,
  params,
  update,
}: {
  item: Selection;
  params: URLSearchParams;
  update: (field: string, v: string) => void;
}) {
  const viewKey = params.toString();
  const branch = (field: string, side: string, all: Label[]) => {
    const list = all.filter(
      (l) => l.type !== "card" || item.label.type === "decision",
    );
    const page = Math.min(
      Math.max(0, Math.ceil(list.length / 4) - 1),
      Math.max(0, parseInt(params.get(field) || "0") || 0),
    );
    return (
      <Branch
        key={item.label.key + field}
        local={item.label.type === "paper"}
        filter={params.get(field + "Filter") || ""}
        choose={(s) => {
          params.delete(field);
          update(field + "Filter", s);
        }}
        items={list}
        side={side}
        page={page}
        change={(n) => update(field, String(n))}
      />
    );
  };
  const i = item.label;
  const option =
    i.type === "decision" &&
    item.body.options?.find(
      (o: { id: string }) => o.id === params.get("option"),
    );
  const columns = graphColumns(item, params);
  const inputs: Label[] = option
    ? ["argumentsFor", "argumentsAgainst", "uncertainties"].flatMap(
        (field, index) =>
          (option[field] || []).flatMap(
            (a: string | { claim: string; summary: string }) => {
              const link = item.left.find(
                (l) =>
                  l.key === "claim:" + (typeof a === "string" ? a : a.claim),
              );
              return link
                ? [
                    {
                      ...link,
                      relation: ["For", "Against", "Uncertain"][index],
                      title:
                        typeof a === "string"
                          ? link.detail || link.title
                          : a.summary || link.title,
                    },
                  ]
                : [];
            },
          ),
      )
    : columns.left;
  return (
    <div className="plot">
      <Wires item={item} viewKey={viewKey} />
      {branch("before", option ? "Option inputs" : columns.before, inputs)}
      <section className="branch middle">
        <div className="caption">Selected</div>
        <div data-record={i.key} className={"node center " + i.type}>
          <Kind type={i.type} />
          <strong>
            {i.study && i.study + " · "}
            {option ? option.label : columns.title}
          </strong>
          {item.grade ? (
            <Certainty item={item} />
          ) : (
            <span>
              {i.type === "result" ? (
                <>
                  {i.value} · <Context item={i} />
                </>
              ) : (
                i.detail
              )}
            </span>
          )}
        </div>
      </section>
      {branch("after", columns.after, columns.right)}
    </div>
  );
}
function Links({ title, list }: { title: string; list: Label[] }) {
  const [max, more] = useState(6);
  if (!list.length) return null;
  return (
    <section className="links">
      <h3>
        {title} <b>{list.length}</b>
      </h3>
      {list.slice(0, max).map((i) => (
        <Jump key={i.key + ":" + i.relation} item={i}>
          <span>
            {i.study && title === "References" ? identity(i, list) : i.title}
            <small data-relation={i.relation}>
              {i.type === "result" ? (
                title === "References" ? (
                  i.title
                ) : (
                  <Context item={i} />
                )
              ) : (
                human(i.type)
              )}
              {role(i) ? " · " + role(i) : ""}
            </small>
          </span>
          <em>{i.value}</em>
          <ArrowUpRight size={14} />
        </Jump>
      ))}
      {list.length > max && (
        <button onClick={() => more(max + 12)}>Show more</button>
      )}
    </section>
  );
}
function ResultSummary({ item }: { item: Selection }) {
  const { label: i, body: b } = item;
  const ci = b.confidenceInterval;
  return (
    <>
      <p>
        {i.study} · {b.group} {b.referenceGroup && "vs " + b.referenceGroup}
      </p>
      <div className="metric">
        {i.value}
        <small>
          <Context item={i} />
        </small>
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
function RecordSummary({ item }: { item: Selection }) {
  return (
    <>
      {" "}
      {item.label.type === "card" ? (
        <Suspense fallback={null}>
          <CardSummary item={item} />
        </Suspense>
      ) : item.label.type === "claim" ? (
        <Suspense fallback={null}>
          <ClaimSummary item={item} Jump={Jump} />
        </Suspense>
      ) : (
        <Links title="References" list={item.left} />
      )}
    </>
  );
}
function Inspector({
  evaluation,
  params,
  resize,
  option,
  pick,
  item,
  json,
  change,
}: {
  evaluation: ReturnType<typeof useEvaluation>;
  params: URLSearchParams;
  item: Selection;
  resize: ReturnType<typeof usePanels>["resize"];
  option: string | null;
  pick: (id: string) => void;
  json: boolean;
  change: (v: string) => void;
}) {
  const model = evaluation.scenario?.report
    ? evaluation.scenario.decision
    : undefined;
  const report = model && isVisit(item, params);
  return (
    <aside
      className={report ? "visit-open" : model ? "visit-record" : undefined}
    >
      <Divider panel="sidebar" resize={resize} />
      <nav>
        {model && (
          <Link
            aria-current={report ? "page" : undefined}
            to={destination(
              visitCards.has(item.label.key) ? item.label.key : model,
              new URLSearchParams({ case: evaluation.scenario!.id }),
            )}
          >
            Your report
          </Link>
        )}
        <button
          aria-pressed={!json && !report}
          onClick={() => change(model ? "evidence" : "")}
        >
          <PanelRight />
          {model ? "Evidence" : "Summary"}
        </button>
        <button aria-pressed={json} onClick={() => change("json")}>
          <Braces />
          JSON
        </button>
      </nav>
      {report ? (
        <Suspense fallback={<article>Opening report…</article>}>
          <Visit item={item} evaluation={evaluation} />
        </Suspense>
      ) : (
        <InspectorBody item={item} json={json} option={option} pick={pick} />
      )}
    </aside>
  );
}
function InspectorBody({
  item,
  json,
  option,
  pick,
}: {
  item: Selection;
  json: boolean;
  option: string | null;
  pick: (id: string) => void;
}) {
  const { body: b, label: i, left, right, siblings } = item;
  return (
    <article key={String(json)}>
      <div className="kinds">
        <Kind type={i.type} />
        <Certainty item={item} />
      </div>
      <h1 className={i.title.length > 90 ? "long" : ""}>{i.title}</h1>
      {json ? (
        <>
          <small>
            {["card", "defeater", "assumption"].includes(i.type)
              ? "OnCo source · 0aa23ed36"
              : "Convex · " + i.key}
          </small>
          <Suspense fallback={null}>
            <Json data={b} />
          </Suspense>
        </>
      ) : (
        <>
          {i.type === "result" && <ResultSummary item={item} />}
          {b.pmid && (
            <a
              className="pub"
              href={"https://pubmed.ncbi.nlm.nih.gov/" + b.pmid + "/"}
              target="_blank"
              rel="noreferrer"
            >
              {b.journal} · {b.year} · PMID {b.pmid} ↗
            </a>
          )}
          {(b.nct || b.nctId) && (
            <p>
              {b.nct || b.nctId} · {b.phase && "Phase " + b.phase}
            </p>
          )}
          {b.statement !== i.title && <p>{b.statement}</p>}
          {b.tldr && <p>{b.tldr}</p>}
          {typeof b.summary === "string" && (
            <details>
              <summary>Full summary</summary>
              <p>{b.summary}</p>
            </details>
          )}
          {i.type === "decision" &&
            b.options?.map((o: any) => (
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
                          <p key={a.claim || a}>
                            {a.summary || human(a.claim || a)}
                          </p>
                        );
                      })}
                    </div>
                  ) : null,
                )}
              </details>
            ))}
          <RecordSummary item={item} />
          <Links title="Other results in this paper" list={siblings} />
          <Links
            title="Referenced by"
            list={right.filter((x) => x.type !== "card")}
          />
        </>
      )}
    </article>
  );
}
function Tray({
  item,
  open,
  toggle,
}: {
  item: Selection;
  open: boolean;
  toggle: () => void;
}) {
  const cards = item.right.filter((l) => l.type === "card"),
    g = item.grade;
  if (!g && !cards.length)
    return (
      <>
        <footer className="origin">
          <BookOpen size={16} />
          {["assumption", "defeater", "card"].includes(item.label.type)
            ? "OnCo source"
            : "Convex"}{" "}
          · {human(item.label.type)}{" "}
          {item.siblings.length > 0 &&
            " · " + (item.siblings.length + 1) + " results in paper"}
          <span>Edition 0aa23ed36</span>
        </footer>
        {open && (
          <div className="tray origin-detail">
            <div>
              <h3>Record source</h3>
              {item.label.key}
              <p>{item.label.title}</p>
            </div>
            <Links title="References" list={item.left} />
          </div>
        )}
      </>
    );
  return (
    <footer>
      <button onClick={toggle} aria-expanded={open}>
        {g && (
          <span>
            <Scale />
            Reasoning <b>{human(g.tier)} certainty</b>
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
                GRADE · {human(g.start)} → {human(g.tier)}
              </h3>
              {g.ledger.map((step) => (
                <p key={step.domain + ":" + step.reason}>
                  <strong>
                    {human(step.domain)} {step.steps ? "−" + step.steps : ""}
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
export default function Atlas() {
  const [current, navigate] = useSearchParams();
  const key = current.get("node") || home;
  const { item, root, pending, params, error, retry } = useSelection(
    key,
    current.toString(),
  );
  const [copied, copy] = useState("");
  const panels = usePanels();
  const evaluation = useEvaluation(params);
  const reads = useMemo(
    () => new Set(evaluation.arm?.telemetry.readIds),
    [evaluation.arm],
  );
  const reviewing = evaluation.scenario && !params.has("trace");

  function update(k: string, v: string) {
    if (v) params.set(k, v);
    else params.delete(k);
    navigate(params);
  }
  return (
    <div className="atlas" ref={root} style={panels.style}>
      <style>{css}</style>
      <header>
        <Link className="brand" to={href(home)}>
          <i />
          Oncobase <em>Atlas</em>
        </Link>
        <button aria-label="Back" onClick={() => history.back()}>
          <ArrowLeft />
        </button>
        <button aria-label="Forward" onClick={() => history.forward()}>
          <ArrowRight />
        </button>
        <Finder key={key} />
        <Cases scenario={evaluation.scenario} />
        <button
          className="share"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(location.href);
              copy(location.href);
            } catch {
              prompt("Copy Atlas URL", location.href);
            }
          }}
        >
          <Link2 />
          {copied === location.href ? "Copied" : "Copy link"}
        </button>
      </header>
      {item && pending && (
        <div className="waiting" role="status">
          {error ? (
            <>
              {error}
              <button onClick={retry}>Retry</button>
            </>
          ) : (
            "Opening record…"
          )}
        </div>
      )}
      {item ? (
        <main key={item.label.key} aria-busy={pending}>
          <div className="canvas">
            <div className="map-scroll">
              <ReadContext.Provider value={reads}>
                <MapView item={item} params={params} update={update} />
              </ReadContext.Provider>
            </div>
            <div className="dock">
              <Divider
                panel="footer"
                resize={panels.resize}
                expand={
                  reviewing || params.has("trace")
                    ? undefined
                    : () => update("trace", "1")
                }
              />
              {reviewing ? (
                <Suspense
                  fallback={
                    <div className="eval-body">Loading evaluation…</div>
                  }
                >
                  <Evaluation
                    item={item}
                    evaluation={evaluation}
                    params={params}
                    update={update}
                  />
                </Suspense>
              ) : (
                <Tray
                  item={item}
                  open={params.has("trace")}
                  toggle={() => update("trace", params.has("trace") ? "" : "1")}
                />
              )}
              {evaluation.scenario && params.has("trace") && (
                <button
                  className="back-eval"
                  onClick={() => update("trace", "")}
                >
                  Back to run
                </button>
              )}
            </div>
          </div>
          <Inspector
            evaluation={evaluation}
            params={params}
            resize={panels.resize}
            option={params.get("option")}
            pick={(id) => {
              params.delete("before");
              update("option", id);
            }}
            item={item}
            json={params.get("tab") === "json"}
            change={(v) => update("tab", v)}
          />
        </main>
      ) : (
        <div className="status">
          {error || "Opening record…"}
          {error && <button onClick={retry}>Retry</button>}
        </div>
      )}
    </div>
  );
}
