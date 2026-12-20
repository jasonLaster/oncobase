import { decisionOptions } from "./workbench-fields";
import { readable, claimTitle, resultLabel } from "./workbench-labels";
import { WorkbenchGraph, type Vertex, type Branch } from "./WorkbenchGraph";
import { WorkbenchJson } from "./WorkbenchJson";
import { useWorkbenchRead } from "./use-workbench-read";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { PublicThemeControl } from "../PublicThemeControl";
import edition from "./workbench-data/edition.json";
const { commit } = edition;
import { updateClientRouteMetadata } from "../document-title";
import { claimsWorkbenchRouteMetadata } from "../marketing-route-metadata";

type Evidence = {
  resultId: string;
  key: string;
  rev: string;
  direction: string;
  inference: string;
  pmid?: string;
  paperTitle?: string;
  quoteLabel?: string;
  quoteText?: string;
  overlapNote?: string;
  body?: {
    cohort?: string;
    endpoint?: string;
    subgroup?: { definition?: string };
    estimate?: number;
    measure?: string;
    population?: string;
    source?: { text?: string };
    confidenceInterval?: { lower: number; upper: number; levelPercent: number };
  };
};
type Row = {
  claimId: string;
  key: string;
  rev: string;
  statement: string;
  sliceId: string;
  claimKind: string;
  endpoint?: string;
  drugs: string[];
  decisions: { id: string; title: string; sliceId: string }[];
  body: unknown;
  evidenceItems: Evidence[];
  premises: {
    evidenceCount: number;
    sliceId: string;
    id: string;
    statement: string;
  }[];
  assumptions: { id: string; statement: string; status: string }[];
  defeaters: { id: string; statement: string; status: string }[];
};
const repo = "https://github.com/jasonLaster/OnCo/blob/" + commit + "/src/";
const tier = (s: string) => s.replaceAll("-", " ");
async function query<T>(
  path: string,
  args: Record<string, string | number>,
  signal: AbortSignal,
): Promise<T> {
  const res = await fetch("https://expert-gazelle-103.convex.cloud/api/query", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: "explorer:" + path, args }),
    signal,
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  if (!res.ok) throw Error("Convex unavailable");
  const data = await res.json();
  if (data.status !== "success") throw Error("Query failed");
  return data.value;
}
function Json({ label, data }: { label: string; data: unknown }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}</summary>
      {open && <WorkbenchJson data={data} />}
    </details>
  );
}
function HR({ item }: { item: Evidence }) {
  const b = item.body,
    ci = b?.confidenceInterval;
  return (
    <>
      {b?.measure === "hazard-ratio" ? "HR" : b?.measure} {b?.estimate}{" "}
      {ci && (
        <small>
          {ci.levelPercent}% CI {ci.lower}–{ci.upper}
        </small>
      )}
    </>
  );
}
function Ledger({ g, highlight }: { g: Grade; highlight: string }) {
  return (
    <section className="aw-ledger">
      <h3>
        L4 · Reasoning <a href={repo + "lib/reasoning/reasoner.ts#L161"}>computeGrade ↗</a>
      </h3>
      <div className="aw-tier">
        {tier(g.start)}{" "}
        {g.start === g.tier ? (
          <small> · {g.tier === "very-low" ? "At the lowest graded tier" : "No downgrade"}</small>
        ) : (
          <>
            <span>→</span> {tier(g.tier)}
          </>
        )}
      </div>
      <small>Claim certainty · {g.basis} route</small>
      {g.ledger.map((l) => (
        <div key={l.domain + ":" + l.reason}>
          <details
            className={highlight && l.basis.includes(highlight) ? "aw-hit" : ""}
            open={!!highlight && l.basis.includes(highlight)}
          >
            <summary>
              <b>{l.steps ? "−" + l.steps : "0"}</b>
              {tier(l.domain)} <span>{l.basis.length ? "Basis" : "Note"}</span>
            </summary>
            <p>{l.reason}</p>
            <code>{l.basis.join(" · ")}</code>
          </details>
        </div>
      ))}
    </section>
  );
}
// Source code stays at its recorded revision. The optional mirror peek is always a separate read.
export function MirrorPeek({ id, field, value }: { id: string; field: string; value: string }) {
  const [open, setOpen] = useState(false);
  const read = useCallback(
    async (signal: AbortSignal) => {
      if (field === "entityId") {
        const paper = await query<{ entity: unknown; payload: unknown }>(
          "getEntity",
          { entityId: id },
          signal,
        );
        return paper?.payload ?? paper?.entity;
      }
      if (field === "key") {
        const data = await query<{ rows: { key: string }[] }>(
          "getPaperResults",
          { pmid: value.split("/")[0] },
          signal,
        );
        return data.rows.find((r) => r.key === value) ?? null;
      }
      const claim = field.endsWith("Json") ? "capecitabine-effect-carries-over-after-io" : id;
      const claimKey =
        (claim === "wave9h-pacific-os-hr-claim" ? "nsclc-resected/" : "tnbc-residual/") + claim;
      const row = (await query<{ items: Row[] }>("searchClaims", { claimKey }, signal)).items.find(
        (r) => r.key === claimKey,
      );
      if (field === "assumptionsJson") return row?.assumptions.find((a) => a.id === id) ?? null;
      if (field === "defeatersJson") return row?.defeaters.find((a) => a.id === id) ?? null;
      return row ?? null;
    },
    [id, field, value],
  );
  const { data, failed } = useWorkbenchRead(open ? read : null);
  const result = failed
    ? "Convex unavailable. Close and reopen to retry."
    : data === null
      ? "No matching live record"
      : data;
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Live Convex · inspect record</summary>
      {open && <WorkbenchJson data={result ?? "Reading…"} />}
    </details>
  );
}

type Grade = {
  rev: string;
  start: string;
  tier: string;
  basis: string;
  primaryLines: string[];
  ledger: { domain: string; steps: number; basis: string[]; reason: string }[];
  backlinks: string[];
  cards: {
    tool: string;
    card: string;
    tier: string;
    rule: string;
    claims: { id: string; tier: string; role: string }[];
    binding?: object;
  }[];
};
type Stats = {
  commit: string;
  editionSeq: number;
  totalClaims: number;
  totalEntities: number;
  totalEvidenceRows: number;
  entityCounts: { kind: string; count: number }[];
  evidenceCounts: { kind: string; count: number }[];
  slices: { id: string; title: string }[];
};
type Search = { items: Row[]; hasMore: boolean; truncated: boolean };
const params = new URLSearchParams(location.search);
const matrix = params.get("view") === "matrix";
const href = (key: string, grid = matrix) =>
  "?claim=" + encodeURIComponent(key) + (grid ? "&view=matrix" : "");
async function gradeFor(row: Row, stats: Stats, signal: AbortSignal): Promise<Grade | undefined> {
  if (stats.commit !== commit) return;
  const index = parseInt(row.rev.slice(0, 2), 16) % edition.buckets;
  const grade = (await directory<Record<string, Grade>>(String(index), signal))[row.key];
  if (grade?.rev === row.rev) return grade;
}
async function directory<T>(index: string, signal: AbortSignal): Promise<T> {
  const response = await fetch("/workbench/" + commit.slice(0, 9) + "/" + index + ".gz", { signal });
  if (!response.ok || !response.body) throw Error("Missing grade index");
  const bytes = await response.blob();
  const signature = new Uint8Array(await bytes.slice(0, 2).arrayBuffer());
  const stream =
    signature[0] === 31 && signature[1] === 139
      ? bytes.stream().pipeThrough(new DecompressionStream("gzip"))
      : bytes.stream();
  return new Response(stream).json();
}
async function claimFor(key: string, signal: AbortSignal) {
  const result = await query<Search>(
    "searchClaims",
    key.includes("/") ? { claimKey: key } : { claimId: key },
    signal,
  );
  const row = result.items.find((r) => r.key === key || r.claimId === key);
  if (!row) throw Error("Claim not found");
  return row;
}
function configPath(tool: string) {
  const id = tool.replace(/-decision$/, "");
  return edition.configs.includes(id)
    ? "data/compiled-tools/" + id + ".ts"
    : "lib/compiled-decision-tools.ts";
}
function ClaimSummary({ grade, highlight = "" }: { grade: Grade; highlight?: string }) {
  return (
    <>
      <details className="wi-bottom" id="compiler">
        <summary>
          Compiled cards <span>{grade.cards.length}</span>
        </summary>
        <Output grade={grade} />
      </details>
      <details className="wi-bottom">
        <summary>
          Reasoning{" "}
          <span>
            {readable(grade.start)} → {readable(grade.tier)}
          </span>
        </summary>
        <Ledger g={grade} highlight={highlight} />
        <p>
          OnCo grades the claim, not a person’s chance of benefit. Build {commit.slice(0, 9)} · live revision
          matched.
        </p>
      </details>
    </>
  );
}
function linkedSummary(branches: Branch[]) {
  const grade = branches.find((b) => b.node.kind === "Certainty")?.node.data as Grade | undefined;
  return grade ? <ClaimSummary grade={grade} /> : null;
}
function Output({ grade }: { grade: Grade }) {
  return (
    <section className="aw-output">
      <h3>
        L5 · Compiled cards ({grade.cards.length}){" "}
        <a href={repo + "lib/reasoning/decision-compiler.ts#L154"}>Tier rule ↗</a>
      </h3>
      {!grade.cards.length && <p>No compiled card cites this claim directly in this build.</p>}
      {grade.cards.map((card) => (
        <div className="aw-artifact" key={card.tool + "/" + card.card}>
          <small>{card.tool}</small>
          <div>
            <strong>
              {card.card} · {tier(card.tier)}
            </strong>
          </div>
          <a className="aw-config" href={repo + configPath(card.tool)}>
            Source · {configPath(card.tool).split("/").at(-1)} ↗
          </a>
          {card.binding && <Json label="Compiled binding · JSON" data={card.binding} />}
          <details>
            <summary>
              {card.claims.length} card claims · {card.rule}
            </summary>
            <p>
              {card.rule === "weakest-claim"
                ? "The weakest graded claim sets this card’s tier."
                : "The strongest graded argument for this option sets its tier."}{" "}
              Untested claims are skipped. Eligibility is separate.
            </p>
            {card.claims.map((c) => (
              <a href={href(c.id)} className="aw-pair" key={c.id + ":" + c.role}>
                <code>{c.id}</code>
                <b>
                  {c.role} · {tier(c.tier)}
                </b>
              </a>
            ))}
          </details>
        </div>
      ))}
      <a href={repo + "lib/compiled-decision-tools.ts"}>Build registry ↗</a>
    </section>
  );
}
function EvidenceMap({
  source,
  picked,
  pick,
}: {
  source: Row;
  picked: string;
  pick: (value: string) => void;
}) {
  const lines = source.evidenceItems.filter((e) => e.resultId),
    quotes = source.evidenceItems.filter((e) => !e.resultId);
  const item = lines.find((e) => e.resultId === picked);

  return (
    <>
      <h3>
        L1–2 · Papers & results{" "}
        <span>
          {new Set(lines.map((e) => e.pmid).filter(Boolean)).size} PMIDs · {lines.length} results
        </span>
      </h3>
      {lines.length > 0 && (
        <div className="aw-grid">
          <div>
            <span>Cohort / PMID</span>
            <span>Estimate</span>
            <span>Inference</span>
            <span>Direction</span>
          </div>
          {lines.map((e) => (
            <button
              key={e.key || e.resultId}
              aria-pressed={picked === e.resultId}
              onClick={() => pick(picked === e.resultId ? "" : e.resultId)}
              title={e.paperTitle}
            >
              <strong>
                {readable(e.body?.cohort || e.resultId)}
                <small>{e.pmid && "PMID " + e.pmid}</small>
              </strong>
              <span>
                {typeof e.body?.estimate === "number" ? (
                  <HR item={e} />
                ) : (
                  <small>{e.body?.endpoint || e.resultId}</small>
                )}
              </span>
              <small>{tier(e.inference ?? "")}</small>
              <b className={e.direction === "disputes" ? "aw-dispute" : ""}>{e.direction}</b>
            </button>
          ))}
        </div>
      )}
      {item && (
        <div className="aw-peek">
          <a href={"https://pubmed.ncbi.nlm.nih.gov/" + item.pmid + "/"}>{item.paperTitle} ↗</a>
          <p>
            <a href={recordLink("paper-result", item.key)}>Result history ↗</a>　
            {item.pmid && <a href={entityLink(item.pmid)}>Paper graph ↗</a>}
          </p>
          <p>{item.body?.population}</p>
          <p>{item.body?.subgroup?.definition}</p>
          {item.body?.source?.text && <blockquote>{item.body.source.text}</blockquote>}
          <p>{item.overlapNote}</p>
          <Json label={item.key || item.resultId} data={item} />
        </div>
      )}
      {quotes.length > 0 && (
        <Json label={quotes.length + " source quotes · inspect attribution"} data={quotes} />
      )}
      {!source.evidenceItems.length && <p>No direct paper results on this record.</p>}
    </>
  );
}
function Trace({ row, stats }: { row: Row; stats: Stats }) {
  const premise = row.evidenceItems.some((e) => e.resultId)
    ? undefined
    : row.premises.find((p) => p.evidenceCount > 0);
  const { data: grade, failed: error } = useWorkbenchRead(
    useCallback(async (signal: AbortSignal) => (await gradeFor(row, stats, signal)) ?? null, [row, stats]),
  );
  const loadParent = useCallback(
    (signal: AbortSignal) => claimFor(premise!.sliceId + "/" + premise!.id, signal),
    [premise],
  );
  const { data: parent } = useWorkbenchRead(premise ? loadParent : null);
  const source = parent ?? row;
  const graph = graphFor(stats);
  const root = graph.claim(row.key, row);
  return (
    <WorkbenchGraph
      summary={linkedSummary}
      root={root}
      matrix={(focus, go) => {
        const picked =
          source.evidenceItems.find((e) => focus === "result:" + e.key)?.resultId ??
          (focus === root.key ? (new URLSearchParams(location.search).get("result") ?? "") : "");
        function pick(id: string) {
          const e = source.evidenceItems.find((item) => item.resultId === id);
          if (!e) {
            go(root);
            return;
          }
          const from = parent ? graph.claim(parent.key, parent) : root;
          go(graph.result(e.key, e.body, e.paperTitle), from);
        }
        return (
          <section className="aw-map">
            <div className="aw-tools">
              <small>
                Convex · Edition {stats.editionSeq} · {row.sliceId}
              </small>
            </div>
            <h2>{claimTitle(row.claimId)}</h2>
            <EvidenceMap source={source} picked={picked} pick={pick} />
            <div className="aw-claims">
              {parent && (
                <a href={href(parent.key)}>
                  <small>L3 · Premise · {parent.endpoint}</small>
                  <strong>{claimTitle(parent.claimId)}</strong>
                </a>
              )}
              <a aria-current="true" href={href(row.key)}>
                <small>L3 · {row.claimKind} · explorerClaims</small>
                <strong>{row.endpoint || row.claimId}</strong>
                {grade && <b>{tier(grade.tier)}</b>}
              </a>
            </div>
            <p>{row.statement}</p>
            <Json label={"Claim record · " + row.key} data={row.body} />
            {row.assumptions.map((a) => (
              <details key={a.id}>
                <summary>
                  {a.status} · {a.id}
                </summary>
                <p>{a.statement}</p>
                <Json label="Assumption fields" data={a} />
              </details>
            ))}
            {row.defeaters.length > 0 && (
              <Json label={row.defeaters.length + " defeaters"} data={row.defeaters} />
            )}
          </section>
        );
      }}
    >
      {grade ? (
        <ClaimSummary grade={grade} />
      ) : (
        <p>
          {error
            ? "Could not load grading data."
            : grade === null
              ? "No matching source build. Live records remain available."
              : "Loading reasoning ledger…"}
        </p>
      )}
    </WorkbenchGraph>
  );
}
function Browse({ stats }: { stats: Stats }) {
  const q = params.get("q") ?? "",
    sliceId = params.get("slice") ?? "",
    offset = Math.max(0, Number(params.get("offset")) || 0);
  const { data, failed } = useWorkbenchRead(
    useCallback(
      (signal: AbortSignal) =>
        query<Search>(
          "searchClaims",
          {
            ...(q ? { q } : {}),
            ...(sliceId ? { sliceId } : {}),
            limit: 16,
            offset,
          },
          signal,
        ),
      [q, sliceId, offset],
    ),
  );
  const more = (start: number) => "?" + new URLSearchParams({ q, slice: sliceId, offset: String(start) });
  return (
    <section className="aw-browse">
      <small>
        Convex · Edition {stats.editionSeq} · {stats.totalClaims.toLocaleString()} claims
      </small>
      <h2>Explore the evidence</h2>
      <CatalogTabs stats={stats} />
      <form>
        <input
          name="q"
          aria-label="Search claims"
          defaultValue={q}
          placeholder="Search a treatment, trial, cancer or claim"
        />
        <select aria-label="Clinical area" name="slice" defaultValue={sliceId}>
          <option value="">All clinical areas</option>
          {stats.slices.map((s) => (
            <option key={s.id} value={s.id}>
              {s.id}
            </option>
          ))}
        </select>
        <button type="submit">Search</button>
      </form>
      {data?.items.map((r) => (
        <a className="aw-result" key={r.key} href={href(r.key)}>
          <small>
            {r.sliceId} · {r.claimKind} · {r.evidenceItems.length} evidence lines
          </small>
          <strong>{r.claimId}</strong>
          <p>{r.statement}</p>
        </a>
      ))}
      {failed
        ? "Search failed. Try a narrower query."
        : !data
          ? "Searching…"
          : !data.items.length
            ? "No matching claims."
            : null}
      {data?.truncated && <p>Partial results. Narrow the search to see more.</p>}
      {offset > 0 && <a href={more(offset - 16)}>← Previous　</a>}
      {data?.hasMore && <a href={more(offset + 16)}>Next →</a>}
    </section>
  );
}
function LiveContent({ stats, row }: { stats: Stats; row?: Row }) {
  if (row) return <Trace row={row} stats={stats} />;
  if (params.has("entity") || params.has("record")) return <RecordView stats={stats} />;
  return params.has("catalog") ? <Catalog stats={stats} /> : <Browse stats={stats} />;
}
export default function LiveWorkbench() {
  const key = params.get("claim");
  useEffect(() => {
    updateClientRouteMetadata(claimsWorkbenchRouteMetadata());
  }, []);
  const { data, failed } = useWorkbenchRead(
    useCallback(
      async (signal: AbortSignal) => {
        const [s, row] = await Promise.all([
          query<{ stats: Stats }>("overview", {}, signal),
          key ? claimFor(key, signal) : undefined,
        ]);
        return { stats: s.stats, row };
      },
      [key],
    ),
    20000,
  );
  const { stats, row } = data ?? {};
  return (
    <div className="landing-page ce-page wb aw">
      <header>
        <a href="/claims">
          <ArrowLeft size={15} /> Claims
        </a>
        <h1>Evidence workbench</h1>
        <a href="/claims/workbench">Browse corpus</a>
        <a href="?trace=create-x">Guided traces</a>
        <PublicThemeControl />
      </header>
      {failed ? (
        <section className="aw-state">
          Couldn’t load the requested record. <a href="/claims/workbench">Browse corpus</a>
        </section>
      ) : stats ? (
        <LiveContent stats={stats} row={row} />
      ) : (
        <section className="aw-state">Reading the live OnCo corpus…</section>
      )}
    </div>
  );
}

const entityLink = (id: string) => "?entity=" + encodeURIComponent(id);
const recordLink = (kind: string, key: string) =>
  kind === "claim" ? href(key) : "?" + new URLSearchParams({ record: key, kind });
type DirectoryEntry = [string, string, string?];
type Entity = {
  entityId: string;
  kind: string;
  name: string;
  tldr: string;
  edgeCount: number;
  resultCount: number;
  pmid?: string;
};
type Edge = {
  direction: string;
  toId: string;
  toKind: string;
  relation: string;
  toName: string;
};
type EntityData = {
  entity: Entity;
  payload: unknown;
  edgesByKind: Record<string, Edge[]>;
  paperResults: { key: string; body?: { endpoint?: string } }[];
};
type Revision = {
  body: Record<string, unknown> | null;
  head: { rev: string } | null;
  revisions: unknown[];
};
function CatalogTabs({ stats }: { stats: Stats }) {
  return (
    <nav className="aw-tabs" aria-label="Explore corpus">
      {[
        ["Claims", "", stats.totalClaims],
        ["Entities", "entities", stats.totalEntities],
        ["Evidence", "evidence", stats.totalEvidenceRows],
      ].map(([label, value, count]) => (
        <a
          key={label}
          aria-current={(params.get("catalog") ?? "") === value ? "page" : undefined}
          href={value ? "?catalog=" + value : "/claims/workbench"}
        >
          {label} · {count.toLocaleString()}
        </a>
      ))}
    </nav>
  );
}
function Catalog({ stats }: { stats: Stats }) {
  const entities = params.get("catalog") === "entities",
    catalog = entities ? "entities" : "evidence";
  const q = params.get("q") ?? "",
    kind = params.get("kind") ?? "",
    offset = Math.max(0, Number(params.get("offset")) || 0);
  const live = params.has("live") || stats.commit !== commit;
  const { data, failed: error } = useWorkbenchRead(
    useCallback(
      async (signal: AbortSignal) => {
        if (!live) return directory<DirectoryEntry[]>(catalog, signal);
        const args = {
          ...(q ? { q } : {}),
          ...(kind ? { kind } : {}),
          limit: 50,
        };
        const rows: DirectoryEntry[] = entities
          ? (await query<{ items: Entity[] }>("searchEntities", args, signal)).items.map((e) => [
              e.kind,
              e.entityId,
              e.name,
            ])
          : (
              await query<{
                items: { key: string; kind: string; title: string }[];
              }>("searchEvidence", args, signal)
            ).items.map((e) => [e.kind, e.key, e.title]);
        return rows;
      },
      [catalog, entities, live, kind, q],
    ),
  );
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = live
    ? data
    : data?.filter(
        (r) => (!kind || r[0] === kind) && terms.every((s) => r.join(" ").toLowerCase().includes(s)),
      );
  const page = (start: number) => "?" + new URLSearchParams({ catalog, q, kind, offset: String(start) });
  return (
    <section className="aw-browse">
      <small>Convex · Edition {stats.editionSeq}</small>
      <h2>Explore the evidence</h2>
      <CatalogTabs stats={stats} />
      <form>
        <input type="hidden" name="catalog" value={catalog} />
        <input name="q" defaultValue={q} aria-label="Search records" placeholder="Name, key or identifier" />
        <select name="kind" aria-label="Record type" defaultValue={kind}>
          <option value="">All types</option>
          {(entities ? stats.entityCounts : stats.evidenceCounts).map((k) => (
            <option value={k.kind} key={k.kind}>
              {k.kind} · {k.count.toLocaleString()}
            </option>
          ))}
        </select>
        <button type="submit">Search</button>
        <button type="submit" name="live" value="1">
          Live full text
        </button>
      </form>
      <p>
        {live
          ? "Up to 50 indexed matches from Convex."
          : "All keys in this edition. Select a record to fetch its live contents."}
      </p>
      <small>
        {error ? "Could not load records." : hits ? hits.length.toLocaleString() + " matches" : "Loading…"}
      </small>
      {hits?.slice(offset, offset + 50).map(([type, key, name]) => (
        <a className="aw-result" key={type + key} href={entities ? entityLink(key) : recordLink(type, key)}>
          <small>{type}</small>
          <strong>{name || key}</strong>
          {name && <code>{key}</code>}
        </a>
      ))}
      {offset > 0 && <a href={page(offset - 50)}>← Previous　</a>}
      {hits && hits.length > offset + 50 && <a href={page(offset + 50)}>Next →</a>}
    </section>
  );
}
function RecordView({ stats }: { stats: Stats }) {
  const id = params.get("entity"),
    key = params.get("record") ?? "",
    kind = params.get("kind") ?? "";
  const { data, failed: error } = useWorkbenchRead(
    useCallback(
      async (signal: AbortSignal) => {
        if (id) {
          const entity = await query<EntityData>("getEntity", { entityId: id }, signal);
          if (!entity) throw Error("Missing entity");
          return { entity };
        }
        const history = await query<Revision>("getRevisionHistory", { kind, key }, signal);
        if (!history.head) throw Error("Missing revision");
        return { history };
      },
      [id, kind, key],
    ),
  );
  const { entity, history } = data ?? {};
  const resultId = history?.body?.id;
  const citations = useCallback(
    async (signal: AbortSignal) => {
      const index = await directory<Record<string, string[]>>("citations", signal);
      return [...new Set(index[String(resultId)] ?? [])];
    },
    [resultId],
  );
  const { data: refs = [] } = useWorkbenchRead(
    kind === "paper-result" && stats.commit === commit && typeof resultId === "string" ? citations : null,
  );
  if (!entity && !history)
    return <div className="aw-state">{error ? "Record unavailable" : "Fetching live record…"}</div>;
  return (
    <RecordGraph entity={entity} history={history} refs={refs} recordKey={key} kind={kind} stats={stats} />
  );
}
function RecordGraph({
  entity,
  history,
  refs,
  recordKey: key,
  kind,
  stats,
}: {
  entity?: EntityData;
  history?: Revision;
  refs: string[];
  recordKey: string;
  kind: string;
  stats: Stats;
}) {
  const edges = Object.values(entity?.edgesByKind ?? {}).flat();
  return (
    <WorkbenchGraph
      summary={linkedSummary}
      root={
        entity
          ? graphFor(stats).entity(
              entity.entity.pmid || entity.entity.entityId,
              entity.entity.name,
              entity.entity.kind,
              entity,
            )
          : graphFor(stats).record(kind, key, history?.body)
      }
      matrix={
        <section className="aw-map">
          <small>
            Convex · Edition {stats.editionSeq} · {entity?.entity.kind ?? kind}
          </small>
          <h2>{entity?.entity.name ?? key}</h2>
          {entity && (
            <>
              <p>{entity.entity.tldr}</p>
              <h3>Paper results · {entity.paperResults.length} loaded</h3>
              {entity.paperResults.map((r) => (
                <a className="aw-result" key={r.key} href={recordLink("paper-result", r.key)}>
                  <strong>{r.body?.endpoint}</strong>
                  {r.key}
                </a>
              ))}
            </>
          )}
          {history && (
            <>
              {kind === "paper-result" && (
                <a href={entityLink(key.split("/")[0])}>Paper · PMID {key.split("/")[0]} ↗</a>
              )}
              <Json label="Revision history" data={history.revisions} />
            </>
          )}
          <h3>References & backlinks</h3>
          {entity && (
            <small>
              {edges.length} of {entity.entity.edgeCount} edges loaded
            </small>
          )}
          {edges.map((e) => (
            <a
              className="aw-result"
              key={[e.direction, e.relation, e.toId].join(":")}
              href={entityLink(e.toId)}
            >
              <small>
                {e.direction === "in" ? "Referenced by" : "References"} · {e.relation} · {e.toKind}
              </small>
              {e.toName}
            </a>
          ))}
          {refs.map((k) => (
            <a className="aw-result" key={k} href={href(k)}>
              [[{k}]]
            </a>
          ))}
          {history && (
            <a
              className="aw-result"
              href={"?catalog=evidence&q=" + encodeURIComponent(key.split("/").at(-1)!)}
            >
              Find related keys ↗
            </a>
          )}
        </section>
      }
    ></WorkbenchGraph>
  );
}

// The same graph is used for any clinical area. Each loader resolves just one neighborhood.
type StudyLink = [
  trialId: string,
  trialName: string,
  paperId: string,
  pmid: string,
  title: string,
  year: number | null,
  role: string | null,
  source: string,
  journal: string | null,
];
function graphFor(stats: Stats) {
  let studies: { signal: AbortSignal; rows: Promise<StudyLink[]> } | undefined;
  let citations: Record<string, string[]> | undefined;
  const edge = (node: Vertex, label: string, incoming = false) => ({
    node,
    label,
    incoming,
  });
  function claim(id: string, row?: Row): Vertex {
    const name = id.split("/").at(-1)!;
    return {
      key: "claim:" + name,
      name: claimTitle(name),
      kind: row?.claimKind ?? "Claim",
      level: 3,
      data: row?.body ?? { claimId: name },
      url: href(id, false),
      async load(signal, describe) {
        const r = row ?? (await claimFor(id, signal));
        describe(r.body);
        const connections: Branch[] = [];
        for (const e of r.evidenceItems) {
          if (e.resultId) connections.push(edge(result(e.key, e.body, e.paperTitle), e.direction));
          else
            connections.push(
              edge(
                {
                  key: id + ":quote:" + connections.length,
                  level: 1,
                  name: e.quoteLabel || "Source quote",
                  kind: "Quote",
                  data: e,
                  load: async () => [edge(claim(r.key, r), "quoted by", true)],
                },
                "cites",
              ),
            );
        }
        for (const p of r.premises)
          connections.push(edge({ ...claim(p.sliceId + "/" + p.id), data: p }, "premise"));
        for (const a of r.assumptions) {
          const data = a as typeof a & {
            from?: string[];
            untestedPer?: string;
          };
          connections.push(
            edge(
              {
                key: r.key + ":assumption:" + a.id,
                name: readable(a.id),
                kind: "Assumption",
                level: 3,
                data: a,
                load: async () => [
                  edge(claim(r.key, r), "assumed by", true),
                  ...(data.from ?? []).map((k) => edge(claim(k), "from")),
                  ...(data.untestedPer ? [edge(claim(data.untestedPer), "untested per")] : []),
                ],
              },
              a.status,
            ),
          );
        }
        for (const d of r.defeaters)
          connections.push(
            edge(
              {
                ...record("defeater", r.sliceId + "/" + d.id, d),
                load: async () => [edge(claim(r.key, r), "targets")],
              },
              d.status,
              true,
            ),
          );
        for (const d of r.decisions)
          connections.push(edge(record("decision-model", d.sliceId + "/" + d.id, d), "decision", true));
        const g = await gradeFor(r, stats, signal);
        if (g) {
          connections.push(
            edge(
              {
                key: "grade:" + r.key,
                name: readable(g.start) + " → " + readable(g.tier),
                kind: "Certainty",
                level: 4,
                data: g,
                load: async () =>
                  g.ledger.map((l, i) =>
                    edge(
                      {
                        key: r.key + ":ledger:" + i,
                        name: readable(l.domain),
                        level: 4,
                        kind: "Grade entry",
                        data: l,
                        load: async () =>
                          l.basis.map((k) => {
                            const e = r.evidenceItems.find((item) => item.resultId === k);
                            return edge(e ? result(e.key, e.body, e.paperTitle) : claim(k), "basis");
                          }),
                      },
                      l.steps ? "−" + l.steps : "note",
                    ),
                  ),
              },
              "graded by",
            ),
          );
          for (const card of g.cards)
            connections.push(
              edge(
                {
                  key: "card:" + card.tool + "/" + card.card,
                  name: readable(card.card),
                  level: 5,
                  kind: "Compiled card",
                  data: card,
                  load: async () => card.claims.map((c) => edge(claim(c.id), c.role + " · " + tier(c.tier))),
                },
                "compiled into",
                true,
              ),
            );
          for (const k of g.backlinks) connections.push(edge(claim(k), "premise of", true));
        }
        return connections;
      },
    };
  }
  function result(key: string, data: unknown, paperTitle?: string): Vertex {
    const [pmid, rid] = key.split("/");
    return {
      key: "result:" + key,
      ...resultLabel(key, data),
      kind: "Result",
      level: 2,
      data,
      url: recordLink("paper-result", key),
      async load(signal) {
        const out = [edge(entity(pmid, paperTitle || "PMID " + pmid, "Paper"), "paper")];
        if (stats.commit === commit) {
          citations ??= await directory<Record<string, string[]>>("citations", signal);
          for (const k of new Set(citations[rid] ?? [])) out.push(edge(claim(k), "cited by", true));
        }
        return out;
      },
    };
  }
  function entity(id: string, name: string, kind: string, existing?: EntityData): Vertex {
    return {
      key: "entity:" + id,
      name,
      kind,
      level: 1,
      data: existing?.payload ?? { entityId: id },
      url: entityLink(id),
      async load(signal, describe) {
        const d = existing ?? (await query<EntityData>("getEntity", { entityId: id }, signal));
        if (!d) throw Error("Entity unavailable");
        describe(d.payload ?? d.entity);
        const paper = d.entity.kind === "paper",
          trial = d.entity.kind === "trial";
        const connected: Branch[] = [];
        const mapped = new Set<string>();
        if ((paper || trial) && stats.commit === commit) {
          if (studies?.signal !== signal)
            studies = {
              signal,
              rows: directory<StudyLink[]>("studies", signal).catch(() => []),
            };
          const rows = (await studies.rows).filter(
            ([tid, , pid]) => (paper ? pid : tid) === d.entity.entityId,
          );
          rows.sort((a, b) => (a[5] ?? Infinity) - (b[5] ?? Infinity));
          for (const [tid, trialName, pid, pmid, title, year, role, source, journal] of rows) {
            const other = paper ? entity(tid, trialName, "trial") : entity(pmid || pid, title, "paper");
            const cited = source === "DOI" || source === "PMID";
            const count =
              trial && pmid ? d.paperResults.filter((r) => r.key.startsWith(pmid + "/")).length : 0;
            const label = cited
              ? "Trial citation · " + source
              : source === "paper"
                ? "Linked trial"
                : "Key paper";
            const subtitle = paper
              ? undefined
              : [
                  year,
                  journal,
                  role && readable(role),
                  count ? count + (count === 1 ? " result loaded" : " results loaded") : null,
                ]
                  .filter(Boolean)
                  .join(" · ");
            connected.push(
              edge(
                { ...other, subtitle },
                trial && source === "paper" ? "Linked paper" : label,
                paper ? source !== "paper" : source === "paper",
              ),
            );
            mapped.add(paper ? tid : pid);
          }
        }
        const edges = Object.values(d.edgesByKind)
          .flat()
          .filter((e) => !mapped.has(e.toId))
          .map((e) =>
            edge(
              entity(e.toId, e.toName, e.toKind),
              (e.direction === "in" ? "← " : "→ ") + e.relation,
              e.direction === "in",
            ),
          );
        const isStudy = (b: Branch) => (paper ? b.node.kind === "trial" : trial && b.node.kind === "paper");
        const studiesFirst = edges.filter(isStudy);
        // A trial's results belong to the individual publications, not to a single pooled result set.
        const results =
          trial && (connected.length || studiesFirst.length)
            ? []
            : d.paperResults.map((r) =>
                edge(result(r.key, r.body, paper ? d.entity.name : undefined), "result", true),
              );
        return [...connected, ...studiesFirst, ...results, ...edges.filter((b) => !isStudy(b))];
      },
    };
  }
  function record(kind: string, key: string, data: unknown): Vertex {
    if (kind === "paper-result") return result(key, data);
    return {
      key: kind + ":" + key,
      name:
        typeof (data as { title?: unknown })?.title === "string"
          ? (data as { title: string }).title
          : readable(key.split("/").at(-1)!),
      level: kind === "binding" || kind === "cohort" ? 2 : 3,
      kind: readable(kind),
      data,
      url: recordLink(kind, key),
      async load(signal, describe) {
        const d = await query<Revision>("getRevisionHistory", { kind, key }, signal);
        describe(d.body);
        const ids = new Set<string>();
        for (const o of decisionOptions(d.body))
          for (const group of o.groups) for (const item of group.items) ids.add(item.id);
        JSON.stringify(d.body, (field, v) => {
          if (field === "claim" && typeof v === "string") ids.add(v);
          if (field === "claims" && Array.isArray(v))
            for (const k of v) if (typeof k === "string") ids.add(k);
          return v;
        });
        return [...ids].map((k) => edge(claim(k), "references"));
      },
    };
  }
  return { claim, entity, record, result };
}
