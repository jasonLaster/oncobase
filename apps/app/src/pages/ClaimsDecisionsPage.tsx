import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowRight, ArrowUpRight, BookOpen, Check } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsDecisionsRouteMetadata } from "../marketing-route-metadata";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { ClaimsSectionNav } from "./ClaimsSectionNav";
import { aid, explorer, figures, regulatory, safety, source, statements } from "./claims-decisions-snapshot.json";
import { answerKey, decide, type Answers } from "./claims-decisions";
import "./marketing-styles";
import claimsStyles from "./claims.css?inline";
import styles from "./claims-decisions.css?inline";

adoptStyles("claims", claimsStyles);
adoptStyles("claims-decisions", styles);

const onco = `https://github.com/${source.repo}/blob/${source.commit}`;
const src = (path: string, lines?: string) => `${onco}/${path}${lines ? `#${lines}` : ""}`;
const site = "https://onco.jlast.io";
const slice = `${site}/slices/${explorer.slice.id}`;
const n = (key: keyof typeof figures) => Number(figures[key].value).toLocaleString("en-GB");
const cardById = new Map(aid.cards.map(c => [c.id, c]));
// The press release's own scenario (docs/VISION-PRESS-RELEASE.md): unresectable, after concurrent treatment, no
// growth, no PD-L1 report. EGFR and ALK tested negative so that only the PD-L1 question is open.
const START: Answers = { surgery: "no", treatment: "together", driver: "neither", pdl1: "unknown" };
const ext = { target: "_blank", rel: "noopener noreferrer" } as const;
const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a className="lp-text-link" href={href} {...ext}>{children} <ArrowUpRight size={14} /></a>
);

type Shown = ReturnType<typeof decide>;

function Result({ id, depends, ild }: { id: string; depends?: string[]; ild: boolean }) {
  const card = cardById.get(id)!;
  const [found, against] = card.meaning.split(" Against it: ");
  const alerts = ild ? safety.browser.alerts.filter(a => a.option === id) : [];
  return (
    <li className="cd-card" data-status={depends ? "undetermined" : "applies"}>
      <strong>{card.title}</strong>
      {depends && <span className="cd-depends">Waiting on: {depends.join(" and ")}</span>}
      {alerts.map(a => <span key={a.gate} className="cd-alert">Review first: {a.drugs.join(", ")} after lung inflammation ({a.gate})</span>)}
      <details>
        <summary>What the trials found</summary>
        <p><b>For.</b> {found}</p>
        {against && <p><b>Against.</b> {against}</p>}
        <Out href={card.url}>{card.source}</Out>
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
  const unranked = aid.incomparable.filter(([a, b]) => at.has(a) && at.has(b)).length > 0;
  return (
    <div className="cd-results" aria-live="polite">
      <h3>Applies <span>{applies.length}</span></h3>
      {applies.length ? <ul>{applies.map(s => <Result key={s.id} id={s.id} ild={ild} />)}</ul> : <p>None for these answers.</p>}
      {unranked && <p className="cd-note">Some of these were never compared in one trial, so their order is not a ranking.</p>}
      <h3>Waiting on an answer <span>{open.length}</span></h3>
      {open.length ? <ul>{open.map(s => <Result key={s.id} id={s.id} depends={s.depends} ild={ild} />)}</ul> : <p>Nothing turns on a missing answer.</p>}
      <details className="cd-out">
        <summary>Does not apply <span>{ruledOut.length}</span></summary>
        <ul>{ruledOut.map(c => <li key={c.id}>{c.title}</li>)}</ul>
      </details>
    </div>
  );
}

function Checklist({ answers, shown, ild, clear }: { answers: Answers; shown: Shown; ild: boolean; clear: () => void }) {
  const [status, setStatus] = useState("Copy the questions");
  const open = new Map<string, number>();
  for (const s of shown) for (const d of s.depends ?? []) open.set(d, (open.get(d) ?? 0) + 1);
  const flagged = ild ? [...new Set(safety.browser.alerts.filter(a => shown.some(s => s.id === a.option)).flatMap(a => a.drugs))] : [];
  const items = [
    ...[...open].map(([label, count]) => `What is my ${label}? It decides ${count === 1 ? "one option" : `${count} options`}.`),
    ...(flagged.length ? [`I have had lung inflammation. Should that be reviewed before ${flagged.join(" or ")}?`] : []),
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
    <div className="cd-checklist">
      <h3>Questions for your team</h3>
      <ol aria-live="polite">{items.map(q => <li key={q}>{q}</li>)}</ol>
      <div className="cd-actions">
        <button type="button" onClick={copy} aria-live="polite">{status === "Copied" && <Check size={16} />} {status}</button>
        <button type="button" onClick={clear}>Clear my answers</button>
        <span>Your answers stay in this tab. Nothing is sent or saved.</span>
      </div>
    </div>
  );
}

function Aid({ answers, setAnswers, ild, setIld, shown, clear }: {
  answers: Answers; setAnswers: (a: Answers) => void; ild: boolean; setIld: (v: boolean) => void; shown: Shown; clear: () => void;
}) {
  return (
    <section className="lp-container ce-section" id="aid" aria-labelledby="aid-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">A real decision aid</span>
        <h2 id="aid-title">Stage III lung cancer, after chemoradiotherapy.</h2>
        <p>
          The {aid.cards.length} options in OnCo’s stage III non-small-cell lung cancer model, behind its four questions.
          Change an answer and the options regroup.
        </p>
      </div>
      <div className="cd-aid lp-browser">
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
        <Checklist answers={answers} shown={shown} ild={ild} clear={clear} />
      </div>
      <p className="ft-caption cd-links">
        <span>The aid’s compiled table covers all {n("aidAnswerSets")} answer sets in {n("aidDistinctResults")} distinct results, and agrees with OnCo’s own aid on every one.</span>
        <Out href={aid.route}>Open the aid</Out> <Out href={slice}>Its model in the Explorer</Out>
      </p>
    </section>
  );
}

function How() {
  const rows = [
    ["Applies", "One of the option’s situations matches everything you answered.", "siii-pacific with PD-L1 at 1% or more"],
    ["Waiting on an answer", "Nothing contradicts it, but a question that decides it is unanswered. OnCo names only the questions that could change the result.", "siii-pacific while PD-L1 is unknown"],
    ["Does not apply", "Every situation it was studied in contradicts an answer.", "siii-laura without an EGFR mutation"],
  ];
  return (
    <section className="lp-container ce-section" id="how" aria-labelledby="how-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">How an option is decided</span>
        <h2 id="how-title">Each option says who it was studied in.</h2>
        <p>
          An option carries the situations its trials enrolled, the claims for and against it, and the options it cannot be combined with.
          Your answers are matched against those situations, which gives three results, not two.
        </p>
      </div>
      <div className="cd-how">
        <table className="cd-table">
          <thead><tr><th scope="col">Result</th><th scope="col">Rule</th><th scope="col">Example</th></tr></thead>
          <tbody>{rows.map(([r, rule, ex]) => <tr key={r}><th scope="row">{r}</th><td>{rule}</td><td><code>{ex}</code></td></tr>)}</tbody>
        </table>
        <div className="ce-code" aria-label="Excerpt of the PACIFIC option and its situation">
          <span>nsclc-stage3 · one option and its situation</span>
          <pre><code>{`{ id: "siii-pacific",
  appliesTo: "nice",
  conflictsWith: ["siii-gem"] }

nice = {
  clinicalStage: ["III"],
  resectability: ["locally-advanced"],
  nsclcCrt: ["after-concurrent-stable"],
  driverAlteration: ["no-egfr-alk"],
  pdl1TumourCells: ["1-to-49", "50-or-more"] }`}</code></pre>
        </div>
      </div>
      <p className="ft-caption cd-links">
        <Out href={src("src/data/reasoning/nsclc-stage3/decision.ts", "L9-L90")}>The model</Out>
        <Out href={src("src/lib/reasoning/eligibility.ts", "L255-L271")}>The eligibility rule</Out>
        <Out href={src("src/lib/reasoning/eligibility.ts", "L351-L362")}>compileLookupTable</Out>
      </p>
    </section>
  );
}

function Checks() {
  const { plan, validatePlan, browser } = safety;
  const flagged = new Set(browser.alerts.map(a => a.option)).size;
  const conflict = validatePlan.issues.find(i => i.severity === "error")!;
  const rows = [
    {
      check: "Lung inflammation before immunotherapy or osimertinib",
      result: `Flags ${flagged} of the ${aid.cards.length} options. Try the box in the aid above.`,
      where: "This page and OnCo’s reasoning page",
      href: src("src/components/ReasoningWorkbench.tsx", "L372"),
    },
    {
      check: "Options that cannot be combined",
      result: `Plan rejected: ${conflict.detail}.`,
      where: "OnCo’s plan checks",
      href: src("src/lib/reasoning/reasoner.ts", "L845-L900"),
    },
    {
      check: "Lifetime anthracycline dose",
      result: `Hold on a second doxorubicin course: ${plan.cumulative.knownTotal} mg/m² already recorded, a floor because one course has no dose. From a synthetic history in OnCo’s tests.`,
      where: "OnCo’s plan checks",
      href: src("src/lib/reasoning/care-timeline.test.ts", "L339-L361"),
    },
  ];
  return (
    <section className="lp-container ce-section" id="checks" aria-labelledby="checks-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">Safety checks</span>
        <h2 id="checks-title">Could it help, and can it be given now?</h2>
        <p>
          The trials say what an option did. Safety checks ask whether it can be given to you, given what has happened before.
          A check holds an option for review; it does not change the evidence.
        </p>
      </div>
      <table className="cd-table lp-browser">
        <thead><tr><th scope="col">Check</th><th scope="col">What it found</th><th scope="col">Runs in</th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.check}><th scope="row">{r.check}</th><td>{r.result}</td><td><Out href={r.href}>{r.where}</Out></td></tr>
          ))}
        </tbody>
      </table>
      <p className="ft-caption">
        {n("browserGates")} checks on stated facts run in the browser. Checks over a whole care history or plan run only in OnCo’s engine. The decision aids on onco.jlast.io do not run safety checks yet.
      </p>
    </section>
  );
}

function Local({ choose }: { choose: () => void }) {
  const [ta798] = regulatory;
  return (
    <section className="lp-container ce-section" id="local" aria-labelledby="local-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">Local guidance</span>
        <h2 id="local-title">Same trial, different local answer.</h2>
        <p>
          PACIFIC enrolled people whatever their PD-L1 level. England and Europe limit durvalumab to tumours with PD-L1 on at least 1% of cells.
          A guideline records US approval without that limit. Each source is stored word for word, with the date it was checked and a hash that changes if the text does.
        </p>
      </div>
      <table className="cd-table cd-sources lp-browser">
        <thead><tr><th scope="col">Source</th><th scope="col">What it says</th><th scope="col">Checked</th></tr></thead>
        <tbody>
          {statements.map(s => (
            <tr key={s.id}>
              <th scope="row"><Out href={s.url}>{s.label}</Out><span>{s.sourceKind.replace("-", " ")}</span></th>
              <td><q>{s.text}</q></td>
              <td>{s.checkedOn}<code title={`SHA-256 ${s.sha256}`}>{s.sha256.slice(0, 12)}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="cd-try">
        <button type="button" className="lp-text-link" onClick={choose}>Answer “Below 1%” in the aid</button> to see the NICE option give way to the one outside the European limit.
      </p>
      <p className="ft-caption">
        No option cites TA798 yet ({ta798.id}); the PACIFIC option rests on NICE NG122, which sets the same limit. The EMA site refused our automated check, so its date is OnCo’s.
      </p>
    </section>
  );
}

function Status() {
  const built = [
    ["models", <><a href={`${site}/slices`} {...ext}>{n("decisionModels")} decision models</a> with {n("options")} options</>, "Built"],
    ["slice", <><a href={slice} {...ext}>This model’s slice</a>: {explorer.slice.claims} claims, {explorer.slice.openDefeaters} open challenges</>, "Built"],
    ["aids", <><a href={`${site}/tools/`} {...ext}>{n("servedAids")} decision aids</a>, all compiled from models, running in the browser</>, "Built"],
    ["statements", <><a href={src("src/lib/reasoning/statements.ts", "L38")} {...ext}>{n("statementRecords")} quoted statements</a> with check dates and hashes</>, "Built"],
    ["country", "Choosing a country on an option to see the local answer", "Not yet"],
    ["appraisals", "Local appraisals such as TA798 feeding options directly", "Not yet"],
    ["sampling", "A PACIFIC option quoting how PD-L1 samples were collected. That sentence is not in the corpus", "Not yet"],
  ] as const;
  return (
    <section className="lp-container ce-section" id="status" aria-labelledby="status-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">Built and not yet built</span>
        <h2 id="status-title">What works today.</h2>
        <p>Checked against OnCo’s <a className="lp-text-link" href={src("docs/VISION-PRESS-RELEASE.md", "L37-L62")} {...ext}>vision press release</a>.</p>
      </div>
      <table className="cd-table cd-status lp-browser">
        <tbody>{built.map(([key, what, state]) => <tr key={key}><td>{what}</td><td data-state={state}>{state}</td></tr>)}</tbody>
      </table>
      <p className="ft-caption">
        Counted from <a href={`https://github.com/${source.repo}/tree/${source.commit}`} {...ext}>OnCo at {source.commit.slice(0, 9)}</a> and
        Explorer edition {explorer.edition}. The <a href="/claims-decisions.md#how-each-number-was-computed">text version</a> lists how each was computed.
      </p>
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
    document.getElementById("aid")?.scrollIntoView();
  };
  return (
    <div className="landing-page ft-page ce-page cd-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#decisions-main">Skip to content</a>
        <PublicHeader current="claims" />
        <ClaimsSectionNav current="/claims/decisions" />
        <main id="decisions-main">
          <section className="ft-hero-band" aria-labelledby="decisions-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker">Decisions</div>
              <h1 id="decisions-title">Where the claims <span>meet your options.</span></h1>
              <p className="ft-hero-lede">
                OnCo translates the closest published trials into claims about your situation: who was studied, what was measured,
                and what has to be assumed to carry the result over to you. A decision model puts those claims under each option your team might offer.
              </p>
              <div className="ft-hero-actions">
                <a className="lp-button" href="#aid">Try a real decision aid <ArrowRight size={16} /></a>
                <Out href={slice}>See the model in the Explorer</Out>
              </div>
            </div>
          </section>
          <Aid answers={answers} setAnswers={setAnswers} ild={ild} setIld={setIld} shown={shown}
            clear={() => { setAnswers(START); setIld(false); }} />
          <How />
          <Checks />
          <Local choose={pickBelowOne} />
          <Status />
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/claims">Claims engine</a>
                <a href="/claims/how-it-works">How it works</a>
                <a href="/claims-decisions.md">For agents</a>
                <a href="/claims/docs/compiler">The decision compiler</a>
                <a href={src("docs/REASONING.md")} {...ext}><BookOpen size={15} /> OnCo documentation</a>
              </nav>
            </div>
            <p className="ft-footer-credit">Public OnCo records only. This page does not give medical advice or recommend treatment.</p>
          </div>
        </footer>
      </div>
    </div>
  );
}
