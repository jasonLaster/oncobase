import { useState } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpRight, Code2, Database, FileCode2, Search, X } from "lucide-react";
import { SourceCodeLines, type JsonValueRef } from "./claims-json-code";

export type LayerNum = 1 | 2 | 3 | 4 | 5;

const LAYER_META: Record<LayerNum, { short: string; name: string; tone: "teal" | "accent" | "violet" | "amber" | "rose" }> = {
  1: { short: "L1", name: "Ingestion", tone: "teal" },
  2: { short: "L2", name: "Evidence IR", tone: "accent" },
  3: { short: "L3", name: "Arg Graph", tone: "violet" },
  4: { short: "L4", name: "Kernel", tone: "amber" },
  5: { short: "L5", name: "Compiler", tone: "rose" },
};

const TRACE_SUBGRAPHS: Record<"create-x" | "pacific", readonly string[]> = {
  "create-x": [
    "paper-create-x-adjuvant-capecitabine-nejm-2017",
    "scripts/reasoning/check-results.ts",
    "src/data/paper-results-tnbc-residual-2026-12.json",
    "create-x-os-hr-tnbc",
    "src/lib/paper-result.ts",
    "src/data/reasoning/tnbc-residual/bindings.ts",
    "capecitabine-os-residual-tnbc-without-io",
    "capecitabine-effect-carries-over-after-io",
    "ratio-holds-after-io",
    "capecitabine-after-io-extrapolation-untested",
    "src/lib/reasoning/reasoner.ts",
    "src/lib/reasoning/transferability.ts",
    "src/data/compiled-tools/tnbc-after-chemotherapy.ts",
    "tnbc-after-chemotherapy",
    "src/lib/reasoning/decision-compiler.ts",
  ],
  pacific: [
    "paper-spigel-pacific-five-year-survival-jco-2022",
    "scripts/reasoning/verify-fulltext-spans.ts",
    "src/data/paper-results-lung.json",
    "wave9h-pacific-os-hr",
    "src/data/paper-results.ts",
    "src/data/reasoning/nsclc-stage3/inputs.ts",
    "wave9h-pacific-os-hr-claim",
    "siii-pacific",
    "siii-gem",
    "ild-checkpoint",
    "src/lib/reasoning/decision.ts",
    "src/lib/reasoning/patient-safety.ts",
    "src/lib/compiled-decision-tools.ts",
    "nsclc-stage3-decision",
    "src/lib/decision-tool-core.ts",
  ],
};

function layerOfNode(id: string, node: JsonValueRef): LayerNum {
  if (/decision-compiler|compiled-tools|compiled-decision-tools|decision-tool-core|safety-rules-compiled|tnbc-after-chemotherapy|nsclc-stage3-decision|dmmmd|mdodm|weakest-claim|strongest-argument/.test(id)) {
    return 5;
  }
  if (/reasoner\.ts|transferability\.ts|projection\.ts|patient-safety\.ts|lib\/reasoning\/decision\.ts|ild-checkpoint|priorIld|very-low|^low$|applies|undetermined|contested|effect-homogeneity|exploratory/.test(id)) {
    return 4;
  }
  if (/verify-fulltext|check-results|ingestion-pool|paper-create-x|paper-spigel|spikes\/|28564564|35108059|PMC9015199|10\.1056|^abstract$|^full-text$/.test(id)) {
    return 1;
  }
  if (/paper-result|bindings|cohort|create-x-os-hr|create-x-tnbc|create-x-itt|wave9h-pacific-os-hr$|wave9h-pacific-itt|siii-pacific-update|inputs\.ts|situation\.ts|argument-schema\.ts|assigned-treatment|randomization|not-stated|overall-survival|^capecitabine$|^durvalumab$/.test(id)) {
    return 2;
  }
  if (node.tone === "teal") return 1;
  if (node.tone === "accent") return 2;
  if (node.tone === "amber") return 4;
  if (node.tone === "rose" && !/defeater|foxc1|lee-lvi|subgroup-rates|extrapolation-untested/.test(id)) return 5;
  return 3;
}

function shortNodeLabel(id: string): string {
  const base = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id;
  return base.length > 21 ? `${base.slice(0, 19)}…` : base;
}

function incomingOf(activeId: string, valueRefs: Readonly<Record<string, JsonValueRef>>) {
  const res: { rel: string; nodeId: string }[] = [];
  for (const [otherId, other] of Object.entries(valueRefs)) {
    if (otherId === activeId || !other.edges) continue;
    for (const edge of other.edges) {
      if (edge.to === activeId) res.push({ rel: edge.rel, nodeId: otherId });
    }
  }
  return res;
}

function isInspectable(ref: JsonValueRef | undefined): boolean {
  return Boolean(ref && (ref.source || (ref.edges && ref.edges.length > 0)));
}

type GraphMode = "local" | "create-x" | "pacific";

function LayeredGraphCanvas({
  activeId,
  mode,
  valueRefs,
  onSelect,
}: {
  activeId: string;
  mode: GraphMode;
  valueRefs: Readonly<Record<string, JsonValueRef>>;
  onSelect: (id: string) => void;
}) {
  const activeNode = valueRefs[activeId];
  const outgoing = (activeNode?.edges ?? []).filter((e) => isInspectable(valueRefs[e.to]));
  const incoming = incomingOf(activeId, valueRefs).filter((e) => isInspectable(valueRefs[e.nodeId]));
  const neighborIds = new Set<string>([
    ...outgoing.map((e) => e.to),
    ...incoming.map((e) => e.nodeId),
  ]);

  const rawIds =
    mode === "local"
      ? [activeId, ...neighborIds]
      : [...new Set([...TRACE_SUBGRAPHS[mode], ...(TRACE_SUBGRAPHS[mode].includes(activeId) ? [] : [activeId])])];
  const nodeIds = rawIds.filter((id) => Boolean(valueRefs[id]));
  const nodeSet = new Set(nodeIds);

  const byLayer: Record<LayerNum, string[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  for (const id of nodeIds) {
    byLayer[layerOfNode(id, valueRefs[id])].push(id);
  }

  const width = 360;
  const rowH = 82;
  const height = rowH * 5 + 16;
  const pos = new Map<string, { x: number; y: number; layer: LayerNum }>();
  ([1, 2, 3, 4, 5] as const).forEach((layer) => {
    const ids = byLayer[layer];
    const y = (layer - 1) * rowH + 48;
    ids.forEach((id, idx) => {
      const usableW = width - 84;
      const step = usableW / (ids.length + 1);
      pos.set(id, { x: 64 + step * (idx + 1), y, layer });
    });
  });

  const edges: { from: string; to: string; rel: string; touchesActive: boolean }[] = [];
  const seen = new Set<string>();
  for (const id of nodeIds) {
    for (const e of valueRefs[id]?.edges ?? []) {
      if (!nodeSet.has(e.to)) continue;
      const key = `${id}->${e.to}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: id, to: e.to, rel: e.rel, touchesActive: id === activeId || e.to === activeId });
    }
  }

  return (
    <svg
      className="ca-obs-svg"
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label={`Layered representation graph centered on ${activeId}`}
    >
      {([1, 2, 3, 4, 5] as const).map((layer) => {
        const yTop = (layer - 1) * rowH + 8;
        const meta = LAYER_META[layer];
        const isCurrentLayer = activeNode ? layerOfNode(activeId, activeNode) === layer : false;
        return (
          <g key={layer} className="ca-obs-band" data-tone={meta.tone} data-active={isCurrentLayer || undefined}>
            <rect x={4} y={yTop} width={width - 8} height={rowH - 6} rx={8} />
            <text x={12} y={yTop + 17} className="ca-obs-band-code">
              {meta.short}
            </text>
            <text x={12} y={yTop + 31} className="ca-obs-band-name">
              {meta.name}
            </text>
          </g>
        );
      })}

      <g>
        {edges.map((edge) => {
          const a = pos.get(edge.from);
          const b = pos.get(edge.to);
          if (!a || !b) return null;
          const midY = (a.y + b.y) / 2;
          const dx = a.y === b.y ? 0 : (b.x - a.x) * 0.15;
          const d =
            a.y === b.y
              ? `M ${a.x} ${a.y} Q ${(a.x + b.x) / 2} ${a.y - 26} ${b.x} ${b.y}`
              : `M ${a.x} ${a.y} C ${a.x + dx} ${midY} ${b.x - dx} ${midY} ${b.x} ${b.y}`;
          return (
            <path
              key={`${edge.from}-${edge.to}`}
              d={d}
              className="ca-obs-edge"
              data-hot={edge.touchesActive || undefined}
            />
          );
        })}
      </g>

      <g>
        {nodeIds.map((id) => {
          const p = pos.get(id);
          const ref = valueRefs[id];
          if (!p || !ref) return null;
          const isCur = id === activeId;
          const isNear = isCur || neighborIds.has(id);
          const tone = LAYER_META[p.layer].tone;
          return (
            <g
              key={id}
              className="ca-obs-node"
              data-tone={tone}
              data-current={isCur || undefined}
              data-dim={!isNear || undefined}
              tabIndex={0}
              role="button"
              aria-label={`Jump to ${id} (${LAYER_META[p.layer].short} ${LAYER_META[p.layer].name})`}
              onClick={() => onSelect(id)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(id);
                }
              }}
            >
              {isCur && <circle cx={p.x} cy={p.y} r={13} className="ca-obs-ring" />}
              <circle cx={p.x} cy={p.y} r={isCur ? 8 : 6.5} className="ca-obs-dot" />
              <text x={p.x} y={p.y + 20} textAnchor="middle" className="ca-obs-label">
                {shortNodeLabel(id)}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function QuickSearch({
  valueRefs,
  onSelect,
}: {
  valueRefs: Readonly<Record<string, JsonValueRef>>;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matches = q
    ? Object.entries(valueRefs)
        .filter(([id, ref]) => isInspectable(ref) && `${id} ${ref.title} ${ref.kind} ${ref.source?.file ?? ""}`.toLowerCase().includes(q))
        .slice(0, 8)
    : [];

  return (
    <div className="ca-obs-search">
      <Search size={13} className="ca-obs-search-ic" aria-hidden="true" />
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Jump to [[node]] or config file…"
        aria-label="Search nodes and config files"
      />
      {matches.length > 0 && (
        <ul className="ca-obs-results" role="listbox" aria-label="Matching nodes">
          {matches.map(([id, ref]) => {
            const layer = layerOfNode(id, ref);
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    onSelect(id);
                  }}
                >
                  <span className="ca-obs-res-layer" data-tone={LAYER_META[layer].tone}>
                    {LAYER_META[layer].short}
                  </span>
                  <code>[[{id}]]</code>
                  <span>{ref.kind}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LayerElevator({
  activeId,
  activeLayer,
  neighbors,
  valueRefs,
  onSelect,
}: {
  activeId: string;
  activeLayer: LayerNum;
  neighbors: readonly { rel: string; nodeId: string; dir: "out" | "in" }[];
  valueRefs: Readonly<Record<string, JsonValueRef>>;
  onSelect: (id: string) => void;
}) {
  const downNodes = neighbors.filter((n) => valueRefs[n.nodeId] && layerOfNode(n.nodeId, valueRefs[n.nodeId]) < activeLayer);
  const upNodes = neighbors.filter((n) => valueRefs[n.nodeId] && layerOfNode(n.nodeId, valueRefs[n.nodeId]) > activeLayer);
  const downTarget = downNodes[0];
  const upTarget = upNodes[0];

  return (
    <div className="ca-obs-elevator" aria-label="Move up and down representation layers">
      <div className="ca-obs-rungs">
        {([1, 2, 3, 4, 5] as const).map((layer) => {
          const meta = LAYER_META[layer];
          const matchInLayer = neighbors.find((n) => valueRefs[n.nodeId] && layerOfNode(n.nodeId, valueRefs[n.nodeId]) === layer);
          return (
            <button
              key={layer}
              type="button"
              className="ca-obs-rung"
              data-tone={meta.tone}
              aria-current={layer === activeLayer ? "step" : undefined}
              disabled={layer !== activeLayer && !matchInLayer}
              title={
                layer === activeLayer
                  ? `Current layer: ${meta.short} ${meta.name}`
                  : matchInLayer
                    ? `Jump to ${meta.short} ${meta.name}: [[${matchInLayer.nodeId}]]`
                    : `No direct neighbor in ${meta.short} ${meta.name}`
              }
              onClick={() => {
                if (matchInLayer) onSelect(matchInLayer.nodeId);
              }}
            >
              <span>{meta.short}</span>
              <small>{meta.name}</small>
            </button>
          );
        })}
      </div>

      <div className="ca-obs-step-btns">
        {downTarget && (
          <button type="button" className="ca-obs-step-btn" onClick={() => onSelect(downTarget.nodeId)}>
            <ArrowDown size={13} aria-hidden="true" />
            <span>Down to {LAYER_META[layerOfNode(downTarget.nodeId, valueRefs[downTarget.nodeId])].short}:</span>
            <code>[[{shortNodeLabel(downTarget.nodeId)}]]</code>
          </button>
        )}
        {upTarget && (
          <button type="button" className="ca-obs-step-btn" onClick={() => onSelect(upTarget.nodeId)}>
            <ArrowUp size={13} aria-hidden="true" />
            <span>Up to {LAYER_META[layerOfNode(upTarget.nodeId, valueRefs[upTarget.nodeId])].short}:</span>
            <code>[[{shortNodeLabel(upTarget.nodeId)}]]</code>
          </button>
        )}
        {!downTarget && !upTarget && (
          <span className="ca-obs-step-empty">
            Viewing <code>[[{shortNodeLabel(activeId)}]]</code> — click any node on the graph canvas to move across layers.
          </span>
        )}
      </div>
    </div>
  );
}

type CombinedRow = {
  origin: "db" | "src";
  key: string;
  value: string;
};

function sourceRangeLabel(ref: JsonValueRef): string | undefined {
  if (!ref.source) return undefined;
  const end = ref.source.endLine ?? ref.source.startLine + ref.source.code.split("\n").length - 1;
  return `${ref.source.file}#L${ref.source.startLine}–L${end}`;
}

function combinedRowsForNode(ref: JsonValueRef, maxRows = 6): CombinedRow[] {
  const rows: CombinedRow[] = [];
  const seen = new Set<string>();
  const push = (origin: "db" | "src", key: string, value: string) => {
    const norm = key.toLowerCase();
    if (seen.has(norm) || !value) return;
    seen.add(norm);
    rows.push({ origin, key, value });
  };

  // DB / corpus fields first
  if (ref.db) {
    push("db", "Store", ref.db.store);
    for (const [k, v] of ref.db.rows) {
      if (rows.length < maxRows - 1) push("db", k, v);
    }
  }
  if (ref.fields) {
    for (const [k, v] of ref.fields) {
      if (rows.length < maxRows - 1) push("db", k, v);
    }
  }

  // Source code & config location
  const range = sourceRangeLabel(ref);
  if (range) {
    const shortRange = range.startsWith("src/data/reasoning/")
      ? range.slice("src/data/reasoning/".length)
      : range.startsWith("src/")
        ? range.slice("src/".length)
        : range;
    push("src", "Source", shortRange);
  }
  if (ref.source && rows.length < maxRows) {
    push("src", "Format", `${ref.source.lang.toUpperCase()} · ${ref.kind}`);
  }
  return rows.slice(0, maxRows);
}

function ObsidianRefCard({
  edge,
  target,
  valueRefs,
  onNavigate,
}: {
  edge: { rel: string; nodeId: string };
  target: JsonValueRef;
  valueRefs: Readonly<Record<string, JsonValueRef>>;
  onNavigate: (id: string) => void;
}) {
  const [peekOpen, setPeekOpen] = useState(false);
  const layer = layerOfNode(edge.nodeId, target);
  const meta = LAYER_META[layer];
  const rows = combinedRowsForNode(target, 5);
  const canOpen = isInspectable(target);

  return (
    <article className="ca-obs-card" data-tone={meta.tone}>
      <div className="ca-obs-card-top">
        <span className="ca-insp-rel">
          {meta.short} · {edge.rel}
        </span>
        <div className="ca-obs-card-actions">
          {target.source && (
            <button
              type="button"
              className="ca-obs-peek-btn"
              aria-expanded={peekOpen}
              onClick={() => setPeekOpen((v) => !v)}
            >
              <FileCode2 size={12} aria-hidden="true" />
              {peekOpen ? "Hide source" : "Peek source"}
            </button>
          )}
          <button
            type="button"
            className="ca-obs-open-btn"
            disabled={!canOpen}
            aria-label={`Open [[${edge.nodeId}]]`}
            onClick={() => onNavigate(edge.nodeId)}
          >
            Open
            <ArrowRight size={12} aria-hidden="true" />
          </button>
        </div>
      </div>

      <button
        type="button"
        className="ca-obs-card-title"
        disabled={!canOpen}
        onClick={() => onNavigate(edge.nodeId)}
      >
        <code>[[{edge.nodeId}]]</code>
        <span>{target.title}</span>
      </button>

      {rows.length > 0 && (
        <dl className="ca-obs-card-kv">
          {rows.map((row) => (
            <div key={`${row.origin}-${row.key}`} className="ca-obs-card-row">
              <dt>
                <span className="ca-obs-origin" data-origin={row.origin}>
                  {row.origin === "db" ? "DB" : "SRC"}
                </span>
                {row.key}
              </dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}

      {peekOpen && target.source && (
        <div className="ca-obs-card-code">
          <div className="ca-obs-card-code-head">
            <code>{sourceRangeLabel(target)}</code>
            <span>Pretty-printed</span>
          </div>
          <pre>
            <code>
              <SourceCodeLines
                source={target.source}
                activeId={edge.nodeId}
                valueRefs={valueRefs}
                onSelectRef={(id) => onNavigate(id)}
              />
            </code>
          </pre>
        </div>
      )}
    </article>
  );
}

/** Concept 4: Obsidian-style Layered Graph & [[Wiki-Link]] Explorer. */
export function ObsidianGraphExplorer({
  history,
  index,
  valueRefs,
  onNavigate,
  onJumpHistory,
  onClose,
}: {
  history: string[];
  index: number;
  valueRefs: Readonly<Record<string, JsonValueRef>>;
  onNavigate: (id: string) => void;
  onJumpHistory: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const activeId = history[index];
  const node = activeId ? valueRefs[activeId] : undefined;
  const [graphMode, setGraphMode] = useState<GraphMode>("local");
  if (!activeId || !node) return null;

  const activeLayer = layerOfNode(activeId, node);
  const meta = LAYER_META[activeLayer];
  const outgoing = (node.edges ?? [])
    .filter((e) => Boolean(valueRefs[e.to]))
    .map((e) => ({ rel: e.rel, nodeId: e.to, dir: "out" as const }));
  const incoming = incomingOf(activeId, valueRefs).map((e) => ({ ...e, dir: "in" as const }));
  const allNeighbors = [...outgoing, ...incoming];
  const combinedProps = combinedRowsForNode(node, 8);
  const rangeLabel = sourceRangeLabel(node);
  const external = /^https?:/.test(node.href);
  const crumbsStart = Math.max(0, index - 2);

  return (
    <>
      <div className="ca-insp-scrim" aria-hidden="true" onClick={onClose} />
      <aside
        className="ca-insp ca-insp-obsidian"
        aria-label={`Obsidian graph explorer: ${activeId}`}
        data-tone={meta.tone}
      >
        <div className="ca-insp-bar">
          <div className="ca-insp-nav">
            <button
              type="button"
              className="ca-insp-icon-btn"
              aria-label="Back in graph history"
              disabled={index <= 0}
              onClick={() => onJumpHistory(index - 1)}
            >
              <ArrowLeft size={15} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="ca-insp-icon-btn"
              aria-label="Forward in graph history"
              disabled={index >= history.length - 1}
              onClick={() => onJumpHistory(index + 1)}
            >
              <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>

          <ol className="ca-insp-crumbs" aria-label="Visited wiki-link trail">
            {history.slice(crumbsStart, index + 1).map((id, offset) => {
              const absIdx = crumbsStart + offset;
              return (
                <li key={`${absIdx}-${id}`}>
                  {offset > 0 && (
                    <span className="ca-insp-sep" aria-hidden="true">
                      ›
                    </span>
                  )}
                  {absIdx === index ? (
                    <span className="ca-insp-crumb-cur">[[{shortNodeLabel(id)}]]</span>
                  ) : (
                    <button type="button" className="ca-insp-crumb" onClick={() => onJumpHistory(absIdx)}>
                      [[{shortNodeLabel(id)}]]
                    </button>
                  )}
                </li>
              );
            })}
          </ol>

          <QuickSearch valueRefs={valueRefs} onSelect={onNavigate} />

          <button type="button" className="ca-insp-icon-btn" aria-label="Close inspector" onClick={onClose}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="ca-obs-workspace">
          <section className="ca-obs-graph-pane" aria-label="Visual layered graph">
            <div className="ca-obs-graph-head">
              <span className="ca-obs-kicker">Graph View</span>
              <div className="ca-obs-mode-sw" role="group" aria-label="Graph scope">
                <button type="button" aria-pressed={graphMode === "local"} onClick={() => setGraphMode("local")}>
                  Local
                </button>
                <button type="button" aria-pressed={graphMode === "create-x"} onClick={() => setGraphMode("create-x")}>
                  CREATE-X
                </button>
                <button type="button" aria-pressed={graphMode === "pacific"} onClick={() => setGraphMode("pacific")}>
                  PACIFIC
                </button>
              </div>
            </div>
            <LayeredGraphCanvas activeId={activeId} mode={graphMode} valueRefs={valueRefs} onSelect={onNavigate} />
          </section>

          <div className="ca-obs-note-pane">
            <LayerElevator
              activeId={activeId}
              activeLayer={activeLayer}
              neighbors={allNeighbors}
              valueRefs={valueRefs}
              onSelect={onNavigate}
            />

            <div className="ca-insp-head">
              <div className="ca-insp-head-top">
                <span className="ca-insp-kind">
                  {meta.short} · {meta.name} · {node.kind}
                </span>
                <a
                  className="ca-insp-gh"
                  href={node.href}
                  {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
                >
                  {external ? "Open on GitHub" : "Open doc"}
                  {external && <ArrowUpRight size={13} aria-hidden="true" />}
                </a>
              </div>
              <code className="ca-insp-id">{activeId}</code>
              <h3>{node.title}</h3>
              <p>{node.detail}</p>
            </div>

            {combinedProps.length > 0 && (
              <section className="ca-obs-props-wrap" aria-label="Combined DB and source properties">
                <div className="ca-obs-props-head">
                  <span>
                    <Database size={12} aria-hidden="true" /> Properties (DB + Source)
                  </span>
                </div>
                <dl className="ca-obs-props">
                  {combinedProps.map((row) => (
                    <div key={`${row.origin}-${row.key}`} className="ca-obs-prop">
                      <dt>
                        <span className="ca-obs-origin" data-origin={row.origin}>
                          {row.origin === "db" ? "DB" : "SRC"}
                        </span>
                        {row.key}
                      </dt>
                      <dd>{row.value}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            {node.source && rangeLabel && (
              <section className="ca-insp-src" aria-label="Transcluded OnCo mapping config source">
                <div className="ca-insp-src-head">
                  <span className="ca-insp-src-file">
                    <Code2 size={14} aria-hidden="true" />
                    <code>![[{rangeLabel}]]</code>
                  </span>
                  <span className="ca-insp-src-hint">Pretty-printed · click linked IDs</span>
                </div>
                <pre>
                  <code>
                    <SourceCodeLines
                      source={node.source}
                      activeId={activeId}
                      valueRefs={valueRefs}
                      onSelectRef={(id) => onNavigate(id)}
                    />
                  </code>
                </pre>
              </section>
            )}

            {outgoing.length > 0 && (
              <section className="ca-obs-links" aria-label="References (outgoing wiki-links)">
                <div className="ca-insp-edge-label">References · Outgoing [[Wiki-Links]] ({outgoing.length})</div>
                <div className="ca-obs-cards">
                  {outgoing.map((edge) => {
                    const target = valueRefs[edge.nodeId];
                    if (!target) return null;
                    return (
                      <ObsidianRefCard
                        key={`${edge.rel}-${edge.nodeId}`}
                        edge={edge}
                        target={target}
                        valueRefs={valueRefs}
                        onNavigate={onNavigate}
                      />
                    );
                  })}
                </div>
              </section>
            )}

            {incoming.length > 0 && (
              <section className="ca-obs-backlinks" aria-label="Referenced by (linked mentions)">
                <div className="ca-insp-edge-label">Referenced by · Backlinks ({incoming.length})</div>
                <div className="ca-obs-cards">
                  {incoming.map((edge) => {
                    const src = valueRefs[edge.nodeId];
                    if (!src) return null;
                    return (
                      <ObsidianRefCard
                        key={`${edge.rel}-${edge.nodeId}`}
                        edge={edge}
                        target={src}
                        valueRefs={valueRefs}
                        onNavigate={onNavigate}
                      />
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
