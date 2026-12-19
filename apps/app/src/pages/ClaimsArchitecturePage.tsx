import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Cpu, Layers, ShieldAlert, Workflow } from "lucide-react";
import { adoptStyles } from "../lazy-styles";
import {
  COMPILER_STAGES,
  DOWNSTREAM_SURFACES,
  KERNEL_MODULES,
  KERNEL_TIERS,
  ONCO_MEASURED,
  ONCO_SHORT,
  PACIFIC_QUESTIONS,
  PARTS_TABLE,
  PIPELINE_STAGES,
  WORKED_EXAMPLES,
  oncoBlob,
  type CompilerQuestion,
  type PipelineStage,
  type WorkedExample,
} from "./claims-architecture-data";

const PACIFIC_REL_SLOTS = PACIFIC_QUESTIONS.flatMap((q) =>
  q.options.map((opt, i) => ({ key: `${q.id}-${opt.value}`, idx: q.offset + i, code: opt.code })),
);
import archStyles from "./claims-architecture.css?inline";

adoptStyles("claims-architecture", archStyles);

function DocLink({ href, children }: { href: string; children: ReactNode }) {
  const external = /^https?:/.test(href);
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
      {children}
      {external && <ArrowUpRight size={13} aria-hidden="true" />}
    </a>
  );
}

/** 1. End-to-end pipeline map replacing the static Mermaid flowchart. */
function PipelineMap() {
  const [selectedId, setSelectedId] = useState<PipelineStage["id"]>("ingestion");
  const active = PIPELINE_STAGES.find((s) => s.id === selectedId) ?? PIPELINE_STAGES[0];

  return (
    <div className="ca-viz" aria-label="OnCo end-to-end transformation pipeline">
      <div className="ca-viz-head">
        <span className="ca-viz-title">
          <Workflow size={16} aria-hidden="true" />
          Papers → evidence → argument graph → kernel → compiled decisions
        </span>
        <span className="ca-viz-meta">Select a stage · counts measured at {ONCO_MEASURED}</span>
      </div>

      <div className="ca-flow" role="group" aria-label="Pipeline stages">
        {PIPELINE_STAGES.map((stage) => (
          <button
            key={stage.id}
            type="button"
            className="ca-stage-btn"
            data-tone={stage.tone}
            aria-pressed={stage.id === active.id}
            onClick={() => setSelectedId(stage.id)}
          >
            <span className="ca-stage-num">Stage {stage.step}</span>
            <strong>{stage.shortLabel}</strong>
            <span className="ca-stage-ir">{stage.irName}</span>
            <span className="ca-stage-stat">{stage.stat}</span>
          </button>
        ))}
      </div>

      <div className="ca-stage-detail" data-tone={active.tone} aria-live="polite">
        <div className="ca-stage-detail-head">
          <strong>
            Stage {active.step}: {active.label}
          </strong>
          <span>{active.irName}</span>
        </div>
        <p>{active.summary}</p>
        <dl className="ca-kv-grid">
          <div className="ca-kv">
            <dt>Reads</dt>
            <dd>{active.inputIr}</dd>
          </div>
          <div className="ca-kv">
            <dt>Emits</dt>
            <dd>{active.outputIr}</dd>
          </div>
          <div className="ca-kv">
            <dt>Enforced invariant</dt>
            <dd>{active.invariant}</dd>
          </div>
        </dl>
        <div className="ca-links-row">
          <span className="ca-links-label">Deep dive:</span>
          <DocLink href={active.docHref}>{active.docLabel}</DocLink>
          <span className="ca-links-label">Code at {ONCO_SHORT}:</span>
          {active.files.map((f) => (
            <DocLink key={f.label} href={f.href}>
              <code>{f.label}</code>
            </DocLink>
          ))}
        </div>
      </div>

      <div className="ca-surfaces">
        <div className="ca-surfaces-kicker">Downstream surfaces reading the same records &amp; kernel</div>
        <div className="ca-surfaces-grid">
          {DOWNSTREAM_SURFACES.map((surface) => (
            <DocLink key={surface.name} href={surface.href}>
              <div className="ca-surface-card">
                <strong>{surface.name}</strong>
                <span>{surface.detail}</span>
              </div>
            </DocLink>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 2. Interactive IR Stage Explorer across two real contrasting OnCo examples. */
function IrStageExplorer() {
  const [exampleId, setExampleId] = useState<WorkedExample["id"]>("create-x");
  const [stageIndex, setStageIndex] = useState(0);

  const example = WORKED_EXAMPLES.find((e) => e.id === exampleId) ?? WORKED_EXAMPLES[0];
  const stageMeta = PIPELINE_STAGES[stageIndex];

  return (
    <div className="ca-viz" aria-label="Interactive intermediate representation stage explorer">
      <div className="ca-viz-head">
        <span className="ca-viz-title">
          <Layers size={16} aria-hidden="true" />
          Trace a real record across all 5 IR stages
        </span>
        <div className="ca-example-tabs" role="tablist" aria-label="Worked OnCo examples">
          {WORKED_EXAMPLES.map((ex) => (
            <button
              key={ex.id}
              type="button"
              role="tab"
              aria-selected={ex.id === example.id}
              onClick={() => setExampleId(ex.id)}
            >
              {ex.shortTitle}
            </button>
          ))}
        </div>
      </div>

      <div className="ca-example-banner">
        <div className="ca-example-banner-top">
          <strong>{example.title}</strong>
          <span className="ca-pill" data-tone={example.id === "create-x" ? "amber" : "teal"}>
            {example.contrastTag}
          </span>
        </div>
        <p>{example.summary}</p>
      </div>

      <div className="ca-stepper" role="tablist" aria-label="Intermediate representation stages">
        {PIPELINE_STAGES.map((stage, i) => (
          <button
            key={stage.id}
            type="button"
            role="tab"
            data-tone={stage.tone}
            aria-selected={i === stageIndex}
            onClick={() => setStageIndex(i)}
          >
            <span className="ca-step-dot">{stage.step}</span>
            <span>{stage.shortLabel}</span>
          </button>
        ))}
      </div>

      <div className="ca-ir-panel" role="tabpanel" aria-live="polite">
        {stageMeta.id === "ingestion" && <IngestionStageView data={example.stages.ingestion} />}
        {stageMeta.id === "evidence" && <EvidenceStageView data={example.stages.evidence} />}
        {stageMeta.id === "graph" && <GraphStageView data={example.stages.graph} />}
        {stageMeta.id === "kernel" && <KernelStageView data={example.stages.kernel} />}
        {stageMeta.id === "compiler" && <CompilerStageView data={example.stages.compiler} />}
      </div>

      <div className="ca-ir-foot">
        <div className="ca-links-row">
          <span className="ca-links-label">Verified in OnCo {ONCO_SHORT}:</span>
          {example.stages[stageMeta.id].sources.map((s) => (
            <DocLink key={s.label} href={s.href}>
              <code>{s.label}</code>
            </DocLink>
          ))}
        </div>
        <div className="ca-nav-btns">
          <button type="button" disabled={stageIndex === 0} onClick={() => setStageIndex((i) => Math.max(0, i - 1))}>
            <ArrowLeft size={14} aria-hidden="true" /> Previous
          </button>
          <button
            type="button"
            disabled={stageIndex === PIPELINE_STAGES.length - 1}
            onClick={() => setStageIndex((i) => Math.min(PIPELINE_STAGES.length - 1, i + 1))}
          >
            Next stage <ArrowRight size={14} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}

function CodeBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="ca-code-wrap">
      <div className="ca-code-bar">
        <span>{title}</span>
        <span>OnCo {ONCO_SHORT}</span>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function IngestionStageView({ data }: { data: WorkedExample["stages"]["ingestion"] }) {
  return (
    <>
      <div className="ca-ir-head">
        <span className="ca-ir-type">{data.irType}</span>
        <h3>{data.headline}</h3>
        <p>{data.explanation}</p>
      </div>
      <div className="ca-quote-box">
        <span className="ca-quote-label">
          {data.citation} · {data.sectionLabel}
        </span>
        <blockquote>“{data.quote}”</blockquote>
        <div className="ca-chip-row">
          {data.identifiers.map((id) => (
            <span key={id} className="ca-chip">
              {id}
            </span>
          ))}
          <span className="ca-chip">checked figures: {data.verifiedNumbers.join(", ")}</span>
        </div>
      </div>
      <ul className="ca-check-list">
        {data.checks.map((c) => (
          <li key={c}>
            <Check size={15} aria-hidden="true" />
            <span>{c}</span>
          </li>
        ))}
      </ul>
      <CodeBlock title={data.codeTitle} code={data.code} />
    </>
  );
}

function EvidenceStageView({ data }: { data: WorkedExample["stages"]["evidence"] }) {
  return (
    <>
      <div className="ca-ir-head">
        <span className="ca-ir-type">{data.irType}</span>
        <h3>{data.headline}</h3>
        <p>{data.explanation}</p>
      </div>
      <dl className="ca-fact-grid">
        {data.facts.map((f) => (
          <div key={f.label} className="ca-fact">
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
      <CodeBlock title={data.codeTitle} code={data.code} />
    </>
  );
}

function GraphStageView({ data }: { data: WorkedExample["stages"]["graph"] }) {
  return (
    <>
      <div className="ca-ir-head">
        <span className="ca-ir-type">{data.irType}</span>
        <h3>{data.headline}</h3>
        <p>{data.explanation}</p>
      </div>
      <div className="ca-cards-grid">
        {data.highlights.map((h) => (
          <div key={h.title} className="ca-mini-card" data-tone={h.tone}>
            <span>{h.badge}</span>
            <strong>{h.title}</strong>
            <p>{h.detail}</p>
          </div>
        ))}
      </div>
      <CodeBlock title={data.codeTitle} code={data.code} />
    </>
  );
}

function KernelStageView({ data }: { data: WorkedExample["stages"]["kernel"] }) {
  return (
    <>
      <div className="ca-ir-head">
        <span className="ca-ir-type">{data.irType}</span>
        <h3>{data.headline}</h3>
        <p>{data.explanation}</p>
      </div>
      <div className="ca-ledger-box">
        <div className="ca-ledger-head">
          <span>
            GRADE ledger for <code>{data.claimId}</code>
          </span>
          <span className="ca-tier-flow">
            <span className="ca-pill" data-tone="teal">
              start: {data.startTier}
            </span>
            <ArrowRight size={14} aria-hidden="true" />
            <span className="ca-pill" data-tone="amber">
              tier: {data.finalTier}
            </span>
          </span>
        </div>
        <ol className="ca-ledger-rows">
          {data.ledger.map((row) => (
            <li key={`${row.domain}-${row.reason}`}>
              <span className="ca-ledger-domain">{row.domain}</span>
              <span className="ca-ledger-step" data-down={row.steps > 0}>
                {row.steps > 0 ? `−${row.steps}` : "0"}
              </span>
              <span className="ca-ledger-reason">{row.reason}</span>
            </li>
          ))}
        </ol>
      </div>
      <dl className="ca-fact-grid" aria-label={data.extraTitle}>
        {data.extraItems.map((item) => (
          <div key={item.label} className="ca-fact">
            <dt>{item.label}</dt>
            <dd>{item.value}</dd>
          </div>
        ))}
      </dl>
      <CodeBlock title={data.codeTitle} code={data.code} />
    </>
  );
}

function CompilerStageView({ data }: { data: WorkedExample["stages"]["compiler"] }) {
  return (
    <>
      <div className="ca-ir-head">
        <span className="ca-ir-type">{data.irType}</span>
        <h3>{data.headline}</h3>
        <p>{data.explanation}</p>
      </div>
      <dl className="ca-fact-grid">
        {data.stats.map((s) => (
          <div key={s.label} className="ca-fact">
            <dt>{s.label}</dt>
            <dd>{s.value}</dd>
          </div>
        ))}
      </dl>
      <div className="ca-card-preview">
        <div className="ca-card-preview-top">
          <strong>{data.cardTitle}</strong>
          <span className="ca-pill" data-tone="amber">
            tier: {data.cardTier} ({data.cardTierRule})
          </span>
        </div>
        <blockquote>“{data.cardQuote}”</blockquote>
        <div className="ca-card-preview-meta">
          Source: {data.cardQuoteSource} · Reachability witness: <code>{data.witness}</code> · Branch program:{" "}
          <code>{data.programRel}</code>
        </div>
      </div>
      <CodeBlock title={data.codeTitle} code={data.code} />
    </>
  );
}

/** 3. Interactive Reasoning Kernel Architecture visual. */
function KernelArchitecture() {
  const [selectedId, setSelectedId] = useState("reasoner");
  const active = KERNEL_MODULES.find((m) => m.id === selectedId) ?? KERNEL_MODULES[0];

  const layers = [
    { key: "read" as const, title: "1. Read & detect" },
    { key: "evaluate" as const, title: "2. Grade & compare" },
    { key: "guard" as const, title: "3. Safety & project" },
  ];

  return (
    <div className="ca-viz" aria-label="Reasoning kernel module architecture">
      <div className="ca-viz-head">
        <span className="ca-viz-title">
          <Cpu size={16} aria-hidden="true" />
          Reasoning kernel modules (deterministic · no LLM · no numeric belief probabilities)
        </span>
        <span className="ca-viz-meta">Select a module to inspect</span>
      </div>

      <div className="ca-kernel-layers">
        {layers.map((layer) => (
          <div key={layer.key} className="ca-kernel-col">
            <div className="ca-kernel-col-head">{layer.title}</div>
            {KERNEL_MODULES.filter((m) => m.layer === layer.key).map((mod) => (
              <button
                key={mod.id}
                type="button"
                className="ca-mod-btn"
                aria-pressed={mod.id === active.id}
                onClick={() => setSelectedId(mod.id)}
              >
                <strong>{mod.name}</strong>
                <code>{mod.file}</code>
                <span>{mod.stat}</span>
              </button>
            ))}
          </div>
        ))}
      </div>

      <div className="ca-stage-detail" data-tone="amber" aria-live="polite">
        <div className="ca-stage-detail-head">
          <strong>{active.name}</strong>
          <span>{active.stat}</span>
        </div>
        <p>{active.role}</p>
        <dl className="ca-kv-grid">
          <div className="ca-kv">
            <dt>Module</dt>
            <dd>
              <DocLink href={active.href}>
                <code>src/lib/reasoning/{active.file}</code>
              </DocLink>
            </dd>
          </div>
          <div className="ca-kv">
            <dt>Key exports</dt>
            <dd>
              <code>{active.keyExports.join(", ")}</code>
            </dd>
          </div>
          <div className="ca-kv">
            <dt>Invariant</dt>
            <dd>{active.invariant}</dd>
          </div>
        </dl>
      </div>

      <div className="ca-bars-grid">
        <div className="ca-bar-card">
          <h3>Certainty tiers across 26,879 graded claims</h3>
          <div className="ca-stack-bar" aria-hidden="true">
            {KERNEL_TIERS.map((t) => (
              <span key={t.id} className="ca-stack-seg" data-tone={t.tone} style={{ width: `${t.pct}%` }} />
            ))}
          </div>
          <ul className="ca-legend">
            {KERNEL_TIERS.map((t) => (
              <li key={t.id}>
                <span className="ca-legend-name">
                  <span className="ca-swatch" data-tone={t.tone} aria-hidden="true" />
                  {t.label}
                </span>
                <span className="ca-legend-val">
                  {t.count.toLocaleString("en-US")} ({t.pct}%)
                </span>
              </li>
            ))}
          </ul>
        </div>
        <div className="ca-bar-card">
          <h3>Option pairs across 77 decision models (4,825 total)</h3>
          <div className="ca-stack-bar" aria-hidden="true">
            <span className="ca-stack-seg" data-tone="teal" style={{ width: "3.5%" }} />
            <span className="ca-stack-seg" data-tone="amber" style={{ width: "96.5%" }} />
          </div>
          <ul className="ca-legend">
            <li>
              <span className="ca-legend-name">
                <span className="ca-swatch" data-tone="teal" aria-hidden="true" />
                Head-to-head trial comparison
              </span>
              <span className="ca-legend-val">171 (3.5%)</span>
            </li>
            <li>
              <span className="ca-legend-name">
                <span className="ca-swatch" data-tone="amber" aria-hidden="true" />
                Left incomparable (no cross-trial ranking)
              </span>
              <span className="ca-legend-val">4,654 (96.5%)</span>
            </li>
          </ul>
          <p style={{ margin: 0, fontSize: "12.5px", color: "var(--lp-muted)" }}>
            Fewer than 1 in 5 claims reach moderate or high (9,574 of 29,208 lines are single-arm, capped at low), and
            96% of option pairs remain explicitly unranked.
          </p>
        </div>
      </div>
    </div>
  );
}

/** 4. Interactive Decision Compiler visual + live m/d/o EligibilityProgram evaluator. */
function CompilerArchitecture() {
  const [answers, setAnswers] = useState<Record<CompilerQuestion["id"], string>>({
    surgery: "no",
    treatment: "together",
    driver: "neither",
    pdl1: "unknown",
  });

  const activeIndices = new Set<number>();
  const codes: { q: CompilerQuestion; code: "m" | "d" | "o"; label: string }[] = [];

  for (const q of PACIFIC_QUESTIONS) {
    const idx = q.options.findIndex((o) => o.value === answers[q.id]);
    const safeIdx = idx >= 0 ? idx : 0;
    activeIndices.add(q.offset + safeIdx);
    const opt = q.options[safeIdx];
    codes.push({ q, code: opt.code, label: opt.label });
  }

  const contradicted = codes.filter((c) => c.code === "d");
  const openQuestions = codes.filter((c) => c.code === "o");
  const verdict =
    contradicted.length > 0
      ? {
          state: "ineligible" as const,
          tone: "rose" as const,
          detail: `Card hidden — contradicted by ${contradicted.map((c) => c.q.label).join(", ")} (at least one 'd').`,
        }
      : openQuestions.length > 0
        ? {
            state: "undetermined" as const,
            tone: "amber" as const,
            detail: `Card shown as waiting on: ${openQuestions.map((c) => c.q.label).join(", ")} (no 'd', at least one 'o').`,
          }
        : {
            state: "applies" as const,
            tone: "teal" as const,
            detail: "Card shown as applying outright (every selected answer evaluates to 'm').",
          };

  return (
    <div className="ca-viz" aria-label="Decision compiler pipeline and interactive EligibilityProgram evaluator">
      <div className="ca-viz-head">
        <span className="ca-viz-title">
          <ShieldAlert size={16} aria-hidden="true" />
          Decision compiler lowering pipeline (76 served aids · 0 hand-written)
        </span>
        <span className="ca-viz-meta">All 943 cards traced to raw sources</span>
      </div>

      <div className="ca-comp-steps">
        {COMPILER_STAGES.map((st) => (
          <div key={st.step} className="ca-comp-step">
            <span className="ca-stage-num">Pass {st.step}</span>
            <strong>{st.title}</strong>
            <span className="ca-comp-stat">{st.stat}</span>
            <p>{st.detail}</p>
          </div>
        ))}
      </div>

      <div className="ca-eval">
        <div className="ca-eval-head">
          <strong>
            Live browser program: <code>siii-pacific</code> (<code>nsclc-stage3-decision</code>)
          </strong>
          <div className="ca-presets">
            <button
              type="button"
              onClick={() => setAnswers({ surgery: "no", treatment: "together", driver: "neither", pdl1: "high" })}
            >
              Witness (applies)
            </button>
            <button
              type="button"
              onClick={() => setAnswers({ surgery: "no", treatment: "together", driver: "neither", pdl1: "unknown" })}
            >
              PD-L1 unknown
            </button>
            <button
              type="button"
              onClick={() => setAnswers({ surgery: "no", treatment: "together", driver: "egfr", pdl1: "high" })}
            >
              EGFR+ (ineligible)
            </button>
          </div>
        </div>

        <div className="ca-rel-strip" aria-label="Compiled m, d, o eligibility character string for siii-pacific">
          <span className="ca-rel-prefix">rel:</span>
          {PACIFIC_REL_SLOTS.map(({ key, idx, code }) => (
            <span
              key={key}
              className="ca-rel-char"
              data-code={code}
              data-active={activeIndices.has(idx)}
              title={`Index ${idx}: ${code === "m" ? "m (inside branch)" : code === "d" ? "d (contradicts branch)" : "o (leaves dimension open)"}`}
            >
              {code}
            </span>
          ))}
        </div>

        <div className="ca-q-grid">
          {PACIFIC_QUESTIONS.map((q) => (
            <div key={q.id} className="ca-q-card">
              <fieldset>
                <legend>{q.label}</legend>
                <div className="ca-q-opts">
                  {q.options.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className="ca-q-opt"
                      aria-pressed={answers[q.id] === opt.value}
                      onClick={() => setAnswers((prev) => ({ ...prev, [q.id]: opt.value }))}
                    >
                      <span>{opt.label}</span>
                      <span className="ca-q-code" data-code={opt.code}>
                        {opt.code}
                      </span>
                    </button>
                  ))}
                </div>
              </fieldset>
            </div>
          ))}
        </div>

        <div className="ca-eval-verdict" data-tone={verdict.tone} aria-live="polite">
          <strong>runProgram → {verdict.state}</strong>
          <span>{verdict.detail}</span>
        </div>
      </div>

      <div className="ca-safety-strip">
        <span>
          <strong>Compiled safety rules:</strong> 198 declarative rules in{" "}
          <DocLink href={oncoBlob("src/lib/reasoning/safety-rules-compiled.ts")}>
            <code>safety-rules-compiled.ts</code>
          </DocLink>{" "}
          (106 warning · 75 hold · 17 contraindicated across 7 families, SHA-256 pinned in{" "}
          <DocLink href={oncoBlob("src/lib/reasoning/proof-v2.ts")}>
            <code>proof-v2.ts</code>
          </DocLink>
          ).
        </span>
        <DocLink href="/claims/docs/compiler">Read the compiler doc</DocLink>
      </div>
    </div>
  );
}

/** Upgraded interactive top half of /claims/docs/architecture. */
export default function ClaimsArchitectureDoc() {
  useEffect(() => {
    if (!location.hash) return;
    let id = location.hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* look up raw id */ }
    document.getElementById(id)?.scrollIntoView();
  }, []);
  return (
    <>
      <p>
        OnCo is a public oncology reference in which every figure traces back to the exact sentence of the paper, label,
        or guideline it was read from. End to end, the system transforms{" "}
        <strong>papers → evidence IR → argument graph IR → reasoning kernel → compiled decision aids</strong>, keeping
        each intermediate representation typed, inspectable, and verified by deterministic checks. Each part has a
        dedicated document, and the <a href="#measured-scale">measured scale</a> table below gives the size of every
        part at OnCo <code>{ONCO_MEASURED}</code> with the command that reproduces it.
      </p>

      <h2 id="the-parts">The parts</h2>
      <p>
        Select any stage in the pipeline to inspect its input and output intermediate representations (IRs), its core
        invariant, and the source files at commit <code>{ONCO_SHORT}</code>.
      </p>
      <PipelineMap />

      <div className="cd-table">
        <table>
          <thead>
            <tr>
              <th>Part</th>
              <th>What it is</th>
              <th>Document</th>
            </tr>
          </thead>
          <tbody>
            {PARTS_TABLE.map((row) => (
              <tr key={row.part}>
                <td>{row.part}</td>
                <td>{row.what}</td>
                <td>
                  <DocLink href={row.href}>{row.doc}</DocLink>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2 id="intermediate-representations">End-to-end IR trace: two real examples</h2>
      <p>
        Every clinical claim and decision card passes through five concrete intermediate representations. Switch between
        two contrasting real traces from OnCo <code>{ONCO_SHORT}</code> — an abstract-extracted{" "}
        <strong>CREATE-X</strong> subgroup carried across eras by a typed translation claim, and a full-text{" "}
        <strong>PACIFIC</strong> 5-year result lowered into a three-valued Stage III lung decision aid — and step
        through their actual records.
      </p>
      <IrStageExplorer />

      <h2 id="reasoning-kernel">How the reasoning kernel works</h2>
      <p>
        “Kernel” is a role played by several pure TypeScript modules under{" "}
        <DocLink href={oncoBlob("src/lib/reasoning/projection.ts")}>
          <code>src/lib/reasoning/</code>
        </DocLink>
        , not a single file — only <code>projection.ts</code> carries the word in its header (“the claim projection
        kernel”), and it grades nothing itself. Together, these modules form a deterministic program over the graph: no
        language model is called, no numeric probability is assigned to belief, and pairs without a head-to-head trial
        remain explicitly incomparable. See <a href="/claims/docs/kernel">The reasoning kernel</a> for the full
        specification.
      </p>
      <KernelArchitecture />

      <h2 id="decision-compiler">How the decision compiler works</h2>
      <p>
        Decision aids are never written by hand.{" "}
        <DocLink href={oncoBlob("src/lib/reasoning/decision-compiler.ts")}>
          <code>compileDecisionModelToTool</code>
        </DocLink>{" "}
        lowers decision models and projected claims into browser-ready JSON aids, enforces 64 compile-time invariant
        checks so slices cannot drift from their UI, proves every card reachable via bounded guided search (up to
        2,000,000 steps without enumerating millions of answer sets), and emits a compact <code>m</code>/<code>d</code>/
        <code>o</code> eligibility program that runs in the browser with zero graph imports. See{" "}
        <a href="/claims/docs/compiler">The decision compiler</a> for details.
      </p>
      <CompilerArchitecture />
    </>
  );
}
