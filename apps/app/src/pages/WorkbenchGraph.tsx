import { decisionOptions } from "./workbench-fields";
import { useMemo, useCallback } from "react";
import { StudyOverview } from "./StudyOverview";
import { useEffect, useRef, useState, useLayoutEffect, type ReactNode } from "react";
import { Inspector, DecisionOverview } from "./WorkbenchInspector";

export type Vertex = {
  key: string;
  name: string;
  subtitle?: string;
  kind: string;
  level: number;
  data: unknown;
  url?: string;
  load?: (signal: AbortSignal, describe: (data: unknown) => void) => Promise<Branch[]>;
};
export type Branch = { label: string; node: Vertex; incoming?: boolean };
type Tree = {
  parent?: Vertex;
  node: Vertex;
  label: string;
  path: string;
  cycle: boolean;
  children: Tree[];
};
type Expansion = Branch[] | "loading" | "error";

function Overview({
  tree,
  select,
  selected,
  layers,
}: {
  layers: string;
  tree: Tree;
  select: (v: Tree) => void;
  selected: string;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ d: string; hot: boolean }[]>([]);
  const { groups, positions, pairs } = useMemo(() => {
    const nodes = new Map<string, Tree>(),
      pairs: [string, string][] = [];
    function walk(t: Tree) {
      if (!nodes.has(t.node.key)) nodes.set(t.node.key, t);
      for (const child of t.children) {
        pairs.push([t.node.key, child.node.key]);
        walk(child);
      }
    }
    walk(tree);
    const rows = [
      [1, "Trials", (n: Vertex) => n.kind.toLowerCase() === "trial"],
      [1, "Papers & entities", (n: Vertex) => n.level === 1 && n.kind.toLowerCase() !== "trial"],
      [2, "Evidence", (n: Vertex) => n.level === 2],
      [3, "Claims & arguments", (n: Vertex) => n.level === 3 && !/^decision[ -]?model$/i.test(n.kind)],
      [3, "Decision models", (n: Vertex) => n.level === 3 && /^decision[ -]?model$/i.test(n.kind)],
      [4, "Reasoning", (n: Vertex) => n.level === 4],
      [5, "Compiler", (n: Vertex) => n.level === 5],
    ] as const;
    const groups = rows
      .map(([level, title, matches]) => ({
        level,
        title,
        items: [...nodes.values()].filter((t) => matches(t.node)),
      }))
      .filter(
        (g) =>
          (g.level < 4 || layers.includes(String(g.level))) &&
          (g.items.length ||
            (tree.path !== "local" && g.title !== "Trials" && g.title !== "Decision models")),
      );
    const positions = new Map(groups.flatMap((g, i) => g.items.map((t) => [t.node.key, i] as const)));
    return { groups, positions, pairs };
  }, [tree, layers]);
  useLayoutEffect(() => {
    const el = canvas.current!;
    function draw() {
      const box = el.getBoundingClientRect();
      const bounds = new Map(
        Array.from(el.querySelectorAll<HTMLElement>("[data-point]"), (b) => [
          b.dataset.point,
          b.getBoundingClientRect(),
        ]),
      );
      setLines(
        pairs.flatMap(([a, b]) => {
          const p = bounds.get(a),
            q = bounds.get(b);
          if (!p || !q) return [];
          const x = p.left - box.left + p.width / 2,
            u = q.left - box.left + q.width / 2;
          const y = p.top - box.top + p.height / 2,
            v = q.top - box.top + q.height / 2;
          // A long edge must bypass intervening layers or it looks like a false dependency.
          if (Math.abs(positions.get(a)! - positions.get(b)!) > 1) {
            const sign = Math.sign(v - y);
            const lane = box.width + 9,
              start = y + sign * (p.height / 2 + 16),
              end = v - sign * (q.height / 2 + 16);
            return [
              {
                hot: a === selected || b === selected,
                d: `M${x} ${y} Q${x} ${start} ${x + 20} ${start} H${lane - 10} Q${lane} ${start} ${lane} ${start + sign * 12} V${end - sign * 12} Q${lane} ${end} ${lane - 10} ${end} H${u + 20} Q${u} ${end} ${u} ${v}`,
              },
            ];
          }
          const mid = Math.abs(y - v) < 4 ? y - p.height - 6 : (y + v) / 2;
          return [
            {
              hot: a === selected || b === selected,
              d: `M${x} ${y} C${x} ${mid}, ${u} ${mid}, ${u} ${v}`,
            },
          ];
        }),
      );
    }
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    draw();
    return () => ro.disconnect();
  }, [pairs, positions, selected]);
  return (
    <div className="wg-overview" ref={canvas}>
      <svg aria-hidden="true">
        {lines.map(({ d, hot }, i) => (
          <path key={i} d={d} className={hot ? "hot" : ""} />
        ))}
      </svg>
      {groups.map(({ level, title, items: group }) => {
        return (
          <section key={title}>
            <h3>
              L{level} · {title}
              <span>{group.length}</span>
            </h3>
            <div>
              {group.map((t) => (
                <button
                  key={t.node.key}
                  title={t.node.name + " · " + t.node.key}
                  data-point={t.node.key}
                  onClick={() => select(t)}
                  aria-pressed={selected === t.node.key}
                >
                  <small>{t.node.kind}</small>
                  <span className="wg-title">{t.node.name}</span>
                  {t.node.subtitle && <span className="wg-subtitle">{t.node.subtitle}</span>}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function readState(rootKey: string, hasMatrix: boolean) {
  const p = new URLSearchParams(location.search);
  return {
    mode:
      hasMatrix && p.get("view") === "matrix"
        ? "Matrix"
        : p.get("view") === "overview"
          ? "Overview"
          : "Graph",
    layers: p.get("layers") ?? "",
    filter: p.get("filter") ?? "",
    focus: p.get("focus") || rootKey,
    opened: new Set([...p.getAll("open"), ...(p.has("closed") ? [] : [rootKey])]),
    limits: Object.fromEntries(
      p.getAll("more").flatMap((pair) => {
        const [count, ...key] = pair.split(":");
        return Number.isSafeInteger(+count) && +count > 12 ? [[key.join(":"), +count]] : [];
      }),
    ) as Record<string, number>,
    json: p.get("panel") === "json",
    all: p.get("scope") === "all",
    option: p.get("option") ?? "",
  };
}

type GraphProps = {
  summary?: (branches: Branch[]) => ReactNode;
  root: Vertex;
  children?: ReactNode;
  matrix?: ReactNode | ((focus: string, go: (n: Vertex, parent?: Vertex) => void) => ReactNode);
};
function useGraph({ root, matrix }: GraphProps) {
  const rootKey = root.key;
  const hasMatrix = Boolean(matrix);
  const [initial] = useState(() => readState(rootKey, hasMatrix));
  const [mode, setMode] = useState(initial.mode);
  const [layers, setLayers] = useState(initial.layers);
  const [opened, setOpened] = useState(initial.opened);
  const [cache, update] = useState(new Map<string, Expansion>());
  const [details, describe] = useState(new Map<string, unknown>());
  const [requested, setFocus] = useState(initial.focus);
  const [limits, limit] = useState(initial.limits);
  const [filter, search] = useState(initial.filter);
  const [json, switchView] = useState(initial.json);
  const [all, showAll] = useState(initial.all);
  const [option, setOption] = useState(initial.option);
  const push = useRef(false);
  useEffect(() => {
    function restore() {
      const state = readState(rootKey, hasMatrix);
      push.current = false;
      setMode(state.mode);
      setLayers(state.layers);
      setOpened(state.opened);
      setFocus(state.focus);
      limit(state.limits);
      search(state.filter);
      switchView(state.json);
      showAll(state.all);
      setOption(state.option);
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [rootKey, hasMatrix]);
  const [copiedUrl, setCopiedUrl] = useState("");
  const abort = useRef<AbortController | null>(null);
  function choose(node: Vertex) {
    if (node.key !== focus) {
      push.current = true;
      switchView(false);
      setOption("");
    }
    setFocus(node.key);
  }
  function expand(node: Vertex) {
    if (node.load) setOpened((s) => new Set(s).add(node.key));
    load(node);
  }
  const load = useCallback(
    (node: Vertex) => {
      if (!node.load) return;
      if (cache.has(node.key) && cache.get(node.key) !== "error") return;
      const signal = abort.current?.signal;
      if (!signal || signal.aborted) return;
      const write = (value: Expansion) => {
        if (!signal.aborted) update((s) => new Map(s).set(node.key, value));
      };
      write("loading");
      node
        .load(signal, (data) => {
          if (!signal.aborted) describe((prev) => new Map(prev).set(node.key, data));
        })
        .then(write)
        .catch(() => write("error"));
    },
    [cache],
  );
  useEffect(() => {
    const ctrl = new AbortController();
    abort.current = ctrl;
    // Requests are started below, only for nodes reached through real links.
    return () => ctrl.abort();
  }, [root.key]);
  function toggle(n: Vertex) {
    if (opened.has(n.key) && cache.get(n.key) !== "error")
      setOpened((s) => {
        const next = new Set(s);
        next.delete(n.key);
        return next;
      });
    else expand(n);
  }
  const { reachable, tree, branches, page } = useMemo(() => {
    const visible = (n: Vertex) => n.level < 4 || layers.includes(String(n.level)) || n.key === root.key;
    const reachable = new Map<string, Vertex>();
    function branches(n: Vertex) {
      const entries = cache.get(n.key);
      return Array.isArray(entries) ? entries.filter((b) => visible(b.node)) : [];
    }
    function page(n: Vertex) {
      const links = branches(n);
      // Enabling an output layer should never push an already visible evidence branch off the page.
      return [
        ...links.filter((b) => b.node.level < 4).slice(0, limits[n.key] ?? 12),
        ...links.filter((b) => b.node.level >= 4),
      ];
    }
    const seen = new Set<string>();
    function visit(node: Vertex, path: string, label: string): Tree {
      if (!reachable.has(node.key)) reachable.set(node.key, node);
      const cycle = seen.has(node.key),
        value = cache.get(node.key);
      if (opened.has(node.key)) seen.add(node.key);
      const children =
        !cycle && opened.has(node.key) && Array.isArray(value)
          ? page(node).map((b, i) => visit(b.node, path + "." + i, b.label))
          : [];
      return { node, path, cycle, label, children };
    }
    const tree = visit(root, "0", "Focus");
    return { reachable, tree, branches, page };
  }, [root, layers, cache, opened, limits]);
  const selected = reachable.get(requested) ?? root;
  const restoring =
    selected.key !== requested &&
    [...reachable.values()].some(
      (n) => opened.has(n.key) && n.load && (!cache.has(n.key) || cache.get(n.key) === "loading"),
    );
  const focus = restoring ? requested : selected.key;
  useLayoutEffect(() => {
    const url = new URL(location.href),
      p = url.searchParams;
    for (const k of [
      "open",
      "closed",
      "focus",
      "more",
      "layers",
      "filter",
      "view",
      "panel",
      "scope",
      "option",
    ])
      p.delete(k);
    if (json) p.set("panel", "json");
    if (all) p.set("scope", "all");
    if (option) p.set("option", option);
    if (push.current) p.delete("result");
    if (p.has("trace")) p.set("graph", "1");
    if (mode !== "Graph") p.set("view", mode.toLowerCase());
    if (layers) p.set("layers", layers);
    if (filter) p.set("filter", filter);
    if (!opened.has(root.key)) p.set("closed", "1");
    for (const key of opened) if (key !== root.key) p.append("open", key);
    if (focus !== root.key) p.set("focus", focus);
    for (const [key, count] of Object.entries(limits)) p.append("more", count + ":" + key);
    if (url.href !== location.href) {
      if (push.current) history.pushState(history.state, "", url);
      else history.replaceState(history.state, "", url);
    }
    push.current = false;
  }, [mode, opened, focus, layers, limits, filter, root.key, json, all, option]);
  async function share() {
    try {
      await navigator.clipboard.writeText(location.href);
      setCopiedUrl(location.href);
    } catch {
      window.prompt("Copy this view", location.href);
    }
  }
  const selectedRoot = selected.key === root.key;
  const inspector = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    inspector.current?.scrollTo(0, 0);
  }, [focus, json]);
  function follow(n: Vertex, parent = selected) {
    if (!opened.has(root.key)) expand(root);
    if (!opened.has(parent.key)) expand(parent);
    const offset = branches(parent)
      .filter((b) => b.node.level < 4)
      .findIndex((b) => b.node.key === n.key);
    if (offset >= (limits[parent.key] ?? 12)) limit((s) => ({ ...s, [parent.key]: offset + 1 }));
    choose(n);
    expand(n);
  }
  function select(t: Tree) {
    choose(t.node);
    expand(t.node);
    inspector.current?.scrollTo(0, 0);
  }
  const value = cache.get(selected.key);
  const data = details.get(selected.key) ?? selected.data;
  const links = Array.isArray(value) ? value : [];
  const decision = decisionOptions(data).length > 0;
  const sourcePaper = selected.key.startsWith("result:")
    ? links.find((b) => b.node.kind.toLowerCase() === "paper")?.node
    : undefined;
  const study =
    (selected.key.startsWith("entity:") && ["paper", "trial"].includes(selected.kind.toLowerCase())) ||
    !!sourcePaper;
  const canFocus = decision || study || reachable.size > 16;
  const local = !all && canFocus;
  // Fetch one hop beyond expanded results so a visible paper can show its trial
  // and result count. Reading a paper does not expand its branch or change history.
  const visiblePapers = useMemo(() => {
    const visiblePapers = new Map<string, Vertex>();
    if (sourcePaper) visiblePapers.set(sourcePaper.key, sourcePaper);
    if (selected.level === 3 && !decision)
      for (const { node: r } of page(selected)) {
        if (r.kind === "Result" && opened.has(r.key))
          for (const { node: p } of page(r)) {
            if (p.kind.toLowerCase() === "paper") visiblePapers.set(p.key, p);
          }
      }
    return visiblePapers;
  }, [sourcePaper, selected, decision, page, opened]);
  // Replay only reachable links, including the paper context for the overview.
  useEffect(() => {
    const pending = new Map<string, Vertex>();
    for (const node of reachable.values()) {
      if (opened.has(node.key) || focus === node.key) pending.set(node.key, node);
    }
    if (mode === "Overview" && !all)
      for (const paper of visiblePapers.values()) pending.set(paper.key, paper);
    for (const node of pending.values()) if (!cache.has(node.key)) load(node);
  }, [reachable, visiblePapers, opened, focus, mode, all, cache, load]);
  function visiblePaper(p: Branch, path: string): Tree {
    const links = branches(p.node);
    const count = links.filter((b) => b.node.kind === "Result").length;
    return {
      ...p,
      path,
      cycle: false,
      node: count
        ? {
            ...p.node,
            subtitle: count + " paper result" + (count === 1 ? "" : "s") + " →",
          }
        : p.node,
      children: links
        .filter((b) => b.node.kind.toLowerCase() === "trial")
        .map((b, i) => ({
          ...b,
          path: path + "." + i,
          parent: p.node,
          cycle: false,
          children: [],
        })),
    };
  }
  const neighborhood: Tree = {
    node: selected,
    label: "Focus",
    cycle: false,
    path: "local",
    children: page(selected).map((b, i) => ({
      ...b,
      path: String(i),
      cycle: false,
      children:
        b.node.kind === "Result" && selected.level === 3 && opened.has(b.node.key)
          ? page(b.node)
              .filter((c) => c.node.level === 1)
              .map((c, j) => visiblePaper(c, i + "." + j))
          : [],
    })),
  };

  // A small graph also shows the trial row when its paper is visible.
  function annotate(t: Tree): Tree {
    if (
      t.node.kind.toLowerCase() === "paper" &&
      visiblePapers.has(t.node.key) &&
      !t.cycle &&
      !opened.has(t.node.key)
    ) {
      return visiblePaper(t, t.path);
    }
    return { ...t, children: t.children.map(annotate) };
  }
  function more(n: Vertex) {
    const data = branches(n).filter((b) => b.node.level < 4),
      count = limits[n.key] ?? 12;
    return (
      Array.isArray(data) &&
      data.length > count && (
        <button className="wg-more" onClick={() => limit((s) => ({ ...s, [n.key]: count + 24 }))}>
          Show more · {data.length - count} remaining
        </button>
      )
    );
  }
  function branch(t: Tree, depth = 0): ReactNode {
    const { node: n } = t,
      active = n.key === selected.key,
      open = opened.has(n.key),
      data = cache.get(n.key);
    const kids = t.children.map((c) => branch(c, depth + 1)).filter(Boolean);
    if (
      depth &&
      filter &&
      !kids.length &&
      ![n.name, n.subtitle, n.kind, n.key, t.label].join(" ").toLowerCase().includes(filter.toLowerCase())
    )
      return null;
    return (
      <li key={t.path}>
        <div className={"wg-row" + (active ? " selected" : "")} data-level={n.level}>
          <button
            className="wg-name"
            title={n.name + " · " + n.key}
            onClick={() => select(t)}
            aria-current={active ? "true" : undefined}
          >
            <small>
              L{n.level}　{n.kind}
            </small>
            <strong>{n.name}</strong>
            {n.subtitle && <span className="wg-subtitle">{n.subtitle}</span>}
          </button>
          <span className={t.label === "disputes" ? "disputes" : ""}>{t.label}</span>
          {t.cycle ? (
            <small>↩</small>
          ) : n.load ? (
            <button
              className="wg-expand"
              aria-label={(open ? "Collapse " : "Expand ") + n.name}
              aria-expanded={open}
              onClick={() => toggle(n)}
            >
              {data === "error" ? "↻" : open ? "−" : "+"}
            </button>
          ) : (
            <small>•</small>
          )}
        </div>
        {!t.cycle && open && (
          <ul>
            {data === "loading" ? (
              <li>Loading…</li>
            ) : data === "error" ? (
              <li>Could not load. Select ↻ to retry.</li>
            ) : Array.isArray(data) && !branches(n).length ? (
              <li>{data.length ? "See reasoning or compiler in the inspector" : "No further links"}</li>
            ) : (
              kids
            )}
            {more(n) && <li>{more(n)}</li>}
          </ul>
        )}
      </li>
    );
  }
  const reset = () => {
    setOpened(new Set([root.key]));
    choose(root);
    search("");
    limit({});
    setOption("");
    showAll(false);
    switchView(false);
  };
  return {
    mode,
    setMode,
    reset,
    share,
    copiedUrl,
    local,
    decision,
    study,
    layers,
    setLayers,
    restoring,
    focus,
    follow,
    canFocus,
    showAll,
    all,
    sourcePaper,
    selected,
    cache,
    details,
    expand,
    data,
    links,
    option,
    push,
    setOption,
    neighborhood,
    visiblePapers,
    annotate,
    tree,
    select,
    more,
    filter,
    search,
    branch,
    inspector,
    selectedRoot,
    choose,
    json,
    switchView,
    value,
  };
}
export function WorkbenchGraph(props: GraphProps) {
  const { root, matrix, summary, children } = props;
  const graph = useGraph(props);
  const {
    restoring,
    follow,
    selected,
    expand,
    data,
    links,
    option,
    inspector,
    selectedRoot,
    choose,
    json,
    switchView,
    value,
  } = graph;
  return (
    <main className="wg">
      <section className="wg-panel">
        <GraphToolbar graph={graph} hasMatrix={!!matrix} />
        <GraphPanel graph={graph} root={root} matrix={matrix} />
      </section>
      <article ref={inspector} aria-label="Node inspector">
        {restoring ? (
          <p>Opening linked record…</p>
        ) : (
          <>
            {!selectedRoot && (
              <div className="wg-inspector">
                <button onClick={() => choose(root)}>
                  ← Starting {root.key.startsWith("claim:") ? "claim" : "record"}
                </button>
                {selected.url && <a href={selected.url}>Open record ↗</a>}
              </div>
            )}
            <Inspector
              key={selected.key + ":" + option}
              root={root}
              option={option}
              node={selected}
              data={data}
              links={links}
              follow={follow}
              json={json}
              switchView={switchView}
              status={
                value === "error" ? (
                  <button onClick={() => expand(selected)}>Retry connections</button>
                ) : selected.load && !Array.isArray(value) ? (
                  <p>Loading connections…</p>
                ) : null
              }
            >
              {selectedRoot ? children : summary?.(links)}
            </Inspector>
          </>
        )}
      </article>
    </main>
  );
}

type GraphState = ReturnType<typeof useGraph>;
function GraphToolbar({ graph, hasMatrix }: { graph: GraphState; hasMatrix: boolean }) {
  const { mode, setMode, reset, share, copiedUrl, local, decision, study, layers, setLayers } = graph;
  return (
    <>
      {" "}
      <div className="wg-tools">
        <div className="wb-switch">
          {["Graph", "Overview", ...(hasMatrix ? ["Matrix"] : [])].map((m) => (
            <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m}
            </button>
          ))}
        </div>
        <div className="wg-actions">
          <button onClick={reset}>Reset</button>
          <button className="wg-share" onClick={share}>
            {copiedUrl === location.href ? "Copied ✓" : "Copy link"}
          </button>
        </div>
      </div>
      {mode !== "Matrix" && !(mode === "Overview" && local && (decision || study)) && (
        <div className="wg-layers">
          <span>Show on graph</span>
          {["4", "5"].map((id) => (
            <button
              key={id}
              aria-pressed={layers.includes(id)}
              onClick={() =>
                setLayers((prev) =>
                  prev.includes(id) ? prev.replace(id, "") : [...prev, id].sort().join(""),
                )
              }
            >
              {layers.includes(id) ? "✓" : "+"} {id === "4" ? "Reasoning" : "Compiler"}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
function GraphPanel({
  graph,
  root,
  matrix,
}: {
  graph: GraphState;
  root: Vertex;
  matrix: GraphProps["matrix"];
}) {
  const { mode, restoring, focus, follow, filter, search, branch, tree } = graph;
  if (restoring) return <p>Restoring branches…</p>;
  if (mode === "Matrix") return typeof matrix === "function" ? matrix(focus, follow) : matrix;
  if (mode === "Overview") return <GraphOverview graph={graph} root={root} />;
  return (
    <>
      <input
        type="search"
        aria-label="Filter visible nodes"
        placeholder="Filter visible nodes"
        value={filter}
        onChange={(e) => search(e.target.value)}
      />
      <ul className="wg-tree">{branch(tree)}</ul>
    </>
  );
}
function GraphOverview({ graph, root }: { graph: GraphState; root: Vertex }) {
  const {
    local,
    decision,
    study,
    layers,
    follow,
    canFocus,
    showAll,
    all,
    sourcePaper,
    selected,
    cache,
    details,
    expand,
    data,
    links,
    option,
    push,
    setOption,
    neighborhood,
    visiblePapers,
    annotate,
    tree,
    select,
    more,
  } = graph;
  function content() {
    if (local && study)
      return (
        <StudyOverview
          node={sourcePaper ?? selected}
          selected={selected}
          cache={cache}
          details={details}
          follow={follow}
          retry={expand}
        />
      );

    if (local && decision)
      return (
        <DecisionOverview
          root={root}
          data={data}
          links={links}
          follow={follow}
          option={option}
          selectOption={(id) => {
            push.current = true;
            setOption(id);
          }}
        />
      );

    return (
      <>
        <Overview
          layers={layers + root.level}
          tree={local ? neighborhood : !all && visiblePapers.size ? annotate(tree) : tree}
          selected={selected.key}
          select={(t) => (t.parent ? follow(t.node, t.parent) : local ? follow(t.node) : select(t))}
        />
        {more(selected)}
        <div className="wg-caption">Visible connections · Select a node to expand it</div>
      </>
    );
  }
  return (
    <>
      {canFocus && (
        <div className="wi-scope">
          <span>{local ? "Focused overview" : "All expanded branches"}</span>
          <button onClick={() => showAll(!all)}>{local ? "Show all branches" : "Focus selection"}</button>
        </div>
      )}
      {content()}
    </>
  );
}
