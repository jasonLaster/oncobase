import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Check, CircleAlert, CircleCheck, CircleHelp, ClipboardList,
  Globe, Info, Landmark, ListChecks, Network, ShieldAlert, Split,
} from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsDecisionsRouteMetadata } from "../special-route-metadata";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { aid, defeater, engine, figures, regulatory, safety, source, statements } from "./claims-decisions-snapshot.json";
import { answerKey, decide, type Answers } from "./claims-decisions";
import "./marketing-styles";
import claimsStyles from "./claims.css?inline";
import styles from "./claims-decisions.css?inline";

adoptStyles("claims", claimsStyles);
adoptStyles("claims-decisions", styles);

const onco = `https://github.com/${source.repo}/blob/${source.commit}`;
const src = (path: string, lines?: string) => `${onco}/${path}${lines ? `#${lines}` : ""}`;
const nav = [
  ["models", "Models"], ["eligibility", "Eligibility"], ["safety", "Safety"], ["local", "Local"],
  ["checklist", "Questions"], ["status", "Status"],
] as const;
const n = (key: keyof typeof figures) => Number(figures[key].value).toLocaleString("en-GB");
const cardById = new Map(aid.cards.map(c => [c.id, c]));
const labelOf = new Map(aid.inputs.map(i => [i.dimension, i.label]));
// The press release's own scenario (docs/VISION-PRESS-RELEASE.md): unresectable, after concurrent treatment, no
// growth, no PD-L1 report. EGFR and ALK tested negative so that only the PD-L1 question is open.
const START: Answers = { surgery: "no", treatment: "together", driver: "neither", pdl1: "unknown" };
const ext = { target: "_blank", rel: "noopener noreferrer" } as const;

function Tip({ name, children }: { name: string; children: ReactNode }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  return (
    <span className="ce-info" onPointerLeave={e => { if (e.pointerType === "mouse") tip.current?.hidePopover(); }}>
      <button type="button" aria-label={`More about ${name}`} aria-describedby={id} popoverTarget={id}
        onPointerEnter={e => { if (e.pointerType === "mouse") tip.current?.showPopover(); }}
        onFocus={e => { if (e.target.matches(":focus-visible")) tip.current?.showPopover(); }}
        onBlur={() => tip.current?.hidePopover()}>
        <Info size={15} />
      </button>
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser"><b>{name}</b>{children}</span>
    </span>
  );
}

function Heading({ id, kicker, icon, title, children }: { id: string; kicker: string; icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <div className="lp-section-heading">
      <span className="ft-kicker">{icon} {kicker}</span>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </div>
  );
}

function Models() {
  const stats = [
    ["decisionModels", "decision models"], ["options", "options"], ["unionOptions", "with more than one situation"],
    ["conflictOptions", "that exclude another option"], ["prerequisiteOptions", "with a prerequisite treatment"],
    ["uncertaintyOptions", "that name an unanswered question"],
  ] as const;
  const pacific = { id: "siii-pacific", appliesTo: "nice", intervention: "arms.pacific.intervention", conflictsWith: ["siii-gem"] };
  return (
    <section className="lp-container ce-section" id="models" aria-labelledby="models-title">
      <Heading id="models" kicker="Decision models" icon={<Split size={16} />} title="A decision is a set of options, each with its own population.">
        <p>
          Each option says which situations its trials covered. Some options exclude each other or need an earlier treatment.
          OnCo keeps this as data, so a computer can check it and a reader can follow it.
          <Tip name="DecisionModel">Options, their situations (<code>appliesTo</code>, one branch or several), arguments for and against citing claim ids, open questions, prerequisites (<code>requiresPrior</code>) and conflicts (<code>conflictsWith</code>). Defined in decision-schema.ts.</Tip>
        </p>
      </Heading>
      <dl className="cd-stats">
        {stats.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{n(key)}</dd></div>)}
      </dl>
      <div className="cd-model ft-block-shot">
        <div>
          <span className="ce-label"><Network size={15} /> One real model</span>
          <h3>{aid.title}</h3>
          <p>
            The model behind OnCo’s stage III lung cancer aid has {aid.cards.length} options. The aid turns them into four questions:
          </p>
          <ol>{aid.inputs.map(i => <li key={i.id}>{i.label}</li>)}</ol>
          <a className="lp-text-link" href={src("src/data/reasoning/nsclc-stage3/decision.ts", "L9-L90")} {...ext}>Read the model <ArrowUpRight size={15} /></a>
        </div>
        <div className="ce-code" aria-label="Excerpt of the PACIFIC option">
          <span>nsclc-stage3/decision.ts · one option</span>
          <pre><code>{JSON.stringify(pacific, null, 2)}{"\n\n// situations.ts\nnice = { cancer: \"nsclc\", clinicalStage: [\"III\"],\n  resectability: [\"locally-advanced\"],\n  nsclcCrt: [\"after-concurrent-stable\"],\n  driverAlteration: [\"no-egfr-alk\"],\n  pdl1TumourCells: [\"1-to-49\", \"50-or-more\"] }"}</code></pre>
        </div>
      </div>
      <p className="ft-caption">
        Counts from OnCo commit {source.commit.slice(0, 9)}. <a href="#figures">How each number was computed</a>.
      </p>
    </section>
  );
}

type Shown = ReturnType<typeof decide>;

function CardItem({ id, depends, ild }: { id: string; depends?: string[]; ild: boolean }) {
  const card = cardById.get(id)!;
  const alerts = ild ? safety.browser.alerts.filter(a => a.option === id) : [];
  return (
    <li className="cd-card" data-status={depends ? "undetermined" : "applies"}>
      <strong>{card.title}</strong>
      {depends && <p className="cd-depends"><CircleHelp size={15} /> Depends on: {depends.join(" and ")}</p>}
      {alerts.map(a => (
        <p key={a.gate} className="cd-alert"><ShieldAlert size={15} /> Safety review ({a.gate}): {a.drugs.join(", ")} with a history of lung inflammation</p>
      ))}
      <details>
        <summary>What the evidence says</summary>
        <p>{card.meaning}</p>
        <a className="lp-text-link" href={card.url} {...ext}>{card.source} <ArrowUpRight size={14} /></a>
      </details>
    </li>
  );
}

function Results({ shown, ild }: { shown: Shown; ild: boolean }) {
  const applies = shown.filter(s => !s.depends);
  const open = shown.filter(s => s.depends);
  const listed = new Set(shown.map(s => s.id));
  const ruledOut = aid.cards.filter(c => !listed.has(c.id));
  const at = new Set(applies.map(s => s.id));
  const unranked = aid.incomparable.filter(([a, b]) => at.has(a) && at.has(b));
  return (
    <div className="cd-results" aria-live="polite">
      <h3><CircleCheck size={17} /> Applies <span>{applies.length}</span></h3>
      {applies.length ? <ul>{applies.map(s => <CardItem key={s.id} id={s.id} ild={ild} />)}</ul> : <p>None for these answers.</p>}
      {unranked.map(([a, b]) => (
        <p key={a + b} className="cd-note">No trial compared “{cardById.get(a)!.title}” with “{cardById.get(b)!.title}” directly. Their order is not a ranking.</p>
      ))}
      <h3><CircleHelp size={17} /> Undetermined <span>{open.length}</span></h3>
      {open.length ? <ul>{open.map(s => <CardItem key={s.id} id={s.id} depends={s.depends} ild={ild} />)}</ul> : <p>Nothing turns on a missing answer.</p>}
      <details className="cd-out">
        <summary><CircleAlert size={17} /> Ineligible <span>{ruledOut.length}</span></summary>
        <ul>{ruledOut.map(c => <li key={c.id}>{c.title}</li>)}</ul>
      </details>
    </div>
  );
}

function Eligibility({ answers, setAnswers, ild, setIld, shown }: {
  answers: Answers; setAnswers: (a: Answers) => void; ild: boolean; setIld: (v: boolean) => void; shown: Shown;
}) {
  const lite = engine.lite.filter(r => r.eligibility !== "ineligible").slice(0, 4);
  return (
    <section className="lp-container ce-section" id="eligibility" aria-labelledby="eligibility-title">
      <Heading id="eligibility" kicker="Eligibility" icon={<ListChecks size={16} />} title="Three answers, not two.">
        <p>
          An option applies, is ineligible, or is undetermined. Undetermined means it depends on something not yet known, and OnCo names it.
          Answer the aid’s real questions. Nothing you choose leaves this page.
        </p>
      </Heading>
      <div className="cd-aid ft-block-shot">
        <form className="cd-questions" onSubmit={e => e.preventDefault()}>
          {aid.inputs.map(input => (
            <fieldset key={input.id}>
              <legend>{input.label}</legend>
              {input.options.map(([value, label]) => (
                <label key={value}>
                  <input type="radio" name={input.id} value={value} checked={answers[input.id] === value}
                    onChange={() => setAnswers({ ...answers, [input.id]: value })} />
                  {label}
                </label>
              ))}
            </fieldset>
          ))}
          <fieldset className="cd-safety-toggle">
            <legend>A safety fact, not a trial criterion</legend>
            <label><input type="checkbox" checked={ild} onChange={e => setIld(e.target.checked)} /> History of interstitial lung disease or pneumonitis</label>
          </fieldset>
        </form>
        <Results shown={shown} ild={ild} />
      </div>
      <p className="ft-caption">
        Cards and order come from the aid’s compiled lookup table: {n("aidAnswerSets")} answer sets, {n("aidDistinctResults")} distinct results.
        It disagrees with OnCo’s own browser program on {n("aidTableMismatches")} of them.{" "}
        <a href={aid.route} {...ext}>Open the aid in OnCo <ArrowUpRight size={14} /></a>
      </p>
      <details className="cd-tech">
        <summary>How the engine decides</summary>
        <p>
          Each option is a list of situation branches. An option applies when one branch matches everything stated.
          It is ineligible when every branch is contradicted. Otherwise it is undetermined, and <code>minimizeMissing</code> keeps only the questions that could change the answer,
          listed in schema order. Here is <code>evaluateEligibilityLite</code> for a person whose EGFR, ALK and PD-L1 results are not known:
        </p>
        <pre className="ce-code"><code>{lite.map(r => `${r.option}: ${r.eligibility}${r.missingDimensions.length ? `  missing [${r.missingDimensions.join(", ")}]` : ""}`).join("\n")}</code></pre>
        <p>
          In the aid, <code>driverAlteration</code> reads “{labelOf.get("driverAlteration")}” and <code>pdl1TumourCells</code> reads “{labelOf.get("pdl1TumourCells")}”.
          The table was built with <code>compileLookupTable</code> over every answer set. OnCo’s own aid page sends a {n("aidProgramBytes")}-byte eligibility program instead, which gives the same answers.
        </p>
        <p className="cd-links">
          <a className="lp-text-link" href={src("src/lib/reasoning/eligibility.ts", "L255-L271")} {...ext}>evaluateEligibilityLite <ArrowUpRight size={14} /></a>
          <a className="lp-text-link" href={src("src/lib/reasoning/eligibility.ts", "L351-L362")} {...ext}>compileLookupTable <ArrowUpRight size={14} /></a>
          <a className="lp-text-link" href={src("src/lib/reasoning/eligibility.ts", "L84-L86")} {...ext}>Schema order <ArrowUpRight size={14} /></a>
        </p>
      </details>
    </section>
  );
}

function Safety() {
  const { plan, validatePlan, browser } = safety;
  const finding = plan.findings[0];
  const rows = [
    { where: "In the browser", what: `Stated facts such as kidney function, a reduced ejection fraction, lung disease history, DPYD status or a long QTc: ${n("browserGates")} gates in the lists the mirror screens. The /reasoning/ page runs them.`, href: src("src/components/ReasoningWorkbench.tsx", "L370") },
    { where: "Mirrored, not wired", what: "Measured values, such as a cumulative dose you type in. The browser mirror accepts them, but no page passes them yet.", href: src("src/components/ReasoningWorkbenchSafety.ts", "L897-L903") },
    { where: "Plan checks only", what: "Adding up a care history, conflicts and prerequisites across a plan, and drug interactions from the interaction corpus. These run in OnCo’s engine and command line.", href: src("src/lib/reasoning/reasoner.ts", "L845") },
  ];
  return (
    <section className="lp-container ce-section" id="safety" aria-labelledby="safety-title">
      <Heading id="safety" kicker="Safety gates" icon={<ShieldAlert size={16} />} title="Could this help, and can it be given now?">
        <p>
          Evidence describes what an option did in a trial. Safety gates check a plan against facts about the person, such as earlier treatment.
          A gate can hold an option for review without changing what the evidence says.
        </p>
      </Heading>
      <div className="cd-gates">
        <article className="ft-block-shot">
          <span className="ce-label">Plan check · cumulative anthracycline dose</span>
          <h3>A second doxorubicin course after 450 mg/m²</h3>
          <ol className="cd-timeline">
            {plan.events.filter(e => e.kind !== "treatment-start").map(e => (
              <li key={e.id}>
                <time>{e.effectiveAt}</time>
                {e.kind === "diagnosis" ? `Diagnosis: ${e.cancerId}` : `${e.drugs?.join(", ") ?? "Doxorubicin"} stopped (${e.reason?.replace("-", " ")})${e.cumulativeDoseMgPerM2 ? `, ${e.cumulativeDoseMgPerM2} mg/m² recorded` : ", no dose recorded"}`}
              </li>
            ))}
          </ol>
          <div className="cd-finding" data-severity={finding.severity}>
            <strong><ShieldAlert size={16} /> {finding.severity}: {finding.gate}</strong>
            <p>{finding.detail}</p>
            <small>The known total ({plan.cumulative.knownTotal} mg/m²) is a floor, because course {plan.cumulative.unknownCourseIds.join(", ")} has no recorded dose.</small>
          </div>
          <p className="ft-caption">
            A synthetic history from OnCo’s test suite.{" "}
            <a href={src("src/lib/reasoning/care-timeline.test.ts", "L339-L361")} {...ext}>See the test <ArrowUpRight size={14} /></a>
          </p>
        </article>
        <article className="ft-block-shot">
          <span className="ce-label">Plan check · options that exclude each other</span>
          <h3>Durvalumab, then sugemalimab</h3>
          <div className="cd-finding" data-severity={validatePlan.valid ? "ok" : "error"}>
            <strong>{validatePlan.valid ? <Check size={16} /> : <CircleAlert size={16} />} Plan {validatePlan.valid ? "valid" : "invalid"}</strong>
            <ul>{validatePlan.issues.map(i => <li key={i.detail}><b>{i.severity}</b> {i.detail}</li>)}</ul>
          </div>
          <p className="ft-caption">
            <code>validatePlan</code> on the stage III model, for the options {validatePlan.selected.join(" and ")}.{" "}
            <a href={src("src/lib/reasoning/reasoner.ts", "L845-L900")} {...ext}>Read validatePlan <ArrowUpRight size={14} /></a>
          </p>
        </article>
      </div>
      <p className="cd-try">
        Tick “History of interstitial lung disease” in the aid above. The browser mirror then flags {new Set(browser.alerts.map(a => a.option)).size} of the
        model’s options, each one that gives durvalumab, sugemalimab or osimertinib, whenever that option is shown.
        <Tip name="ild-checkpoint">{browser.alerts[0].basis}</Tip>
      </p>
      <table className="cd-where">
        <caption>Where each check runs</caption>
        <tbody>
          {rows.map(r => (
            <tr key={r.where}><th scope="row">{r.where}</th><td>{r.what} <a href={r.href} {...ext} aria-label={`Source: ${r.where}`}><ArrowUpRight size={14} /></a></td></tr>
          ))}
          <tr><th scope="row">Decision aids</th><td>The aids at /tools/ do not run safety gates.</td></tr>
        </tbody>
      </table>
    </section>
  );
}

function Local({ choose }: { choose: () => void }) {
  const [ta798] = regulatory;
  return (
    <section className="lp-container ce-section" id="local" aria-labelledby="local-title">
      <Heading id="local" kicker="Local guidance and labels" icon={<Landmark size={16} />} title="Same trial, different local answer.">
        <p>
          PACIFIC enrolled people whatever their PD-L1 level. Europe and England set a threshold of 1% of tumour cells. A guideline records US approval without one.
          The trial result does not change. What you can get locally does.
        </p>
      </Heading>
      <ul className="cd-statements">
        {statements.map(s => (
          <li key={s.id} className="ft-block-shot">
            <span className="ce-label"><Globe size={15} /> {s.label}</span>
            <blockquote>“{s.text}”</blockquote>
            <dl>
              <div><dt>Kind</dt><dd>{s.sourceKind}, {s.jurisdiction}</dd></div>
              <div><dt>Checked</dt><dd>{s.checkedOn}</dd></div>
              <div><dt>SHA-256 <Tip name="Statement hash">The id of a StatementRecord is the SHA-256 of its text, after Unicode NFC and whitespace normalisation. If the source changes a word, the hash changes and every claim and card that quotes it can be found.</Tip></dt><dd><code title={s.sha256}>{s.sha256.slice(0, 16)}…</code></dd></div>
              <div><dt>Cited by</dt><dd>{[...s.claims, ...s.cards].join(", ") || "Nothing yet"}</dd></div>
            </dl>
            <a className="lp-text-link" href={s.url} {...ext}>Read the source <ArrowUpRight size={14} /></a>
          </li>
        ))}
      </ul>
      <div className="cd-defeater ft-block-shot">
        <span className="ce-label">Defeater · {defeater.id} · {defeater.status}</span>
        <p>{defeater.statement}</p>
        <blockquote>“{defeater.quote.text}” <a href={defeater.quote.url} {...ext}>{defeater.quote.label} <ArrowUpRight size={14} /></a></blockquote>
      </div>
      <p className="cd-try">
        <button type="button" className="lp-text-link" onClick={choose}>Answer “Below 1%” in the aid</button>. The engine swaps the card for the NICE indication for the card below the European threshold.
      </p>
      <p className="ft-caption">
        TA798 is a real StatementRecord and regulatory record ({ta798.id}, {ta798.status}), and its text still appeared word for word on NICE’s page when we checked it.
        No aid card cites it yet: the PACIFIC card rests on NICE NG122 recommendation 1.6.18, which sets the same threshold. The EMA site refused our automated check, so its date is OnCo’s own.
      </p>
    </section>
  );
}

function Checklist({ answers, shown, ild, clear }: { answers: Answers; shown: Shown; ild: boolean; clear: () => void }) {
  const [status, setStatus] = useState("Copy the questions");
  const open = new Map<string, string[]>();
  for (const s of shown) for (const d of s.depends ?? []) open.set(d, [...(open.get(d) ?? []), cardById.get(s.id)!.title]);
  const flagged = ild ? [...new Set(safety.browser.alerts.filter(a => shown.some(s => s.id === a.option)).flatMap(a => a.drugs))] : [];
  const items = [
    ...[...open].map(([label, cards]) => `Find out: ${label}. It decides ${cards.length === 1 ? "one option" : `${cards.length} options`}: ${cards.join("; ")}.`),
    ...(flagged.length ? [`With a history of lung inflammation, ask for a review before ${flagged.join(" or ")}.`] : []),
    ...aid.questions,
  ];
  const answered = aid.inputs.map(i => `${i.label}: ${i.options.find(([v]) => v === answers[i.id])?.[1]}`);
  async function copy() {
    try {
      await navigator.clipboard.writeText([...items.map((q, i) => `${i + 1}. ${q}`), "", ...answered].join("\n"));
      setStatus("Copied");
    } catch {
      setStatus("Select the list to copy it");
    }
  }
  return (
    <section className="lp-container ce-section" id="checklist" aria-labelledby="checklist-title">
      <Heading id="checklist" kicker="For clinic" icon={<ClipboardList size={16} />} title="What your team still needs to check.">
        <p>Questions to take to your next appointment, built from your answers above. This is not medical advice and does not recommend a treatment.</p>
      </Heading>
      <div className="cd-checklist ft-block-shot">
        <ol aria-live="polite">{items.map(q => <li key={q}>{q}</li>)}</ol>
        <div className="cd-actions">
          <button type="button" onClick={copy} aria-live="polite">{status === "Copied" && <Check size={16} />} {status}</button>
          <button type="button" onClick={clear}>Clear my answers</button>
          <span>Your answers stay in this browser tab. Nothing is sent or saved.</span>
        </div>
      </div>
      <p className="ft-caption">The last {aid.questions.length} questions are the aid’s own. The others follow from what is undetermined.</p>
    </section>
  );
}

function Status() {
  const built = [
    ["Decision models as data", `${n("decisionModels")} models with situations, conflicts, prerequisites and open questions.`],
    ["Three-valued eligibility", "Applies, ineligible or undetermined, with the fewest questions that decide it."],
    ["Decision aids in the browser", `${n("servedAids")} aids, all compiled from decision models, run without a server.`],
    ["Safety gates", "Stated facts in the browser; care histories and whole plans in the engine."],
    ["Statement records", `${n("statementRecords")} quoted statements with check dates and SHA-256 hashes, deduplicated from ${n("statementQuotes")} quotations.`],
  ];
  const vision = [
    "Choosing a country on a card to see the local answer. The press release describes this; no aid has a country picker yet.",
    "A PACIFIC card that quotes the subgroup report on how PD-L1 samples were collected. That sentence is not in the corpus.",
    "Local appraisals such as TA798 feeding aid cards directly.",
  ];
  return (
    <section className="lp-container ce-section" id="status" aria-labelledby="status-title">
      <Heading id="status" kicker="Built and not yet built" icon={<BookOpen size={16} />} title="What works today.">
        <p>
          OnCo’s <a href={src("docs/VISION-PRESS-RELEASE.md", "L37-L62")} {...ext}>vision press release</a> describes an end state.
          We checked each part against the code at commit {source.commit.slice(0, 9)}.
        </p>
      </Heading>
      <div className="cd-status">
        <div>
          <h3><CircleCheck size={18} /> Built</h3>
          <dl>{built.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
        </div>
        <div>
          <h3><CircleHelp size={18} /> Still the vision</h3>
          <ul>{vision.map(v => <li key={v}>{v}</li>)}</ul>
        </div>
      </div>
      <details className="cd-tech" id="figures">
        <summary>How each number was computed</summary>
        <p>
          Run in a detached OnCo worktree at {source.commit}. The <a className="lp-text-link" href="/claims-decisions.md#how-each-number-was-computed">text version</a> lists the expression behind each one, and the generator is saved in Oncobase’s apps/app/docs/claims-decisions-snapshot.md.
        </p>
        <ul className="cd-figures">
          {Object.entries(figures).map(([k, f]) => <li key={k}><strong>{Number(f.value).toLocaleString("en-GB")}</strong> {f.label}</li>)}
        </ul>
      </details>
    </section>
  );
}

export default function ClaimsDecisionsPage() {
  const [answers, setAnswers] = useState<Answers>(START);
  const [ild, setIld] = useState(false);
  const shown = useMemo(() => decide(answerKey(answers)), [answers]);
  useEffect(() => {
    updateClientRouteMetadata(claimsDecisionsRouteMetadata());
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  const pickBelowOne = () => {
    setAnswers({ ...START, pdl1: "negative" });
    document.getElementById("eligibility")?.scrollIntoView();
  };
  return (
    <div className="landing-page ft-page ce-page cd-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#decisions-main">Skip to content</a>
        <PublicHeader items={nav} navLabel="Decision sections" />
        <main id="decisions-main">
          <section className="ft-hero-band" aria-labelledby="decisions-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Decisions</div>
              <h1 id="decisions-title">From evidence <span>to a care conversation.</span></h1>
              <p className="ft-hero-lede">
                You want to make a decision about your care, and you want something you can act on. There is rarely an obvious answer,
                because there is rarely a large randomised trial for exactly your situation. Even when there is one, the other options may have none.
              </p>
              <p className="ft-hero-lede">
                So the decision rests on imperfect information. OnCo models benefits under stated assumptions, draws on evidence from many places,
                and shows its structure. This page follows one real decision model from questions to the list you take to clinic.
              </p>
              <div className="ft-hero-actions">
                <a className="lp-button" href="#eligibility">Try the questions <ArrowRight size={16} /></a>
                <a className="lp-text-link" href="#status">What is built so far <ArrowRight size={16} /></a>
              </div>
            </div>
          </section>
          <Models />
          <Eligibility answers={answers} setAnswers={setAnswers} ild={ild} setIld={setIld} shown={shown} />
          <Safety />
          <Local choose={pickBelowOne} />
          <Checklist answers={answers} shown={shown} ild={ild} clear={() => { setAnswers(START); setIld(false); }} />
          <Status />
          <section className="ft-cta" aria-labelledby="decisions-cta">
            <div className="lp-container">
              <h2 id="decisions-cta">Follow the evidence behind each card.</h2>
              <div className="ft-hero-actions">
                <a className="lp-button" href="/claims"><ArrowLeft size={16} /> Explore the graph</a>
                <a className="lp-text-link" href="/claims/how-it-works">Technical walkthrough <ArrowRight size={16} /></a>
              </div>
            </div>
          </section>
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/features">Features</a>
                <a href="/claims">Claims engine</a>
                <a href="/claims/how-it-works">Technical walkthrough</a>
                <a href="/claims-decisions.md">For agents</a>
                <a href={src("docs/REASONING.md")} {...ext}><BookOpen size={15} /> OnCo documentation</a>
              </nav>
            </div>
            <p className="ft-footer-credit">
              Public OnCo records only. This page does not give medical advice or recommend treatment. Discuss decisions with your care team.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
