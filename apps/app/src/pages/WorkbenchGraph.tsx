import { useEffect, useRef, useState, useLayoutEffect, type ReactNode } from "react";
import { WorkbenchJson } from "./WorkbenchJson";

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
export type Branch = { label: string; node: Vertex };
type Tree = { node: Vertex; label: string; path: string; cycle: boolean; children: Tree[] };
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
          if (Math.abs(nodes.get(a)!.node.level - nodes.get(b)!.node.level) > 1) {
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
            { hot: a === selected || b === selected, d: `M${x} ${y} C${x} ${mid}, ${u} ${mid}, ${u} ${v}` },
          ];
        }),
      );
    }
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    draw();
    return () => ro.disconnect();
  }, [tree, selected]);
  return (
    <div className="wg-overview" ref={canvas}>
      <svg aria-hidden="true">
        {lines.map(({ d, hot }, i) => (
          <path key={i} d={d} className={hot ? "hot" : ""} />
        ))}
      </svg>
      {["Papers & entities", "Evidence", "Argument graph", "Reasoning", "Compiler"].map((title, i) => {
        if (i >= 3 && !layers.includes(String(i + 1))) return null;
        const group = [...nodes.values()].filter((t) => t.node.level === i + 1);
        return (
          <section key={i}>
            <h3>
              L{i + 1} · {title}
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

export function WorkbenchGraph({
  root,
  children,
  matrix,
  summary,
}: {
  summary?: (branches: Branch[]) => ReactNode;
  root: Vertex;
  children: ReactNode;
  matrix?: ReactNode;
}) {
  const [mode, setMode] = useState(
    matrix && new URLSearchParams(location.search).get("view") === "matrix"
      ? "Matrix"
      : new URLSearchParams(location.search).get("view") === "overview"
        ? "Overview"
        : "Graph",
  );
  const [initial] = useState(() => new URLSearchParams(location.search));
  const [layers, setLayers] = useState(() => initial.get("layers") ?? "");
  const [opened, setOpened] = useState(
    () => new Set([...initial.getAll("open"), ...(initial.has("closed") ? [] : [root.key])]),
  );
  const [cache, update] = useState(new Map<string, Expansion>());
  const [details, describe] = useState(new Map<string, unknown>());
  const [focus, setFocus] = useState(() => initial.get("focus") || root.key);
  const [limits, limit] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      initial.getAll("more").flatMap((pair) => {
        const [count, ...key] = pair.split(":");
        return Number.isSafeInteger(+count) && +count > 12 ? [[key.join(":"), +count]] : [];
      }),
    ),
  );
  const [filter, search] = useState(() => initial.get("filter") ?? "");
  const [copiedUrl, setCopiedUrl] = useState("");
  const abort = useRef(new AbortController());
  const visible = (n: Vertex) => n.level < 4 || layers.includes(String(n.level)) || n.key === root.key;
  function choose(node: Vertex) {
    setFocus(node.key);
  }
  function expand(node: Vertex) {
    if (node.load) setOpened((s) => new Set(s).add(node.key));
    load(node);
  }
  function load(node: Vertex) {
    if (!node.load) return;
    if (cache.has(node.key) && cache.get(node.key) !== "error") return;
    const signal = abort.current.signal;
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
  }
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
  const selected = reachable.get(focus) ?? root;
  // Replay the URL progressively as each parent resolves. Never query arbitrary keys from a link.
  useEffect(() => {
    for (const node of reachable.values()) {
      if ((opened.has(node.key) || focus === node.key) && !cache.has(node.key)) load(node);
    }
    if (
      !reachable.has(focus) &&
      ![...reachable.values()].some(
        (n) => opened.has(n.key) && n.load && (!cache.has(n.key) || cache.get(n.key) === "loading"),
      )
    )
      choose(root);
  }, [cache, opened, focus, layers, limits]);
  useLayoutEffect(() => {
    const url = new URL(location.href),
      p = url.searchParams;
    for (const k of ["open", "closed", "focus", "more", "layers", "filter", "view"]) p.delete(k);
    if (p.has("trace")) p.set("graph", "1");
    if (mode !== "Graph") p.set("view", mode.toLowerCase());
    if (layers) p.set("layers", layers);
    if (filter) p.set("filter", filter);
    if (!opened.has(root.key)) p.set("closed", "1");
    for (const key of opened) if (key !== root.key) p.append("open", key);
    if (focus !== root.key) p.set("focus", focus);
    for (const [key, count] of Object.entries(limits)) p.append("more", count + ":" + key);
    if (url.href !== location.href) {
      history.replaceState(history.state, "", url);
      setCopiedUrl("");
    }
  }, [mode, opened, focus, layers, limits, filter, root.key]);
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
  function select(t: Tree) {
    choose(t.node);
    expand(t.node);
    inspector.current?.scrollTo(0, 0);
  }
  const value = cache.get(selected.key);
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
  };
  return (
    <main className="wg">
      <section className="wg-panel">
        <div className="wg-tools">
          <div className="wb-switch">
            {["Graph", "Overview", ...(matrix ? ["Matrix"] : [])].map((m) => (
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
        {mode !== "Matrix" && (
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
        {mode === "Matrix" ? (
          matrix
        ) : mode === "Overview" ? (
          <>
            <Overview layers={layers + root.level} tree={tree} selected={selected.key} select={select} />
            {more(selected)}
            <div className="wg-caption">Visible connections · Select a node to expand it</div>
          </>
        ) : (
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
        )}
      </section>
      <article ref={inspector} aria-label="Node inspector">
        <div className="wg-inspector" title={root.key}>
          {selectedRoot ? (
            <small>
              Selected · L{root.level} · {root.kind}
            </small>
          ) : (
            <>
              <button onClick={() => choose(root)}>← Focus record</button>
              {selected.url && <a href={selected.url}>Open record ↗</a>}
            </>
          )}
        </div>
        {selectedRoot ? (
          children
        ) : (
          <div key={selected.key}>
            <small>
              L{selected.level} · {selected.kind}
            </small>
            <h2>{selected.name}</h2>
            <code className="wg-ref">{selected.key}</code>
            {selected.load && (
              <button className="wg-action" onClick={() => toggle(selected)}>
                {opened.has(selected.key) ? "Collapse" : "Expand"} connections
              </button>
            )}
            {Array.isArray(value) && summary?.(value)}
            <WorkbenchJson data={details.get(selected.key) ?? selected.data} />
            {value === "loading" ? (
              "Loading connections…"
            ) : value === "error" ? (
              <button onClick={() => expand(selected)}>Retry connections</button>
            ) : (
              Array.isArray(value) && (
                <>
                  <h3>Connections · {branches(selected).length}</h3>
                  {page(selected).map((b, i) => (
                    <button
                      key={i}
                      className="wg-follow"
                      onClick={() => {
                        if (!opened.has(selected.key)) expand(selected);
                        choose(b.node);
                        expand(b.node);
                        inspector.current?.scrollTo(0, 0);
                      }}
                    >
                      <small>
                        {b.label} · {b.node.kind}
                      </small>
                      {b.node.name} →
                    </button>
                  ))}
                  {more(selected)}
                </>
              )
            )}
          </div>
        )}
      </article>
    </main>
  );
}
