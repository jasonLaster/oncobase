import { useEffect, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, Code2, Cpu, Layers, ShieldAlert, Workflow } from "lucide-react";
import { adoptStyles } from "../lazy-styles";
import { JsonCode, RefLink } from "./claims-json-code";
import {
  ARCHITECTURE_JSON_REFS,
  COMPILER_STAGES,
  CREATE_X_STORY,
  DOWNSTREAM_SURFACES,
  KERNEL_MODULES,
  KERNEL_TIERS,
  ONCO_MEASURED,
  ONCO_SHORT,
  PACIFIC_QUESTIONS,
  PIPELINE_STAGES,
  PSEUDOCODE_GRADE_CLAIM,
  PSEUDOCODE_RUN_PROGRAM,
  oncoBlob,
  type CompilerQuestion,
  type PipelineStage,
  type Tone,
} from "./claims-architecture-data";
import archStyles from "./claims-architecture.css?inline";

adoptStyles("claims-architecture", archStyles);

const PACIFIC_REL_SLOTS = PACIFIC_QUESTIONS.flatMap((q) =>
  q.options.map((opt, i) => ({ key: `${q.id}-${opt.value}`, idx: q.offset + i, code: opt.code })),
);

function DocLink({ href, children }: { href: string; children: ReactNode }) {
  const external = /^https?:/.test(href);
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
      {children}
      {external && <ArrowUpRight size={13} aria-hidden="true" />}
    </a>
  );
}

/** 1. End-to-end pipeline overview ("The parts"). */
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
            <DocLink key={f.label} href={f.href}>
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
function HighlightedQuote({ text, numbers }: { text: string; numbers: readonly string[] }) {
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
}: {
  title: string;
  code: string;
  sources?: readonly { label: string; href: string }[];
}) {
  return (
    <div className="ca-code-wrap">
      <div className="ca-code-head">
        <span>{title}</span>
        {sources && sources.length > 0 && (
          <span className="ca-code-sources">
            {sources.map((s) => (
              <DocLink key={s.label} href={s.href}>
                <code>{s.label}</code>
              </DocLink>
            ))}
          </span>
        )}
      </div>
      <pre>
        <code>
          <JsonCode code={code} valueRefs={ARCHITECTURE_JSON_REFS} />
        </code>
      </pre>
    </div>
  );
}

const PY_KEYWORDS = new Set([
  "def",
  "for",
  "in",
  "if",
  "else",
  "elif",
  "and",
  "or",
  "not",
  "return",
  "True",
  "False",
  "None",
]);

const PY_BUILTINS = new Set(["set"]);

const PY_TOKEN = /(#[^\n]*)|("(?:\\.|[^"\\])*")|(-?\b\d+(?:\.\d+)?\b)|(\b[A-Za-z_]\w*\b)(?=\s*\()|(\b[A-Za-z_]\w*\b)/g;

function PythonCode({ code }: { code: string }) {
  const nodes: ReactNode[] = [];
  let last = 0;
  for (const m of code.matchAll(PY_TOKEN)) {
    const start = m.index ?? 0;
    if (start > last) nodes.push(code.slice(last, start));
    const [text, comment, str, num, fnCall, ident] = m;
    if (comment) {
      nodes.push(
        <span key={start} className="jh-comment">
          {text}
        </span>,
      );
    } else if (str) {
      nodes.push(
        <span key={start} className="jh-str">
          {text}
        </span>,
      );
    } else if (num) {
      nodes.push(
        <span key={start} className="jh-num">
          {text}
        </span>,
      );
    } else if (fnCall) {
      const cls = PY_KEYWORDS.has(fnCall) ? "jh-bool" : PY_BUILTINS.has(fnCall) ? "jh-key" : "jh-key";
      nodes.push(
        <span key={start} className={cls}>
          {text}
        </span>,
      );
    } else if (ident) {
      if (PY_KEYWORDS.has(ident)) {
        nodes.push(
          <span key={start} className="jh-bool">
            {text}
          </span>,
        );
      } else {
        nodes.push(text);
      }
    }
    last = start + text.length;
  }
  if (last < code.length) nodes.push(code.slice(last));
  return <>{nodes}</>;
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
          <PythonCode code={code} />
        </code>
      </pre>
    </div>
  );
}

function Ref({ id, children }: { id: keyof typeof ARCHITECTURE_JSON_REFS; children?: ReactNode }) {
  const refData = ARCHITECTURE_JSON_REFS[id];
  if (!refData) return <code>{children ?? id}</code>;
  return <RefLink refData={refData}>{children ?? <code>{id}</code>}</RefLink>;
}

function ChapterTag({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <div className="ca-chapter-tag" data-tone={tone}>
      {children}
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
            Decision compiler: 77 models → 76 compiled aids (0 hand-written served)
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

/** Point-by-point single-story narrative for /claims/docs/architecture. */
export default function ClaimsArchitectureDoc() {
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

  const { quote, paperResult, resultBinding, directClaim, translationClaim, defeater, decisionOption, kernel, compiler } =
    CREATE_X_STORY;

  return (
    <>
      <p>
        OnCo turns published clinical papers into browser-ready treatment decisions where every figure traces back to
        the exact sentence it was read from. Rather than asking a language model to summarize trials on the fly, OnCo
        moves evidence through five explicit, checkable stages —{" "}
        <strong>papers → evidence IR → argument graph → reasoning kernel → compiled decision aids</strong>.
      </p>
      <p>
        Below is a map of those five stages, followed by one complete story walked through point by point — one concept
        and one real JSON record at a time. Hover or focus any dashed link — in the text or inside the JSON — to inspect
        where it lives in OnCo <code>{ONCO_SHORT}</code>.
      </p>

      <h2 id="the-parts">The parts</h2>
      <p>
        Think of OnCo as a five-station assembly line. Each station reads the typed output of the one before it,
        enforces its own invariants, and hands off a clean record. Select any stage to inspect its input, output, and
        source files, then follow the story below to see every piece in action.
      </p>
      <PipelineMap />

      <h2 id="the-question-and-the-papers">The question and the papers</h2>
      <p>
        Start with the kind of question a patient and oncologist actually face in clinic. Someone with Stage II or III
        triple-negative breast cancer (TNBC) finishes modern pre-surgery chemotherapy <em>plus</em> immunotherapy
        (pembrolizumab, the KEYNOTE-522 schedule). At surgery, some invasive cancer is still left behind — residual
        disease — and germline testing finds no inherited <em>BRCA</em> variant. The practical question is direct:
        should they add oral <strong>capecitabine</strong> after surgery?
      </p>
      <p>
        To answer that honestly, you cannot lean on a single paper. You have to pull a shelf of very different studies
        and reconcile them:
      </p>
      <ul className="ca-prose-list">
        <li>
          <strong>CREATE-X</strong> (Masuda et al., <em>N Engl J Med</em> 2017) — the landmark randomized trial where
          adjuvant capecitabine lowered the risk of death in patients with residual triple-negative disease. The catch:
          it enrolled between 2007 and 2015, before neoadjuvant immunotherapy existed.
        </li>
        <li>
          <strong>SYSUCC-001</strong> and <strong>GEICAM/CIBOMA</strong> — two other pre-immunotherapy randomized
          trials of adjuvant capecitabine in early TNBC, pointing in different directions (SYSUCC-001 positive for
          disease-free survival with a borderline 10-year overall survival HR of <code>0.67</code>, 95% CI{" "}
          <code>0.45–1.01</code>; GEICAM/CIBOMA overall negative, OS HR <code>0.92</code>, 95% CI{" "}
          <code>0.66–1.28</code>).
        </li>
        <li>
          <strong>Retrospective cohorts and trial registries</strong> — four observational series (Strahan, Ma/Henan,
          Tavares, Graciano) with mixed survival estimates, plus dated PubMed and ClinicalTrials.gov searches showing
          that no randomized trial has yet tested capecitabine <em>after</em> neoadjuvant pembrolizumab.
        </li>
      </ul>
      <p>
        A free-text summary tends to blur those papers together and quietly gloss over the era gap. Watch what happens
        when OnCo walks one sentence from CREATE-X all the way through its pipeline, keeping every seam visible.
      </p>

      <ChapterTag tone="teal">Stage 1 · Ingestion</ChapterTag>
      <h2 id="from-quote-to-paper-result">From a quote to a PaperResult</h2>

      <h3 id="source-span">Pulling and verifying the verbatim span</h3>
      <p>
        Before OnCo trusts a single number, it pins down the exact sentence the number came from. For CREATE-X, the
        extraction reads the abstract of Masuda et al., <em>N Engl J Med</em> 2017 (<code>PMID 28564564</code>,{" "}
        <code>DOI 10.1056/NEJMoa1612645</code>), and locks the sentence verbatim:
      </p>

      <div className="ca-quote-box">
        <div className="ca-quote-meta">
          <span>
            <strong>{quote.citation}</strong> · {quote.sectionLabel}
          </span>
          <span className="ca-quote-tags">
            {quote.identifiers.map((id) => (
              <code key={id}>{id}</code>
            ))}
          </span>
        </div>
        <blockquote>
          “<HighlightedQuote text={quote.text} numbers={quote.verifiedNumbers} />”
        </blockquote>
        <div className="ca-quote-note">
          <Ref id="check-results.ts" /> verifies that every extracted number (<code>0.52</code>, <code>0.30</code>,{" "}
          <code>0.90</code>) appears verbatim in <code>source.text</code> before the record can merge.
        </div>
      </div>

      <p>
        Just as important is what OnCo refuses to invent. That abstract sentence never says when survival follow-up
        began, never states how many patients were in the triple-negative subgroup, and never says whether the subgroup
        was prespecified. Instead of filling in a plausible guess, OnCo records those gaps explicitly.
      </p>

      <h3 id="paper-result">Turning the quote into a PaperResult</h3>
      <p>
        Next, that verified sentence becomes a <strong><code>PaperResult</code></strong> — one immutable, typed JSON
        row per reported estimate. Notice how closely a <code>PaperResult</code> stays to the paper’s own words: it
        carries the paper’s free-text <code>endpoint</code> (<code>"Overall survival"</code>), free-text{" "}
        <code>population</code>, comparison arm names, exact hazard ratio and 95% confidence interval, subgroup nesting
        (<code>containedIn:</code> <Ref id="create-x-itt" />), <code>timeOrigin:</code> <Ref id="not-stated" />, and
        the verbatim <code>source</code> span itself.
      </p>
      <CodeBlock title={paperResult.title} code={paperResult.code} sources={paperResult.sources} />

      <ChapterTag tone="accent">Stage 2 · Evidence IR</ChapterTag>
      <h2 id="mapping-with-result-binding">Mapping it with a ResultBinding</h2>

      <p>
        A <code>PaperResult</code> records what one paper literally said, but free-text strings like{" "}
        <code>"Patients with triple-negative residual invasive breast cancer..."</code> cannot be compared mechanically
        across dozens of trials. To make CREATE-X computable alongside SYSUCC-001 and GEICAM/CIBOMA, OnCo creates a
        separate <strong><code>ResultBinding</code></strong> that maps <Ref id="create-x-os-hr-tnbc" /> into OnCo’s
        controlled 373-dimension clinical vocabulary (<code>Situation</code>).
      </p>

      <div className="ca-contrast">
        <div className="ca-contrast-col">
          <strong>PaperResult — what the paper reported</strong>
          <ul>
            <li>Stays in the paper’s own wording (free-text endpoint, arm labels, and population description).</li>
            <li>Holds the raw measurement (<code>0.52</code>, 95% CI <code>0.30–0.90</code>), subgroup metadata, and verbatim quote.</li>
            <li>Immutable extraction fact: one row per reported figure in the paper.</li>
          </ul>
        </div>
        <div className="ca-contrast-col">
          <strong>ResultBinding — what it means in OnCo’s vocabulary</strong>
          <ul>
            <li>
              Translates into typed IDs (<code>endpoint:</code> <Ref id="overall-survival" />,{" "}
              <code>intervention:</code> [<Ref id="capecitabine" />], <code>comparatorKind: "observation"</code>).
            </li>
            <li>Can incorporate registry facts outside the quote — here, CREATE-X enrolled 2007–2015 (UMIN000000843), so <code>neoadjuvantImmunotherapy: ["not-given"]</code>.</li>
            <li>Leaves unstated dimensions open (notice <code>clinicalStage</code> and <code>germlineBrca</code> are omitted, never guessed).</li>
          </ul>
        </div>
      </div>

      <p>
        Here is the exact <code>ResultBinding</code> for <Ref id="create-x-os-hr-tnbc" />. Because{" "}
        <code>clinicalStage</code> is omitted here, any claim that asks specifically about Stage II–III disease will
        automatically detect that CREATE-X’s abstract did not restrict stage:
      </p>
      <CodeBlock title={resultBinding.title} code={resultBinding.code} sources={resultBinding.sources} />

      <p>
        Alongside the binding, OnCo tracks who was studied through a{" "}
        <DocLink href={oncoBlob("src/data/reasoning/tnbc-residual/cohorts.json", "L98-L109")}>
          <code>Cohort</code>
        </DocLink>{" "}
        hierarchy: <Ref id="create-x-tnbc" /> nests inside the parent intention-to-treat cohort{" "}
        <Ref id="create-x-itt" /> (<code>n = 910</code>, <code>trial: "create-x"</code>). Nesting does two quiet jobs:
        it stops the engine from counting two results from the same trial as independent confirmation, and it lets the
        subgroup inherit CREATE-X’s quoted protocol enrolment bounds (ECOG ≤ 1, age 20–74, CrCl &gt; 50 mL/min, no
        distant metastases).
      </p>

      <ChapterTag tone="violet">Stage 3 · Argument graph</ChapterTag>
      <h2 id="building-the-argument-graph">Claims, assumptions, and defeaters</h2>

      <p>
        A bound result is still just one measurement from one trial. Clinical reasoning requires weighing multiple
        studies, separating what trials directly measured from what we extrapolate to today’s patients, and recording
        explicit objections. In OnCo’s argument graph, those are distinct, typed records.
      </p>

      <h3 id="direct-claim">First, a direct claim for what the trials actually measured</h3>
      <p>
        We start with a <strong>direct effect claim</strong> (<code>kind: "effect"</code>) scoped strictly to the
        population the randomized trials actually enrolled: residual Stage II–III TNBC with{" "}
        <code>neoadjuvantImmunotherapy: ["not-given"]</code>. Rather than cherry-picking CREATE-X alone, the claim
        places supporting randomized lines (CREATE-X and SYSUCC-001) right beside the disputing trial (GEICAM/CIBOMA).
      </p>
      <p>
        Notice the <code>applicability</code> object on each evidence line. Whenever a bound result leaves a dimension
        open or differs from the claim’s target situation (for example, CREATE-X leaving <code>clinicalStage</code>{" "}
        open, or SYSUCC-001 and GEICAM/CIBOMA enrolling mostly after upfront surgery), OnCo’s graph gates fail the
        build unless the author explains that gap explicitly:
      </p>
      <CodeBlock title={directClaim.title} code={directClaim.code} sources={directClaim.sources} />

      <h3 id="translation-claim">Next, a translation claim to bridge into the immunotherapy era</h3>
      <p>
        That direct claim answers a chemotherapy-only question, but our patient <em>did</em> receive neoadjuvant
        pembrolizumab (<code>neoadjuvantImmunotherapy: ["given"]</code>). OnCo will not silently reuse a
        pre-immunotherapy claim for a post-immunotherapy patient. To cross that boundary, we write a{" "}
        <strong>translation claim</strong> (<code>kind: "translation"</code>).
      </p>
      <p>
        A translation claim names its <code>premises</code> — here, our direct overall-survival claim (
        <Ref id="capecitabine-os-residual-tnbc-without-io" />), its companion disease-free-survival claim (
        <Ref id="capecitabine-dfs-residual-tnbc-without-io" />), and a dated <strong>absence claim</strong> (
        <Ref id="no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab" />) built from PubMed and
        ClinicalTrials.gov searches — and then declares every leap as a <strong>typed transfer assumption</strong>:
      </p>
      <ul className="ca-prose-list">
        <li>
          <Ref id="ratio-holds-after-io" /> (<Ref id="effect-homogeneity" />): explicitly bridges{" "}
          <code>neoadjuvantImmunotherapy</code>, carries only the <code>relative-effect</code> (never raw survival
          percentages), and specifies <code>failsTo: "no-effect"</code> if the assumption breaks.
        </li>
        <li>
          <Ref id="dfs-benefit-points-to-survival" /> (<Ref id="endpoint-equivalence" />): bridges{" "}
          <code>endpoint</code>, reading the disease-free-survival premise for <code>direction-only</code> rather than
          copying its magnitude.
        </li>
      </ul>
      <p>
        Four retrospective observational cohorts sit in <code>evidence</code> alongside those premises, each noting its
        own limitation on prior pembrolizumab:
      </p>
      <CodeBlock title={translationClaim.title} code={translationClaim.code} sources={translationClaim.sources} />

      <h3 id="defeater">Then, a defeater aimed directly at the untested assumption</h3>
      <p>
        Naming an assumption is only half the safeguard; OnCo also records structured reasons to doubt it as{" "}
        <strong><code>Defeater</code></strong> records. A defeater has a kind — <code>rebutting</code> (argues the
        opposite), <code>undermining</code> (challenges a premise or source), or <code>undercutting</code> (weakens
        the inference link without claiming the opposite) — and a status (<code>open</code>, <code>residual</code>, or{" "}
        <code>resolved</code>).
      </p>
      <p>
        Here, <Ref id="capecitabine-after-io-extrapolation-untested" /> is an <code>open</code>,{" "}
        <Ref id="undercutting" /> defeater. Look closely at its <code>target</code>: it aims surgically at{" "}
        <code>assumption:</code> <Ref id="ratio-holds-after-io" /> inside our translation claim, backed by the dated
        absence search (<Ref id="no-reported-rct-capecitabine-after-neoadjuvant-pembrolizumab" />, which also tracks
        ongoing trials like NCT07869628 and CAPPA / NCT05973864):
      </p>
      <CodeBlock title={defeater.title} code={defeater.code} sources={defeater.sources} />

      <h3 id="decision-option">Connecting the claims into a decision option</h3>
      <p>
        Finally, the argument graph wires our direct claims, our translation claim, six opposing claims (covering
        combined capecitabine-pembrolizumab toxicity, subtype disagreement, and observational confounding), and our
        open uncertainty into a single <strong><code>DecisionOption</code></strong> (
        <Ref id="opt-tnbc-adjuvant-capecitabine" />) inside the 8-option model{" "}
        <Ref id="tnbc-residual-adjuvant-decision" />. Across all 28 pairs of options in that model (capecitabine,
        olaparib, continuing or stopping pembrolizumab, radiotherapy timing, ctDNA escalation),{" "}
        <strong>0 pairs have a head-to-head randomized trial</strong> — so OnCo keeps every pair explicitly
        incomparable rather than inventing a ranking:
      </p>
      <CodeBlock title={decisionOption.title} code={decisionOption.code} sources={decisionOption.sources} />

      <ChapterTag tone="amber">Stage 4 · Reasoning kernel</ChapterTag>
      <h2 id="reasoning-kernel">Grading certainty deterministically</h2>

      <p>
        With the argument graph assembled, the <strong>reasoning kernel</strong> reads it like a strict referee
        following a written rulebook — pure deterministic TypeScript, no language model, and no made-up numeric
        probabilities on belief.
      </p>

      <h3 id="grade-direct-claim">Walking the GRADE ledger on the direct claim</h3>
      <p>
        First, <Ref id="gradeClaim" /> grades our direct claim (<Ref id="capecitabine-os-residual-tnbc-without-io" />).
        Because it cites randomized trials, it starts at <code>high</code>. The kernel then checks each GRADE domain at
        most once — no domain is ever double-counted — and logs every downgrade with its exact cause:
      </p>

      <div className="ca-ledger-box">
        <div className="ca-ledger-head">
          <span>
            GRADE ledger for <Ref id="capecitabine-os-residual-tnbc-without-io" />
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
          {kernel.directLedger.map((row) => (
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

      <PseudoBlock
        title="Python pseudocode · how gradeClaim builds a deterministic certainty ledger (reasoner.ts)"
        code={PSEUDOCODE_GRADE_CLAIM}
      />

      <h3 id="project-translation-claim">Projecting the translation claim and its contested assumption</h3>
      <p>
        Next, <Ref id="projectClaim" /> and <code>standing</code> evaluate our translation claim (
        <Ref id="capecitabine-effect-carries-over-after-io" />). Its own four observational cohorts start at{" "}
        <Ref id="low" /> and step down once for <code>indirectness</code> to <Ref id="very-low" /> (the two extra
        indirectness defeaters on Tavares and Graciano log <code>0</code> steps because indirectness was already
        lowered), and its route through the direct premises also reaches <Ref id="very-low" />.
      </p>
      <p>
        Crucially, because our open defeater (<Ref id="capecitabine-after-io-extrapolation-untested" />) targets{" "}
        <Ref id="ratio-holds-after-io" />, the kernel marks that assumption <Ref id="contested" /> (while{" "}
        <Ref id="dfs-benefit-points-to-survival" /> remains <Ref id="unchallenged" />), and rolls up <code>3</code>{" "}
        open doubts and <code>32</code> accepted residual doubts across the claim and its premises. One cached{" "}
        <code>ClaimProjection</code> feeds the API, record pages, Ask, and the decision compiler so every surface
        agrees:
      </p>
      <CodeBlock
        title={kernel.projectionTitle}
        code={kernel.projectionCode}
        sources={kernel.projectionSources}
      />

      <p>
        When a patient’s own clinical facts are supplied, the kernel runs two companion passes: three-valued{" "}
        <Ref id="eligibilityOf" /> (which returns <code>applies</code>, <code>ineligible</code>, or{" "}
        <code>undetermined</code> with the exact missing test when a fact is unknown — never guessing yes or no) and{" "}
        <code>95</code> label-quoted safety gates that warn without altering trial efficacy. Inspect all 8 kernel
        modules and the 26,879-claim GRADE distribution on{" "}
        <DocLink href="/claims/docs/kernel">The reasoning kernel</DocLink>.
      </p>

      <ChapterTag tone="rose">Stage 5 · Decision compiler</ChapterTag>
      <h2 id="decision-compiler">Compiling into a browser card</h2>

      <p>
        A patient’s browser shouldn’t have to download 70,579 paper results or 26,879 claims just to answer three
        questions (<code>response</code>, <code>brca</code>, and <code>pembro</code>). At build time,{" "}
        <Ref id="decision-compiler.ts" /> lowers <Ref id="tnbc-residual-adjuvant-decision" /> and its cached
        projections into a self-contained <strong>2,323-byte</strong> browser program for{" "}
        <Ref id="tnbc-after-chemotherapy" /> with <strong>zero graph imports</strong>.
      </p>
      <p>
        Before emitting that JSON, the compiler enforces three strict checks on our <code>capecitabine</code> card:
      </p>
      <ul className="ca-prose-list">
        <li>
          <strong>Zero figure drift</strong> — The older hand-written aid rounded CREATE-X’s survival numbers to{" "}
          <em>“about 79 in 100 with capecitabine and 70 in 100 without it.”</em> Because no quote in the graph says{" "}
          <code>79</code>, the compiler refuses to build until the wording matches CREATE-X’s exact{" "}
          <code>78.8%</code> and <code>70.3%</code>, with the verbatim quote baked directly onto the card.
        </li>
        <li>
          <strong>Verified reachability and <code>m</code>/<code>d</code>/<code>o</code> encoding</strong> — Across all
          24 combinations of answers, the compiler proves the card is reachable with a concrete witness (
          <code>{compiler.witness}</code>) and encodes every answer button into a 12-character string:{" "}
          <Ref id="dmmmdmdmmmmm" /> (<code>m</code> matches, <code>d</code> disqualifies, <code>o</code> leaves open).
        </li>
        <li>
          <strong>Attached certainty and open objections</strong> — <code>CardEvidenceMeta</code> stamps the card with{" "}
          <code>tier:</code> <Ref id="very-low" /> (<Ref id="weakest-claim" />), <code>7</code> linked claims,{" "}
          <code>12</code> cited PubMed papers, and all <code>4</code> open defeaters — including{" "}
          <Ref id="capecitabine-after-io-extrapolation-untested" /> — so the era gap stays visible all the way to the
          patient’s screen.
        </li>
      </ul>

      <PseudoBlock
        title="Python pseudocode · browser-side m/d/o evaluation with zero graph imports (decision-tool-core.ts)"
        code={PSEUDOCODE_RUN_PROGRAM}
      />

      <p>Here is the finished patient-facing card that emerges at the end of the pipeline:</p>

      <div className="ca-card-preview">
        <div className="ca-card-preview-top">
          <strong>{compiler.cardTitle}</strong>
          <span className="ca-pill" data-tone="amber">
            tier: {compiler.cardTier} ({compiler.cardTierRule})
          </span>
        </div>
        <p className="ca-card-preview-meaning">{compiler.cardMeaning}</p>
        <blockquote>“{compiler.cardQuote}”</blockquote>
        <div className="ca-card-preview-meta">
          Source: {compiler.cardQuoteSource} · Reachability witness: <code>{compiler.witness}</code> · Branch program:{" "}
          <Ref id="dmmmdmdmmmmm" />
        </div>
      </div>

      <p>
        And here is the exact compiled program entry, reachability witness, and <code>CardEvidenceMeta</code> JSON
        shipped for that card:
      </p>
      <CodeBlock title={compiler.codeTitle} code={compiler.code} sources={compiler.sources} />

      <h2 id="go-deeper">Go deeper</h2>
      <p>
        Every stage in this story has its own deep-dive specification and interactive tooling on its dedicated doc
        page:
      </p>
      <div className="ca-deep-grid">
        <a className="ca-deep-card" href="/claims/docs/kernel">
          <strong>The reasoning kernel →</strong>
          <span>Inspect all 8 kernel modules, the 26,879-claim GRADE breakdown, and full specification.</span>
        </a>
        <a className="ca-deep-card" href="/claims/docs/compiler#decision-compiler">
          <strong>The decision compiler →</strong>
          <span>Try the live m/d/o browser program evaluator and inspect the 64 compile-time gates.</span>
        </a>
        <a className="ca-deep-card" href="/claims/docs/explorer#measured-scale">
          <strong>Explorer &amp; measured scale →</strong>
          <span>See the as-built Convex/static deployment, live sync status, and reproducible count commands.</span>
        </a>
      </div>
    </>
  );
}
