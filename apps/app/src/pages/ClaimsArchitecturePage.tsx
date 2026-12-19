import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Code2, Cpu, Layers, ShieldAlert, Workflow, X } from "lucide-react";
import { adoptStyles } from "../lazy-styles";
import { JsonCode, PseudoCode, SourceCodeLines, type JsonValueRef } from "./claims-json-code";
import {
  COMPILER_STAGES,
  DOWNSTREAM_SURFACES,
  KERNEL_MODULES,
  KERNEL_TIERS,
  ONCO_MEASURED,
  ONCO_SHORT,
  PACIFIC_QUESTIONS,
  PIPELINE_STAGES,
  PSEUDOCODE_COMPILE,
  PSEUDOCODE_ELIGIBILITY,
  PSEUDOCODE_GRADE_CLAIM,
  PSEUDOCODE_RUN_PROGRAM,
  oncoBlob,
  type CompilerQuestion,
  type PipelineStage,
  type StructuredCard,
  type WorkedExample,
} from "./claims-architecture-data";
import archStyles from "./claims-architecture.css?inline";

adoptStyles("claims-architecture", archStyles);

type ArchitecturePayload = {
  refs: Readonly<Record<string, JsonValueRef>>;
  examples: readonly WorkedExample[];
};

let cachedPayload: ArchitecturePayload | undefined;
let payloadStarted = false;
const payloadListeners = new Set<() => void>();

function loadPayload() {
  if (payloadStarted || typeof fetch !== "function") return;
  payloadStarted = true;
  void fetch("/claims-docs-architecture-refs.json")
    .then((res) => (res.ok ? (res.json() as Promise<ArchitecturePayload>) : { refs: {}, examples: [] }))
    .catch(() => ({ refs: {}, examples: [] }))
    .then((data) => {
      cachedPayload = data;
      for (const listener of payloadListeners) listener();
    });
}

function subscribePayload(listener: () => void) {
  payloadListeners.add(listener);
  loadPayload();
  return () => {
    payloadListeners.delete(listener);
  };
}

function useArchitecturePayload(): ArchitecturePayload | undefined {
  return useSyncExternalStore(subscribePayload, () => cachedPayload, () => undefined);
}

const PACIFIC_REL_SLOTS = PACIFIC_QUESTIONS.flatMap((q) =>
  q.options.map((opt, i) => ({ key: `${q.id}-${opt.value}`, idx: q.offset + i, code: opt.code })),
);

const ONCO_BLOB_RE = /^https:\/\/github\.com\/jasonLaster\/OnCo\/blob\/[^/]+\/([^#]+)/;

function resolveRefIdForHref(
  href: string,
  valueRefs?: Readonly<Record<string, JsonValueRef>>,
): string | undefined {
  if (!valueRefs) return undefined;
  const repoPath = ONCO_BLOB_RE.exec(href)?.[1];
  if (repoPath && valueRefs[repoPath] && valueRefs[repoPath].href === href) return repoPath;
  for (const [id, ref] of Object.entries(valueRefs)) {
    if (ref.href === href && ref.source) return id;
  }
  if (repoPath && valueRefs[repoPath]?.source) return repoPath;
  return undefined;
}

function DocLink({
  href,
  children,
  valueRefs,
  onSelectRef,
}: {
  href: string;
  children: ReactNode;
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
  onSelectRef?: (id: string, ref: JsonValueRef) => void;
}) {
  const external = /^https?:/.test(href);
  const resolvedId = onSelectRef ? resolveRefIdForHref(href, valueRefs) : undefined;
  const resolvedRef = resolvedId && valueRefs ? valueRefs[resolvedId] : undefined;
  return (
    <a
      href={href}
      title={resolvedRef ? "Click to open in source & graph inspector · ⌘-click for GitHub" : undefined}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      onClick={
        resolvedId && resolvedRef && onSelectRef
          ? (e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onSelectRef(resolvedId, resolvedRef);
            }
          : undefined
      }
    >
      {children}
      {external && <ArrowUpRight size={13} aria-hidden="true" />}
    </a>
  );
}

/** 1. End-to-end pipeline overview ("The parts"). */
function PipelineMap({
  valueRefs,
  onSelectRef,
}: {
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
  onSelectRef?: (id: string, ref: JsonValueRef) => void;
}) {
  const [selectedId, setSelectedId] = useState<PipelineStage["id"]>("ingestion");
  const active = PIPELINE_STAGES.find((s) => s.id === selectedId) ?? PIPELINE_STAGES[0];

  return (
    <div className="ca-viz" aria-label="OnCo end-to-end transformation pipeline">
      <div className="ca-viz-head">
        <span className="ca-viz-title">
          <Workflow size={16} aria-hidden="true" />
          Papers → evidence → argument graph → kernel → compiled decisions
        </span>
        <span className="ca-viz-meta">Select any part to inspect · counts at {ONCO_MEASURED}</span>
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
            <dt>Reads (Input IR)</dt>
            <dd>{active.inputIr}</dd>
          </div>
          <div className="ca-kv">
            <dt>Emits (Output IR)</dt>
            <dd>{active.outputIr}</dd>
          </div>
          <div className="ca-kv">
            <dt>Enforced invariant</dt>
            <dd>{active.invariant}</dd>
          </div>
        </dl>
        <div className="ca-links-row">
          <DocLink href={active.docHref}>Read {active.docLabel} →</DocLink>
          <span className="ca-links-label">Code at {ONCO_SHORT}:</span>
          {active.files.map((f) => (
            <DocLink key={f.label} href={f.href} valueRefs={valueRefs} onSelectRef={onSelectRef}>
              <code>{f.label}</code>
            </DocLink>
          ))}
        </div>
      </div>

      <div className="ca-surfaces">
        <div className="ca-surfaces-kicker">Downstream surfaces built from these IRs</div>
        <div className="ca-surfaces-grid">
          {DOWNSTREAM_SURFACES.map((surface) => {
            const external = /^https?:/.test(surface.href);
            return (
              <a
                key={surface.name}
                className="ca-surface-card"
                href={surface.href}
                {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              >
                <strong>{surface.name}</strong>
                <span>{surface.detail}</span>
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/** Highlight verified numbers inside a verbatim paper quotation. */
function HighlightedQuote({ text, numbers }: { text: string; numbers: string[] }) {
  const escaped = numbers.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = text.split(new RegExp(`(${escaped.join("|")})`, "g"));
  const numSet = new Set(numbers);
  let offset = 0;
  return (
    <>
      {parts.map((part) => {
        const key = `${offset}-${part.slice(0, 12)}`;
        offset += part.length;
        return numSet.has(part) ? <mark key={key}>{part}</mark> : <span key={key}>{part}</span>;
      })}
    </>
  );
}

function CodeBlock({
  title,
  code,
  sources,
  valueRefs,
  onSelectRef,
}: {
  title: string;
  code: string;
  sources?: { label: string; href: string }[];
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
  onSelectRef?: (id: string, ref: JsonValueRef) => void;
}) {
  return (
    <div className="ca-code-wrap">
      <div className="ca-code-head">
        <span>{title}</span>
        {sources && sources.length > 0 && (
          <span className="ca-code-sources">
            {sources.map((s) => (
              <DocLink key={s.label} href={s.href} valueRefs={valueRefs} onSelectRef={onSelectRef}>
                <code>{s.label}</code>
              </DocLink>
            ))}
          </span>
        )}
      </div>
      <pre>
        <code>
          <JsonCode code={code} valueRefs={valueRefs} onSelectRef={onSelectRef} />
        </code>
      </pre>
    </div>
  );
}

function PseudoBlock({ title, code }: { title: string; code: string }) {
  return (
    <div className="ca-pseudo-wrap">
      <div className="ca-pseudo-head">
        <Code2 size={14} aria-hidden="true" />
        <span>{title}</span>
      </div>
      <pre>
        <code>
          <PseudoCode code={code} />
        </code>
      </pre>
    </div>
  );
}

function JsonOverviewTabs({
  label,
  codeTitle,
  code,
  sources,
  valueRefs,
  onSelectRef,
  overview,
}: {
  label: string;
  codeTitle: string;
  code: string;
  sources: { label: string; href: string }[];
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
  onSelectRef?: (id: string, ref: JsonValueRef) => void;
  overview: ReactNode;
}) {
  const [view, setView] = useState<"json" | "overview">("json");
  return (
    <div className="ca-tabs-box">
      <div className="ca-tabs-bar">
        <div className="ca-tabs-list" role="tablist" aria-label={label}>
          <button
            type="button"
            role="tab"
            aria-selected={view === "json"}
            onClick={() => setView("json")}
          >
            JSON
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === "overview"}
            onClick={() => setView("overview")}
          >
            Overview
          </button>
        </div>
        <span className="ca-tabs-sources">
          {sources.map((s) => (
            <DocLink key={s.label} href={s.href} valueRefs={valueRefs} onSelectRef={onSelectRef}>
              <code>{s.label}</code>
            </DocLink>
          ))}
        </span>
      </div>
      {view === "json" ? (
        <div role="tabpanel">
          <CodeBlock title={codeTitle} code={code} valueRefs={valueRefs} onSelectRef={onSelectRef} />
        </div>
      ) : (
        <div className="ca-overview-panel" role="tabpanel">
          {overview}
        </div>
      )}
    </div>
  );
}

function CardsGrid({ cards }: { cards: readonly StructuredCard[] }) {
  return (
    <div className="ca-cards-grid">
      {cards.map((card) => (
        <div key={card.title} className="ca-mini-card" data-tone={card.tone}>
          <div className="ca-mini-head">
            <span className="ca-mini-badge">{card.badge}</span>
            {card.tag && <span className="ca-mini-tag">{card.tag}</span>}
          </div>
          <strong className="ca-mini-id">{card.title}</strong>
          <dl className="ca-mini-meta">
            {card.fields.map(([k, val]) => (
              <div key={k} className="ca-mini-row">
                <dt>{k}</dt>
                <dd>{val}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </div>
  );
}

function StoryStep({
  step,
  tone,
  stage,
  title,
  children,
}: {
  step: number;
  tone: "teal" | "accent" | "violet" | "amber" | "rose";
  stage: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="ca-story-step" data-tone={tone}>
      <div className="ca-story-step-head">
        <span className="ca-story-badge">
          Step {step} · {stage}
        </span>
        <h3>{title}</h3>
      </div>
      <div className="ca-story-step-body">{children}</div>
    </section>
  );
}

function StoryWalkthrough({
  example,
  narratives,
  kernelPseudo,
  compilerPseudo,
  valueRefs,
  onSelectRef,
}: {
  example: WorkedExample;
  narratives: {
    ingestion: ReactNode;
    evidence: ReactNode;
    graph: ReactNode;
    kernel: ReactNode;
    compiler: ReactNode;
  };
  kernelPseudo: { title: string; code: string };
  compilerPseudo?: { title: string; code: string };
  valueRefs?: Readonly<Record<string, JsonValueRef>>;
  onSelectRef?: (id: string, ref: JsonValueRef) => void;
}) {
  const { ingestion, evidence, graph, kernel, compiler } = example.stages;
  return (
    <div className="ca-story-flow">
      <StoryStep step={1} tone="teal" stage="Ingestion" title={ingestion.headline}>
        <div className="ca-prose">{narratives.ingestion}</div>
        <div className="ca-quote-box">
          <div className="ca-quote-meta">
            <span>
              <strong>{ingestion.citation}</strong> · {ingestion.sectionLabel}
            </span>
            <span className="ca-quote-tags">
              {ingestion.identifiers.map((id) => (
                <code key={id}>{id}</code>
              ))}
            </span>
          </div>
          <blockquote>
            “<HighlightedQuote text={ingestion.quote} numbers={ingestion.verifiedNumbers} />”
          </blockquote>
          <div className="ca-quote-note">
            Highlighted figures are checked verbatim against the source text before the row can merge.
          </div>
        </div>
        <ul className="ca-check-list">
          {ingestion.checks.map((c) => (
            <li key={c}>
              <Check size={15} aria-hidden="true" />
              <span>{c}</span>
            </li>
          ))}
        </ul>
        <CodeBlock
          title={ingestion.codeTitle}
          code={ingestion.code}
          sources={ingestion.sources}
          valueRefs={valueRefs}
          onSelectRef={onSelectRef}
        />
      </StoryStep>

      <StoryStep step={2} tone="accent" stage="Evidence IR" title={evidence.headline}>
        <div className="ca-prose">{narratives.evidence}</div>
        <JsonOverviewTabs
          label={`${example.id} evidence IR view`}
          codeTitle={evidence.codeTitle}
          code={evidence.code}
          sources={evidence.sources}
          valueRefs={valueRefs}
          onSelectRef={onSelectRef}
          overview={<CardsGrid cards={evidence.cards} />}
        />
      </StoryStep>

      <StoryStep step={3} tone="violet" stage="Argument graph" title={graph.headline}>
        <div className="ca-prose">{narratives.graph}</div>
        <JsonOverviewTabs
          label={`${example.id} argument graph view`}
          codeTitle={graph.codeTitle}
          code={graph.code}
          sources={graph.sources}
          valueRefs={valueRefs}
          onSelectRef={onSelectRef}
          overview={<CardsGrid cards={graph.cards} />}
        />
      </StoryStep>

      <StoryStep step={4} tone="amber" stage="Reasoning kernel" title={kernel.headline}>
        <div className="ca-prose">{narratives.kernel}</div>
        <PseudoBlock title={kernelPseudo.title} code={kernelPseudo.code} />
        <div className="ca-ledger-box">
          <div className="ca-ledger-head">
            <span>
              GRADE ledger for <code>{kernel.claimId}</code>
            </span>
            <span className="ca-tier-flow">
              <span className="ca-pill" data-tone="teal">
                start: {kernel.startTier}
              </span>
              <ArrowRight size={14} aria-hidden="true" />
              <span className="ca-pill" data-tone="amber">
                tier: {kernel.finalTier}
              </span>
            </span>
          </div>
          <ol className="ca-ledger-rows">
            {kernel.ledger.map((row) => (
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
        <dl className="ca-fact-grid" aria-label={kernel.extraTitle}>
          {kernel.extraItems.map((item) => (
            <div key={item.label} className="ca-fact">
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
        <CodeBlock
          title={kernel.codeTitle}
          code={kernel.code}
          sources={kernel.sources}
          valueRefs={valueRefs}
          onSelectRef={onSelectRef}
        />
      </StoryStep>

      <StoryStep step={5} tone="rose" stage="Decision compiler" title={compiler.headline}>
        <div className="ca-prose">{narratives.compiler}</div>
        <JsonOverviewTabs
          label={`${example.id} decision compiler view`}
          codeTitle={compiler.codeTitle}
          code={compiler.code}
          sources={compiler.sources}
          valueRefs={valueRefs}
          onSelectRef={onSelectRef}
          overview={
            <>
              {compilerPseudo && <PseudoBlock title={compilerPseudo.title} code={compilerPseudo.code} />}
              <CardsGrid cards={compiler.cards} />
              <div className="ca-card-preview">
                <div className="ca-card-preview-top">
                  <strong>{compiler.cardTitle}</strong>
                  <span className="ca-pill" data-tone="amber">
                    tier: {compiler.cardTier} ({compiler.cardTierRule})
                  </span>
                </div>
                <blockquote>“{compiler.cardQuote}”</blockquote>
                <div className="ca-card-preview-meta">
                  Source: {compiler.cardQuoteSource} · Reachability witness: <code>{compiler.witness}</code> · Branch
                  program: <code>{compiler.programRel}</code>
                </div>
              </div>
            </>
          }
        />
      </StoryStep>
    </div>
  );
}

/** Interactive Reasoning Kernel module visual — mounted on /claims/docs/kernel. */
export function KernelArchitectureSection() {
  const [selectedId, setSelectedId] = useState("reasoner");
  const active = KERNEL_MODULES.find((m) => m.id === selectedId) ?? KERNEL_MODULES[0];

  const layers = [
    { key: "read" as const, title: "1. Read & detect" },
    { key: "evaluate" as const, title: "2. Grade & compare" },
    { key: "guard" as const, title: "3. Safety & project" },
  ];

  return (
    <section id="reasoning-kernel" className="ca-subpage-visual">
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

        <div className="ca-mod-detail" aria-live="polite">
          <div className="ca-mod-detail-head">
            <strong>{active.name}</strong>
            <DocLink href={active.href}>
              <code>src/lib/reasoning/{active.file}</code>
            </DocLink>
          </div>
          <p>{active.role}</p>
          <div className="ca-mod-exports">
            <span className="ca-links-label">Key exports:</span>
            {active.keyExports.map((ex) => (
              <code key={ex}>{ex}</code>
            ))}
          </div>
          <div className="ca-mod-inv">
            <ShieldAlert size={15} aria-hidden="true" />
            <span>
              <strong>Invariant:</strong> {active.invariant}
            </span>
          </div>
        </div>

        <div className="ca-tiers-box">
          <div className="ca-tiers-head">
            <strong>Measured certainty grades across all 26,879 claims (commit {ONCO_MEASURED})</strong>
            <span>4,825 option pairs: 171 head-to-head (3.5%) · 4,654 incomparable (96.5%)</span>
          </div>
          <div className="ca-bar" aria-hidden="true">
            {KERNEL_TIERS.map((t) => (
              <span key={t.id} data-tone={t.tone} style={{ flexGrow: t.count }} />
            ))}
          </div>
          <ul className="ca-tier-legend">
            {KERNEL_TIERS.map((t) => (
              <li key={t.id} data-tone={t.tone}>
                <span className="ca-legend-name">
                  <span className="ca-swatch" />
                  {t.label}
                </span>
                <span className="ca-legend-val">
                  {t.count.toLocaleString()} ({t.pct}%)
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}

/** Interactive Decision Compiler visual + live m/d/o evaluator — mounted on /claims/docs/compiler. */
export function CompilerArchitectureSection() {
  const [answers, setAnswers] = useState<Record<CompilerQuestion["id"], string>>({
    surgery: "no",
    treatment: "together",
    driver: "neither",
    pdl1: "unknown",
  });

  const selected = PACIFIC_QUESTIONS.map((q) => {
    const optIndex = q.options.findIndex((o) => o.value === answers[q.id]);
    const idx = optIndex >= 0 ? optIndex : 0;
    return { question: q, option: q.options[idx], flatIndex: q.offset + idx };
  });

  const activeIndices = new Set(selected.map((s) => s.flatIndex));
  const disqualifiers = selected.filter((s) => s.option.code === "d");
  const openOnes = selected.filter((s) => s.option.code === "o");

  const verdict: { state: "applies" | "undetermined" | "ineligible"; tone: string; detail: string } =
    disqualifiers.length > 0
      ? {
          state: "ineligible",
          tone: "rose",
          detail: `Contradicted by ${disqualifiers.map((d) => `${d.question.label}: "${d.option.label}" (d)`).join("; ")}.`,
        }
      : openOnes.length > 0
        ? {
            state: "undetermined",
            tone: "amber",
            detail: `Still waiting on ${openOnes.map((o) => `${o.question.label} (o)`).join(", ")} — never guesses applies or ineligible.`,
          }
        : {
            state: "applies",
            tone: "teal",
            detail:
              "Every selected answer maps to m (inside branch) — matches the compiler's verified reachability witness.",
          };

  return (
    <section id="decision-compiler" className="ca-subpage-visual">
      <div className="ca-viz" aria-label="Decision compiler pipeline and interactive EligibilityProgram evaluator">
        <div className="ca-viz-head">
          <span className="ca-viz-title">
            <Layers size={16} aria-hidden="true" />
            Decision compiler: 77 models → 76 compiled aids
          </span>
          <span className="ca-viz-meta">943 cards · 2,571 quotes · 0 browser graph imports</span>
        </div>

        <div className="ca-comp-steps">
          {COMPILER_STAGES.map((step) => (
            <div key={step.title} className="ca-comp-step">
              <strong>{step.title}</strong>
              <span className="ca-comp-stat">{step.stat}</span>
              <p>{step.detail}</p>
            </div>
          ))}
        </div>

        <div className="ca-eval">
          <div className="ca-eval-head">
            <strong>
              Live browser program: <code>siii-pacific</code> in <code>nsclc-stage3-decision</code>
            </strong>
            <div className="ca-presets">
              <button
                type="button"
                onClick={() =>
                  setAnswers({ surgery: "no", treatment: "together", driver: "neither", pdl1: "unknown" })
                }
              >
                PD-L1 unknown (undetermined)
              </button>
              <button
                type="button"
                onClick={() => setAnswers({ surgery: "no", treatment: "together", driver: "neither", pdl1: "high" })}
              >
                Witness (applies)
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
        </div>
      </div>
    </section>
  );
}

function incomingEdgesOf(activeId: string, valueRefs: Readonly<Record<string, JsonValueRef>>) {
  const result: { rel: string; nodeId: string }[] = [];
  for (const [otherId, other] of Object.entries(valueRefs)) {
    if (otherId === activeId || !other.edges) continue;
    for (const edge of other.edges) {
      if (edge.to === activeId) result.push({ rel: edge.rel, nodeId: otherId });
    }
  }
  return result;
}

function InspectorEdgeList({
  label,
  items,
  valueRefs,
  onNavigate,
}: {
  label: string;
  items: readonly { rel: string; nodeId: string }[];
  valueRefs: Readonly<Record<string, JsonValueRef>>;
  onNavigate: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="ca-insp-edge-group">
      <div className="ca-insp-edge-label">
        {label} ({items.length})
      </div>
      <div className="ca-insp-edge-list">
        {items.map((item) => {
          const target = valueRefs[item.nodeId];
          if (!target) return null;
          const inspectable = Boolean(target.source || (target.edges && target.edges.length > 0));
          return (
            <button
              key={`${item.rel}-${item.nodeId}`}
              type="button"
              className="ca-insp-edge-btn"
              data-tone={target.tone ?? "accent"}
              disabled={!inspectable}
              onClick={() => onNavigate(item.nodeId)}
            >
              <span className="ca-insp-rel">{item.rel}</span>
              <span className="ca-insp-edge-main">
                <code>{item.nodeId}</code>
                <span>{target.kind}</span>
              </span>
              <ArrowRight size={14} className="ca-insp-edge-arrow" aria-hidden="true" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

function InspectorBar({
  history,
  index,
  onJumpHistory,
  onClose,
}: {
  history: string[];
  index: number;
  onJumpHistory: (nextIndex: number) => void;
  onClose: () => void;
}) {
  const crumbsStart = Math.max(0, index - 2);
  return (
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

      <ol className="ca-insp-crumbs" aria-label="Visited graph nodes">
        {history.slice(crumbsStart, index + 1).map((id, offset) => {
          const absIdx = crumbsStart + offset;
          return (
            <li key={`${absIdx}-${id}`}>
              {offset > 0 && (
                <span className="ca-insp-sep" aria-hidden="true">
                  /
                </span>
              )}
              {absIdx === index ? (
                <span className="ca-insp-crumb-cur">{id}</span>
              ) : (
                <button type="button" className="ca-insp-crumb" onClick={() => onJumpHistory(absIdx)}>
                  {id}
                </button>
              )}
            </li>
          );
        })}
      </ol>

      <button type="button" className="ca-insp-icon-btn" aria-label="Close inspector" onClick={onClose}>
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

type LineageStop = {
  id: string;
  stage: string;
  label: string;
  sub: string;
  tone: "teal" | "accent" | "violet" | "amber" | "rose";
};

const LINEAGE_CHAINS: Record<"create-x" | "pacific", readonly LineageStop[]> = {
  "create-x": [
    { id: "paper-create-x-adjuvant-capecitabine-nejm-2017", stage: "1 · Paper", label: "CREATE-X (NEJM)", sub: "PMID 28564564", tone: "teal" },
    { id: "src/data/paper-results-tnbc-residual-2026-12.json", stage: "1–2 · Results JSON", label: "paper-results-tnbc…json", sub: "create-x-os-hr-tnbc", tone: "accent" },
    { id: "src/lib/paper-result.ts", stage: "2 · Schema", label: "paper-result.ts", sub: "PaperResultSchema", tone: "accent" },
    { id: "src/data/reasoning/tnbc-residual/bindings.ts", stage: "2 · Bindings", label: "tnbc-residual/bindings.ts", sub: "capecitabine → OS", tone: "accent" },
    { id: "capecitabine-effect-carries-over-after-io", stage: "3 · Claim", label: "claims-capecitabine.ts", sub: "post-IO translation", tone: "violet" },
    { id: "ratio-holds-after-io", stage: "3 · Assumption", label: "ratio-holds-after-io", sub: "effect-homogeneity", tone: "amber" },
    { id: "capecitabine-after-io-extrapolation-untested", stage: "3 · Defeater", label: "tnbc-residual/defeaters.ts", sub: "open undercutting", tone: "rose" },
    { id: "src/lib/reasoning/reasoner.ts", stage: "4 · Kernel", label: "reasoner.ts", sub: "gradeClaim()", tone: "amber" },
    { id: "src/data/compiled-tools/tnbc-after-chemotherapy.ts", stage: "5 · Compiler", label: "tnbc-after-chemo…ts", sub: "11 cards · 2.3 KB", tone: "rose" },
  ],
  pacific: [
    { id: "paper-spigel-pacific-five-year-survival-jco-2022", stage: "1 · Paper", label: "PACIFIC 5y (JCO)", sub: "PMC9015199", tone: "teal" },
    { id: "src/data/paper-results-lung.json", stage: "1–2 · Results JSON", label: "paper-results-lung.json", sub: "wave9h-pacific-os-hr", tone: "accent" },
    { id: "src/data/paper-results.ts", stage: "2 · Merger", label: "paper-results.ts", sub: "byPmid + legacy IDs", tone: "accent" },
    { id: "src/data/reasoning/nsclc-stage3/inputs.ts", stage: "2 · Lineage", label: "nsclc-stage3/inputs.ts", sub: "supersedes cut", tone: "accent" },
    { id: "siii-pacific", stage: "3 · Decision", label: "nsclc-stage3/decision.ts", sub: "NICE PD-L1 ≥ 1%", tone: "violet" },
    { id: "ild-checkpoint", stage: "4 · Safety Gate", label: "patient-safety.ts", sub: "priorIld warning", tone: "amber" },
    { id: "src/lib/reasoning/decision.ts", stage: "4 · Eligibility", label: "decision.ts", sub: "3-valued eligibilityOf", tone: "amber" },
    { id: "src/lib/compiled-decision-tools.ts", stage: "5 · Compiler", label: "compiled-decision-tools.ts", sub: "240 sets → 11 cards", tone: "rose" },
    { id: "src/lib/decision-tool-core.ts", stage: "5 · Runtime", label: "decision-tool-core.ts", sub: "mdodmddoddmommdo", tone: "rose" },
  ],
};

function inferChain(id: string): "create-x" | "pacific" {
  return /pacific|siii|nsclc|lung|durvalumab|ild|mdod|35108059|PMC9015199|compiled-decision-tools|decision-tool-core|decision\.ts/.test(id)
    ? "pacific"
    : "create-x";
}

function LineageRail({
  activeId,
  chain,
  onChangeChain,
  onNavigate,
}: {
  activeId: string;
  chain: "create-x" | "pacific";
  onChangeChain: (c: "create-x" | "pacific") => void;
  onNavigate: (id: string) => void;
}) {
  const stops = LINEAGE_CHAINS[chain];
  return (
    <nav className="ca-insp-spine" aria-label="5-stage pipeline lineage">
      <div className="ca-insp-spine-top">
        <span className="ca-insp-spine-kicker">5-Stage Lineage</span>
        <div className="ca-insp-chain-sw" role="group" aria-label="Select lineage trace">
          <button type="button" aria-pressed={chain === "create-x"} onClick={() => onChangeChain("create-x")}>
            CREATE-X
          </button>
          <button type="button" aria-pressed={chain === "pacific"} onClick={() => onChangeChain("pacific")}>
            PACIFIC
          </button>
        </div>
      </div>
      <ol className="ca-insp-spine-list">
        {stops.map((stop) => {
          const isCurrent =
            stop.id === activeId ||
            (stop.id === "src/data/paper-results-tnbc-residual-2026-12.json" && activeId === "create-x-os-hr-tnbc") ||
            (stop.id === "src/data/paper-results-lung.json" && activeId === "wave9h-pacific-os-hr") ||
            (stop.id === "src/data/compiled-tools/tnbc-after-chemotherapy.ts" && activeId === "tnbc-after-chemotherapy") ||
            (stop.id === "src/lib/compiled-decision-tools.ts" && activeId === "nsclc-stage3-decision");
          return (
            <li key={stop.id}>
              <button
                type="button"
                className="ca-insp-stop"
                data-tone={stop.tone}
                aria-current={isCurrent ? "step" : undefined}
                onClick={() => onNavigate(stop.id)}
              >
                <span className="ca-insp-dot-col" aria-hidden="true">
                  <span className="ca-insp-dot" />
                  <span className="ca-insp-stem" />
                </span>
                <span className="ca-insp-stop-text">
                  <span className="ca-insp-stop-stage">{stop.stage}</span>
                  <code>{stop.label}</code>
                  <span className="ca-insp-stop-sub">{stop.sub}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Concept 1: Dual-Pane Lineage Slide-Over (5-stage pipeline spine + full source inspector). */
function GraphSourceInspector({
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
  const [chainOverride, setChainOverride] = useState<"create-x" | "pacific" | null>(null);
  if (!activeId || !node) return null;

  const chain = chainOverride ?? inferChain(activeId);
  const outgoing = (node.edges ?? [])
    .filter((e) => Boolean(valueRefs[e.to]))
    .map((e) => ({ rel: e.rel, nodeId: e.to }));
  const incoming = incomingEdgesOf(activeId, valueRefs);
  const endLine = node.source ? node.source.startLine + node.source.code.split("\n").length - 1 : 0;
  const external = /^https?:/.test(node.href);

  return (
    <>
      <div className="ca-insp-scrim" aria-hidden="true" onClick={onClose} />
      <aside
        className="ca-insp ca-insp-lineage"
        aria-label={`Graph and source inspector: ${activeId}`}
        data-tone={node.tone ?? "accent"}
      >
        <InspectorBar history={history} index={index} onJumpHistory={onJumpHistory} onClose={onClose} />

        <div className="ca-insp-split">
          <LineageRail
            activeId={activeId}
            chain={chain}
            onChangeChain={(c) => {
              setChainOverride(c);
              onNavigate(LINEAGE_CHAINS[c][1].id);
            }}
            onNavigate={(id) => {
              setChainOverride(null);
              onNavigate(id);
            }}
          />

          <div className="ca-insp-body">
          <div className="ca-insp-head">
            <div className="ca-insp-head-top">
              <span className="ca-insp-kind">{node.kind}</span>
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

          {node.fields && node.fields.length > 0 && (
            <dl className="ca-insp-fields">
              {node.fields.map(([k, v]) => (
                <div key={k} className="ca-insp-field">
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          )}

          {node.source && (
            <section className="ca-insp-src" aria-label="Verbatim OnCo source code">
              <div className="ca-insp-src-head">
                <span className="ca-insp-src-file">
                  <Code2 size={14} aria-hidden="true" />
                  <code>
                    {node.source.file}#L{node.source.startLine}–L{endLine}
                  </code>
                </span>
                <span className="ca-insp-src-hint">Click linked IDs to hop</span>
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

          {(outgoing.length > 0 || incoming.length > 0) && (
            <section className="ca-insp-edges" aria-label="Connected graph nodes">
              <InspectorEdgeList label="References" items={outgoing} valueRefs={valueRefs} onNavigate={onNavigate} />
              <InspectorEdgeList label="Referenced by" items={incoming} valueRefs={valueRefs} onNavigate={onNavigate} />
            </section>
          )}
          </div>
        </div>
      </aside>
    </>
  );
}

/** Simplified, narrative-first /claims/docs/architecture page. */
export default function ClaimsArchitectureDoc() {
  const [nav, setNav] = useState<{ history: string[]; index: number }>({ history: [], index: -1 });
  const closeInspector = useCallback(() => setNav({ history: [], index: -1 }), []);

  useEffect(() => {
    if (!location.hash) return;
    let id = location.hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      /* look up raw id */
    }
    document.getElementById(id)?.scrollIntoView();
  }, []);

  useEffect(() => {
    if (nav.index < 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeInspector();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nav.index, closeInspector]);

  const payload = useArchitecturePayload();
  const valueRefs = payload?.refs;
  const createX = payload?.examples[0];
  const pacific = payload?.examples[1];

  function openNode(id: string) {
    setNav((cur) => {
      if (cur.index >= 0 && cur.history[cur.index] === id) return cur;
      const next = [...cur.history.slice(0, cur.index + 1), id];
      return { history: next, index: next.length - 1 };
    });
  }

  return (
    <>
      <p>
        OnCo turns published clinical papers into browser-ready treatment decisions where every number traces back to
        the exact sentence it was read from. Rather than asking a language model to summarize papers on the fly, OnCo
        moves information through five explicit, checkable stages —{" "}
        <strong>papers → evidence IR → argument graph → reasoning kernel → compiled decision aids</strong>. Every value
        highlighted in the real JSON records below is interactive: hover any linked ID for context, or{" "}
        <strong>click it</strong> to open the verbatim OnCo source and walk linked nodes in the graph inspector (
        <code>{ONCO_SHORT}</code>).
      </p>

      <h2 id="the-parts">The parts</h2>
      <p>
        Think of OnCo as a five-station assembly line. Each station reads the output of the one before it, enforces its
        own rules, and hands off a clean typed record. Click any stage to inspect its input, output, invariant, and
        source files — or keep reading below to follow two real clinical stories from start to finish.
      </p>
      <PipelineMap valueRefs={valueRefs} onSelectRef={(id) => openNode(id)} />

      <div className="ca-story-heading-row">
        <h2 id="story-create-x">Story 1: CREATE-X — abstract to TNBC card</h2>
        {valueRefs && (
          <button
            type="button"
            className="ca-explore-btn"
            onClick={() => openNode("capecitabine-effect-carries-over-after-io")}
          >
            <Code2 size={14} aria-hidden="true" />
            Inspect source &amp; graph
          </button>
        )}
      </div>
      <p className="ca-story-lede">
        <strong>The clinical question:</strong> Suppose a patient with triple-negative breast cancer (TNBC) finishes
        chemotherapy and immunotherapy (pembrolizumab) before surgery, and still has residual cancer left. Should they
        take adjuvant capecitabine? The landmark trial — <strong>CREATE-X</strong> (2017) — ran <em>before</em>{" "}
        immunotherapy existed. Here is how OnCo walks one sentence from that abstract all the way to a finished
        decision card without sweeping the era gap under the rug.
      </p>
      {createX && (
        <StoryWalkthrough
          example={createX}
          valueRefs={valueRefs}
          onSelectRef={(id) => openNode(id)}
        narratives={{
          ingestion: (
            <p>
              Before OnCo trusts any number, it pins down the exact sentence it came from. Here, only the NEJM abstract
              was extracted, so OnCo stores the exact quote verbatim and runs <code>check-results.ts</code> to prove
              every digit (<code>0.52</code>, <code>0.30</code>, <code>0.90</code>) really appears in that text. Notice
              what OnCo refuses to do: the abstract never says when survival measurement started, so OnCo records{" "}
              <code>timeOrigin: "not-stated"</code> instead of guessing.
            </p>
          ),
          evidence: (
            <p>
              A human can read that sentence easily, but a program needs structured facts it can compare across trials.
              So OnCo splits the evidence into two small records: a <code>PaperResult</code> (what the paper literally
              measured) and a <code>ResultBinding</code> (mapping the patients into OnCo’s 373-dimension clinical
              vocabulary, explicitly tagging <code>neoadjuvantImmunotherapy: ["not-given"]</code>). Meanwhile, the
              subgroup <code>create-x-tnbc</code> nests inside the parent trial cohort <code>create-x-itt</code> (n =
              910) and automatically inherits who was allowed to enroll.
            </p>
          ),
          graph: (
            <p>
              One trial is rarely the whole story. First, OnCo combines CREATE-X and SYSUCC-001 (supporting) against
              GEICAM/CIBOMA (disputing) into a direct pre-IO claim (<code>capecitabine-os-residual-tnbc-without-io</code>
              ). To answer our patient’s question <em>after</em> pembrolizumab, the translation claim below pulls that
              direct claim into <code>premises</code> and names the era leap in a typed assumption (
              <code>ratio-holds-after-io</code>). Right beneath it, an open defeater points its <code>target</code>{" "}
              straight at that assumption so nobody misses that no randomized trial has tested the post-immunotherapy
              setting yet. Hover or focus any highlighted value in the JSON to inspect its structured fields.
            </p>
          ),
          kernel: (
            <p>
              Now the reasoning kernel reads the graph like a strict referee following a written rulebook — no language
              model, no invented percentages. It checks whether the trial matches the claim, raises doubts about the
              unprespecified subgroup, and walks a GRADE certainty ledger where each domain can drop the score at most
              once. Because CREATE-X loses a step for risk-of-bias, a step for indirectness, and a step for the
              disputing trial, the direct claim drops from <code>high</code> to <code>very-low</code> — and the
              translation claim can never outrank its weakest premise.
            </p>
          ),
          compiler: (
            <p>
              A patient’s browser shouldn’t have to load the whole evidence graph just to answer three questions. At
              build time, the decision compiler checks every card’s quotes verbatim against the graph (if even one
              number drifts from the paper, the build fails), proves all 11 cards are reachable by real answer
              combinations, attaches all 4 open defeaters to the card, and emits a self-contained 2.3 KB program for{" "}
              <code>tnbc-after-chemotherapy</code>.
            </p>
          ),
        }}
        kernelPseudo={{
          title: "Pseudocode · how gradeClaim builds a certainty ledger (reasoner.ts)",
          code: PSEUDOCODE_GRADE_CLAIM,
        }}
        compilerPseudo={{
          title: "Pseudocode · compile-time gates & reachability proof (decision-compiler.ts)",
          code: PSEUDOCODE_COMPILE,
        }}
      />
      )}

      <div className="ca-story-heading-row">
        <h2 id="story-pacific">Story 2: PACIFIC — full text to Stage III lung aid</h2>
        {valueRefs && (
          <button type="button" className="ca-explore-btn" onClick={() => openNode("siii-pacific")}>
            <Code2 size={14} aria-hidden="true" />
            Inspect source &amp; graph
          </button>
        )}
      </div>
      <p className="ca-story-lede">
        <strong>The contrasting question:</strong> Now imagine a patient with unresectable Stage III lung cancer (NSCLC)
        who finished concurrent chemoradiotherapy without progression, has no EGFR or ALK mutation, and{" "}
        <strong>does not know their PD-L1 score yet</strong>. Tracing the 5-year <strong>PACIFIC</strong> update shows
        four more things OnCo handles: full-text verification, replacing stale data cuts, three-valued{" "}
        <code>undetermined</code> answers, and separate safety gates.
      </p>
      {pacific && (
        <StoryWalkthrough
          example={pacific}
          valueRefs={valueRefs}
          onSelectRef={(id) => openNode(id)}
        narratives={{
          ingestion: (
            <p>
              Unlike CREATE-X’s abstract-only row, PACIFIC’s 5-year update was read from the full-text article on PubMed
              Central (<code>PMC9015199</code>). OnCo captures two separate verbatim spans — the main survival result
              and a second <code>context</code> span recording how long patients were followed (34.2 and 61.6 months) —
              and the span verifier independently refetches PMC to confirm every character.
            </p>
          ),
          evidence: (
            <p>
              Trials publish updates over the years, and stale numbers are a classic trap. PACIFIC’s 5-year row (HR{" "}
              <code>0.72</code>) explicitly declares <code>supersedes: "siii-pacific-update"</code> (the older 3-year HR{" "}
              <code>0.69</code> cut). From that point on, graph gates reject any claim that tries to lean only on the
              retired cut, while the binding leaves PD-L1 and EGFR open because PACIFIC enrolled all-comers.
            </p>
          ),
          graph: (
            <p>
              Inside the 11-option Stage III lung decision model, the JSON below defines one option —{" "}
              <code>siii-pacific</code> — by wiring together the PACIFIC trial claim and NICE’s PD-L1 ≥ 1% guideline in{" "}
              <code>argumentsFor</code>, three counter-arguments (pneumonitis, EGFR+, and PD-L1 &lt; 1% subgroups) in{" "}
              <code>argumentsAgainst</code>, and competing consolidation drug sugemalimab (<code>siii-gem</code>) in{" "}
              <code>conflictsWith</code>. Out of 55 option pairs in the model, only 1 has a head-to-head trial (RTOG
              0617 radiation dose); the other 54 stay explicitly incomparable. Hover any linked ID below to inspect it.
            </p>
          ),
          kernel: (
            <p>
              Two things shine here. First, when grading certainty, three different indirectness defeaters only lower
              the tier <strong>once</strong> (<code>high → low</code>), because the kernel never double-counts the same
              GRADE domain. Second, when checking eligibility for a patient whose PD-L1 is <code>unknown</code>, the
              kernel refuses to guess yes or no — it returns <code>undetermined</code> and tells you exactly which test
              is missing. Meanwhile, if the patient has a history of interstitial lung disease (ILD), a separate safety
              gate fires a warning on durvalumab without altering or hiding the trial’s survival result.
            </p>
          ),
          compiler: (
            <p>
              Finally, the compiler turns all 4 questions (16 answer buttons in total) for option{" "}
              <code>siii-pacific</code> into a single 16-character string: <code>mdodmddoddmommdo</code>. Each character
              says whether clicking that button matches (<code>m</code>), disqualifies (<code>d</code>), or leaves the
              answer open (<code>o</code>). In the browser, evaluating eligibility takes a 6-line loop over that string
              — zero graph imports, 1,618 bytes total, with 6 verbatim quotes baked into the card.
            </p>
          ),
        }}
        kernelPseudo={{
          title: "Pseudocode · three-valued eligibility & separate safety gates (decision.ts / patient-safety.ts)",
          code: PSEUDOCODE_ELIGIBILITY,
        }}
        compilerPseudo={{
          title: "Pseudocode · browser-side m/d/o evaluation (decision-tool-core.ts)",
          code: PSEUDOCODE_RUN_PROGRAM,
        }}
      />
      )}

      <h2 id="go-deeper">Go deeper</h2>
      <p>
        Each stage above has its own deep-dive specification and interactive tooling on its dedicated doc page:
      </p>
      <div className="ca-deep-grid">
        <a className="ca-deep-card" href="/claims/docs/kernel">
          <strong>The reasoning kernel →</strong>
          <span>Inspect all 8 kernel modules, the 26,879-claim GRADE breakdown, and full specification.</span>
        </a>
        <a className="ca-deep-card" href="/claims/docs/compiler#decision-compiler">
          <strong>The decision compiler →</strong>
          <span>Try the live m/d/o browser program evaluator for PACIFIC and inspect compile invariants.</span>
        </a>
        <a className="ca-deep-card" href="/claims/docs/explorer#measured-scale">
          <strong>Explorer &amp; measured scale →</strong>
          <span>See the as-built Convex/static deployment, live sync status, and reproducible count commands.</span>
        </a>
      </div>

      {valueRefs && nav.index >= 0 && (
        <GraphSourceInspector
          history={nav.history}
          index={nav.index}
          valueRefs={valueRefs}
          onNavigate={openNode}
          onJumpHistory={(nextIndex) => setNav((cur) => ({ ...cur, index: nextIndex }))}
          onClose={closeInspector}
        />
      )}
    </>
  );
}
