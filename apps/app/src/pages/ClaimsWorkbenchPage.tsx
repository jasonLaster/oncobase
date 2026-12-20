import { useWorkbenchRead } from "./use-workbench-read";
import { WorkbenchGraph, type Vertex } from "./WorkbenchGraph";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, BookOpen, Code, GitBranch, Search } from "lucide-react";
import { PublicThemeControl } from "../PublicThemeControl";
import { updateClientRouteMetadata } from "../document-title";
import { claimsWorkbenchRouteMetadata } from "../marketing-route-metadata";
import { adoptStyles } from "../lazy-styles";
import "./marketing-styles";
import claims from "./claims.css?inline";
import styles from "./claims-workbench.css?inline";
import LiveWorkbench, { MirrorPeek } from "./LiveWorkbench";
import type guided from "../../public/workbench/guided.json";
import { WorkbenchJson } from "./WorkbenchJson";

adoptStyles("claims", claims);
adoptStyles("claims-workbench", styles);

type Entry = (typeof guided.records)[number];
type Link = { entry: Entry; relation: string };
const layers = [
  "Papers & ingestion",
  "Evidence IR",
  "Argument graph",
  "Reasoning kernel",
  "Decision compiler",
];

const filename = (entry: Entry) => entry.file.split("/").at(-1);
const defaults = {
  "create-x": "ratio-holds-after-io",
  pacific: "siii-pacific",
};

function selection(records: Entry[]) {
  const params = new URLSearchParams(location.search);
  const trace = params.get("trace") === "pacific" ? "pacific" : "create-x";
  const list = records.filter((e) => e.trace === trace || e.trace === "shared");
  const current =
    list.find((e) => e.id === params.get("node")) ?? list.find((e) => e.id === defaults[trace])!;
  return { trace, list, current, matrix: params.get("view") === "matrix" };
}

function connections(list: Entry[], current: Entry) {
  const outgoing: Link[] = [],
    incoming: Link[] = [];
  const byId = new Map(list.map((e) => [e.id, e]));
  for (const source of list) {
    for (const { to, relation } of source.refs) {
      const target = byId.get(to);
      if (!target) continue;
      if (source === current) outgoing.push({ entry: target, relation });
      if (target === current) incoming.push({ entry: source, relation });
    }
  }
  return { outgoing, incoming };
}

function highlightSource(code: string) {
  const parts: React.ReactNode[] = [];
  const tokens = /"(?:[^"\\]|\\.)*"|\b(?:export|function|const|return|if|true|false)\b/g;
  let offset = 0;
  for (const match of code.matchAll(tokens)) {
    const token = match[0];
    parts.push(
      code.slice(offset, match.index),
      <span key={match.index} className={token.startsWith('"') ? "wb-string" : "wb-keyword"}>
        {token}
      </span>,
    );
    offset = match.index! + token.length;
  }
  return [...parts, code.slice(offset)];
}
function Source({ entry, commit, expanded = false }: { entry: Entry; commit: string; expanded?: boolean }) {
  const [open, setOpen] = useState(expanded);
  return (
    <details className="wb-code" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <Code size={15} />
        {filename(entry)}
        <span>Source</span>
      </summary>
      <a
        href={"https://github.com/jasonLaster/OnCo/blob/" + commit + "/" + entry.file + "#L" + entry.line}
        target="_blank"
        rel="noreferrer"
      >
        {entry.file} · L{entry.line} ↗
      </a>
      {open &&
        (entry.file.endsWith(".json") ? (
          <WorkbenchJson data={JSON.parse(entry.code)} />
        ) : (
          <pre tabIndex={0}>
            <code>{highlightSource(entry.code)}</code>
          </pre>
        ))}
    </details>
  );
}

function Fields({ entry: e, base }: { entry: Entry; base: string }) {
  const nested = e.field.endsWith("Json");
  return (
    <dl>
      <dt>{e.table ? "Convex" : "Location"}</dt>
      <dd>
        {e.table ? (
          <a href={base + "packages/convex-mirror/convex/explorerSchema.js"} target="_blank" rel="noreferrer">
            {e.table}
            {nested && "." + e.field} ↗
          </a>
        ) : (
          "Source only"
        )}
      </dd>
      <dt>
        {nested
          ? "id"
          : e.field ||
            (e.id.includes("/")
              ? "path"
              : e.kind === "Eligibility branch"
                ? "branch"
                : e.kind === "CompileConfig"
                  ? "toolId"
                  : "id")}
      </dt>
      <dd>{e.value}</dd>
      {e.fields.map(([name, value]) => (
        <div className="wb-field" key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// Emphasize direct connections over the rest of the trace. Recalculate after wrapping, filtering or font changes.
function Wires({ current, entries }: { current: Entry; entries: Entry[] }) {
  const ref = useRef<SVGSVGElement>(null);
  const [paths, setPaths] = useState<{ d: string; active: boolean }[]>([]);
  useLayoutEffect(() => {
    const svg = ref.current!,
      panel = svg.parentElement!;
    const buttons = Array.from(panel.querySelectorAll<HTMLElement>("[data-node]"));
    const draw = () => {
      const box = panel.getBoundingClientRect();
      const rect = (entry: Entry) =>
        buttons.find((b) => b.dataset.node === entry.id)?.getBoundingClientRect();
      const lines: typeof paths = [];
      const byId = new Map(entries.map((e) => [e.id, e]));
      for (const source of entries)
        for (const { to } of source.refs) {
          const target = byId.get(to);
          if (!target) continue;
          const a = rect(source),
            b = rect(target);
          if (!a || !b) continue;
          const active = source === current || target === current;
          const x = a.left - box.left + a.width / 2,
            u = b.left - box.left + b.width / 2;
          const same = Math.abs(a.top - b.top) < 2;
          const y = (same || a.top > b.top ? a.top : a.bottom) - box.top;
          const v = (same || b.top > a.top ? b.top : b.bottom) - box.top;
          const mid = same ? y - 19 : (y + v) / 2;
          lines.push({
            active,
            d: `M${x},${y} C${x},${mid} ${u},${mid} ${u},${v}`,
          });
        }
      setPaths(lines);
    };
    const observer = new ResizeObserver(draw);
    observer.observe(panel);
    buttons.forEach((b) => observer.observe(b));
    draw();
    return () => observer.disconnect();
  }, [current, entries]);
  return (
    <svg ref={ref} aria-hidden="true">
      {paths.map(({ d, active }, i) => (
        <path key={i} d={d} className={active ? "wb-active" : ""} />
      ))}
    </svg>
  );
}

export default function ClaimsWorkbenchPage() {
  const params = new URLSearchParams(location.search);
  if (!params.has("trace") && !params.has("node")) return <LiveWorkbench />;
  return <Guided />;
}
async function loadGuide(signal: AbortSignal): Promise<typeof guided> {
  const response = await fetch("/workbench/guided.json", { signal });
  if (!response.ok) throw Error("Unable to load guided traces");
  return response.json();
}
function Guided() {
  const { data, failed } = useWorkbenchRead(loadGuide);
  return data ? (
    <SnapshotWorkbench {...data} />
  ) : (
    <p>{failed ? "Unable to load the guided traces." : "Loading guided traces…"}</p>
  );
}
function SnapshotWorkbench({ commit, records }: typeof guided) {
  const base = `https://github.com/jasonLaster/OnCo/blob/${commit}/`;
  const [{ trace, list, current, matrix }, setSelection] = useState(() => selection(records));
  const [query, setQuery] = useState("");
  const [explore, setExplore] = useState(() => new URLSearchParams(location.search).has("graph"));
  function vertex(e: Entry): Vertex {
    const { incoming, outgoing } = connections(list, e);
    return {
      key: e.id,
      name: e.title,
      level: e.layer,
      kind: e.kind,
      data: e,
      url: "?trace=" + trace + "&node=" + encodeURIComponent(e.id),
      load: async () => [
        ...outgoing.map((l) => ({
          node: vertex(l.entry),
          label: "→ " + l.relation,
        })),
        ...incoming.map((l) => ({
          node: vertex(l.entry),
          label: "← " + l.relation,
          incoming: true,
        })),
      ],
    };
  }
  const jump = useRef(false);
  const note = useRef<HTMLElement>(null);
  const map = useRef<HTMLElement>(null);
  const { outgoing, incoming } = connections(list, current);
  const related = new Set([...outgoing, ...incoming].map((l) => l.entry));
  const filtered = list.filter((e) =>
    [e.title, e.kind, e.id, e.file, e.label, e.table, e.value, e.description, e.quote, e.statement]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const result = list.find((e) => e.kind === "PaperResult")!;
  useEffect(() => {
    updateClientRouteMetadata(claimsWorkbenchRouteMetadata());
    const restore = () => {
      setExplore(new URLSearchParams(location.search).has("graph"));
      setSelection(selection(records));
      setQuery("");
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [records]);
  useLayoutEffect(() => {
    note.current?.scrollTo(0, 0);
    if (jump.current) {
      note.current?.focus({ preventScroll: true });
      if (window.matchMedia("(max-width: 940px)").matches)
        note.current?.scrollIntoView({ behavior: "instant" });
      jump.current = false;
    }
  }, [list]);
  function navigate(id: string, nextTrace = trace, nextMatrix = matrix, focus = true) {
    const params = new URLSearchParams({ trace: nextTrace, node: id });
    if (nextMatrix) params.set("view", "matrix");
    history.pushState(null, "", "?" + params);
    setSelection(selection(records));
    setQuery("");
    jump.current = focus;
  }
  function links(title: string, items: Link[]) {
    return (
      <section>
        <h3>
          {title} <span>{items.length}</span>
        </h3>
        {!items.length && <p>No links in this selection.</p>}
        {items.map(({ entry, relation }) => (
          <div className="wb-link" key={entry.id + relation}>
            <small>
              L{entry.layer} · {relation}
            </small>
            <button onClick={() => navigate(entry.id)}>[[{entry.title}]]</button>
            <Fields base={base} entry={entry} />
            <Source commit={commit} entry={entry} />
          </div>
        ))}
      </section>
    );
  }
  return (
    <div className="landing-page ce-page wb">
      <header>
        <a href="/claims">
          <ArrowLeft size={16} /> Claims
        </a>
        <h1>Evidence workbench</h1>
        <a className="aw-launch" href="/claims/workbench">
          Search live claims ↗
        </a>
        <small className="wb-version">OnCo snapshot · {commit.slice(0, 9)}</small>
        <div className="wb-switch">
          {(["create-x", "pacific"] as const).map((t) => (
            <button
              key={t}
              aria-pressed={trace === t}
              onClick={() => navigate(defaults[t], t, matrix, false)}
            >
              {t.toUpperCase()}
            </button>
          ))}
        </div>
        <button
          className="wg-action"
          onClick={() => {
            if (explore) navigate(current.id, trace, matrix, false);
            setExplore(!explore);
          }}
        >
          {explore ? "Trace map" : "Expand graph"}
        </button>
        <PublicThemeControl />
      </header>
      {explore ? (
        <WorkbenchGraph key={current.id} root={vertex(current)}>
          <Fields base={base} entry={current} />
          <Source entry={current} commit={commit} expanded />
        </WorkbenchGraph>
      ) : (
        <main>
          <section className="wb-map" ref={map} aria-label="Trace records" tabIndex={-1}>
            <div className="wb-tools">
              <label>
                <Search size={16} />
                <input
                  type="search"
                  value={query}
                  placeholder="Find a record or file"
                  aria-label="Search this trace"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <div className="wb-switch">
                {[false, true].map((mode) => (
                  <button
                    key={String(mode)}
                    aria-pressed={matrix === mode}
                    onClick={() => navigate(current.id, trace, mode, false)}
                  >
                    {mode ? <Code size={15} /> : <GitBranch size={15} />}
                    {mode ? "Matrix" : "Map"}
                  </button>
                ))}
              </div>
            </div>
            {matrix && (
              <div className="wb-headings">
                <span>Type</span>
                <span>Record</span>
                <span>Convex</span>
                <span>Source file</span>
              </div>
            )}
            <div className={matrix ? "wb-matrix" : "wb-canvas"}>
              {!matrix && <Wires current={current} entries={filtered} />}
              {!filtered.length && (
                <p>
                  No matches in {trace.toUpperCase()}.{" "}
                  <button onClick={() => setQuery("")}>Clear search</button>
                </p>
              )}
              {layers.map((name, i) => {
                const nodes = filtered.filter((e) => e.layer === i + 1);
                return (
                  nodes.length > 0 && (
                    <section key={name}>
                      <h2>
                        <span>L{i + 1}</span>
                        {name}
                      </h2>
                      <div>
                        {nodes.map((e) => (
                          <button
                            key={e.id}
                            data-node={e.id}
                            aria-current={current === e ? "true" : undefined}
                            className={related.has(e) ? "wb-related" : ""}
                            onClick={() => navigate(e.id)}
                          >
                            <small>{e.kind}</small>
                            <strong>{e.title}</strong>
                            {matrix ? (
                              <>
                                <code>{e.table || "Source only"}</code>
                                <code>{filename(e)}</code>
                              </>
                            ) : (
                              <span>{e.label}</span>
                            )}
                          </button>
                        ))}
                      </div>
                    </section>
                  )
                );
              })}
            </div>
            <footer>
              Pinned graph · Selected links ·{" "}
              <a href={base + "packages/convex-mirror/src/explorer-sync.ts"}>Convex mappings ↗</a> ·{" "}
              {commit.slice(0, 9)}
            </footer>
          </section>
          <article ref={note} tabIndex={-1} aria-label="Selected record">
            <button
              className="wb-return"
              onClick={() => {
                map.current?.scrollIntoView({ behavior: "instant" });
                map.current?.focus({ preventScroll: true });
              }}
            >
              ↑ All layers
            </button>
            <div key={current.id + matrix}>
              <small>
                L{current.layer}　/　{current.kind}　·　{current.label}
              </small>
              <h2>{current.title}</h2>
              <p>{current.description}</p>
              <Fields base={base} entry={current} />
              {current.table && <MirrorPeek id={current.id} field={current.field} value={current.value} />}
              {current.statement && <blockquote>{current.statement}</blockquote>}
              <Source commit={commit} entry={current} expanded={matrix} />
              <details className="wb-quote" open={current.layer === 1 || current === result}>
                <summary>
                  <BookOpen size={16} /> {trace.toUpperCase()} ·{" "}
                  {trace === "pacific" ? "Full text" : "Abstract"} <span>Paper span</span>
                </summary>
                <blockquote>{result.quote}</blockquote>
                <button onClick={() => navigate(result.id)}>
                  {result.id} <ArrowUpRight size={14} />
                </button>
              </details>
              <div className="wb-links">
                {links("References", outgoing)}
                {links("Referenced by", incoming)}
              </div>
            </div>
          </article>
        </main>
      )}
    </div>
  );
}
