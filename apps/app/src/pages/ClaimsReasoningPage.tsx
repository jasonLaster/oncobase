import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Calculator, Check, CircleAlert, GitBranch, GitFork, Info, Scale, ShieldCheck, Terminal,
} from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsReasoningRouteMetadata } from "../special-route-metadata";
import {
  adc, backtest, certainty, citedCut, composition, compositions, counts, cuts, impact, kinds, onco, pending, pubmed, refusals, transfer,
  type Entry, type ImpactId, type Tier,
} from "./claims-reasoning-data";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import "./marketing-styles";
import claims from "./claims.css?inline";
import styles from "./claims-reasoning.css?inline";

adoptStyles("claims", claims);
adoptStyles("claims-reasoning", styles);

const nav = [["graph", "Overview"], ["kinds", "Claims"], ["transfer", "Assumptions"], ["certainty", "Certainty"], ["compose", "Estimates"], ["impact", "Impact"]] as const;
const doc = `${onco}/docs/TRANSFERABILITY-ASSUMPTIONS.md`;
const proposal = `${onco}/docs/proposals/10x-composition-algebra.md`;
const n = (value: number) => value.toLocaleString("en-US");

function Out({ href, children }: { href: string; children: ReactNode }) {
  return <a className="lp-text-link" href={href} target="_blank" rel="noopener noreferrer">{children} <ArrowUpRight size={15} /></a>;
}

// The ⓘ pattern from the Claims pages, for any technical aside.
function Tip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  return (
    <span className="ce-info">
      <button type="button" aria-label={`More about ${label}`} aria-describedby={id} popoverTarget={id}
        onFocus={e => { if (e.target.matches(":focus-visible")) tip.current?.showPopover(); }}
        onBlur={() => tip.current?.hidePopover()}><Info size={15} /></button>
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser"><b>{label}</b>{children}</span>
    </span>
  );
}

const levels: Tier[] = ["high", "moderate", "low", "very-low"];
const tierName = (tier: Tier) => tier === "very-low" ? "Very low" : tier[0].toUpperCase() + tier.slice(1);

function Bars({ tier }: { tier: Tier }) {
  const step = levels.indexOf(tier);
  return <span className="ce-tier"><span aria-hidden="true">{levels.map((l, i) => <i key={l} data-filled={i < 4 - step} />)}</span>{tierName(tier)}</span>;
}

function Ledger({ entries, start }: { entries: Entry[]; start: Tier }) {
  let at = levels.indexOf(start);
  return (
    <ol className="cr-ledger">
      {entries.map(e => {
        at = Math.min(3, at + e.steps);
        return <li key={e.domain + e.reason}><Bars tier={levels[at]} /><strong>{e.domain}{e.steps ? ` −${e.steps}` : ""}</strong><code>{e.reason}</code></li>;
      })}
    </ol>
  );
}

// The mini-graph: real ids, one worked chain through every concept on the page.
type Node = { id: string; col: number; kind: string; title: string; detail: string };
const nodes: Node[] = [
  { id: "create-x-dfs-hr-tnbc", col: 0, kind: "Result", title: "HR 0.58 (0.39 to 0.87)", detail: "CREATE-X, triple-negative subgroup: disease-free survival with capecitabine after chemotherapy without immunotherapy." },
  { id: "keynote-522-efs-36m-rcb2", col: 0, kind: "Result", title: "75.7% at 36 months", detail: "KEYNOTE-522, pembrolizumab arm: event-free survival for people with RCB-II residual disease." },
  { id: certainty.claim, col: 1, kind: "Effect claim", title: "Capecitabine lowered the hazard of recurrence", detail: "Reads the trials’ own results for people treated without immunotherapy. Graded very low." },
  { id: "residual-after-io-prognosis", col: 1, kind: "Prognosis claim", title: "Residual disease after pembrolizumab carries a high early risk", detail: "Holds the KEYNOTE-522 rate by residual cancer burden." },
  { id: transfer.claim, col: 1, kind: "Translation claim", title: "The effect carries over after pembrolizumab", detail: "Carries the effect claim into a setting no trial tested." },
  { id: transfer.assumption.id, col: 2, kind: "Typed assumption", title: "The ratio holds after immunotherapy", detail: "Bridges neoadjuvantImmunotherapy, carries a relative effect, falls back to no effect." },
  { id: transfer.defeater.id, col: 2, kind: "Defeater · open", title: "No randomized trial has tested this", detail: "Aimed at the assumption itself, so the assumption is contested." },
  { id: "capecitabine-ratio-carried-to-rcb2-event-free-survival", col: 2, kind: "Translation claim", title: "Holds five more assumptions for the estimate", detail: "Within RCB-II, on event-free survival, from randomization, with constant hazards, and that the rate stands for the person." },
  { id: composition.input, col: 3, kind: "Composed input", title: "85.1% central · 75.7% if the assumption fails", detail: "A planning input, not shown on any decision card. Its standing is contested while the defeater is open." },
  { id: "tnbc-after-chemotherapy#capecitabine", col: 3, kind: "Decision card", title: "Capecitabine card", detail: "Cites the effect and translation claims. A changed CREATE-X result reaches it." },
];
const steps = [
  { id: "kinds", label: "Claims", on: ["create-x-dfs-hr-tnbc", certainty.claim, transfer.claim], text: "An effect claim reads what a trial measured. A translation claim carries it to people the trial didn’t include." },
  { id: "transfer", label: "Assumptions", on: [transfer.claim, transfer.assumption.id, transfer.defeater.id], text: "The carry-over is a typed assumption. The defeater contests that assumption, not the whole claim." },
  { id: "certainty", label: "Certainty", on: ["create-x-dfs-hr-tnbc", certainty.claim, transfer.claim], text: "Randomized evidence starts high. Each stated reason lowers it: here to very low." },
  { id: "compose", label: "Estimates", on: ["create-x-dfs-hr-tnbc", "keynote-522-efs-36m-rcb2", "residual-after-io-prognosis", "capecitabine-ratio-carried-to-rcb2-event-free-survival", composition.input], text: "A rate from one trial and a ratio from another compose a planning figure, with a named case for each assumption." },
  { id: "impact", label: "Impact", on: ["create-x-dfs-hr-tnbc", certainty.claim, transfer.claim, "capecitabine-ratio-carried-to-rcb2-event-free-survival", composition.input, "tnbc-after-chemotherapy#capecitabine"], text: "Change the CREATE-X result and the report lists every claim, card and input that needs another look." },
];

function MiniGraph() {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string>();
  const current = steps[step];
  const lit = new Set(current.on);
  const node = nodes.find(x => x.id === picked);
  return (
    <section id="graph" className="ce-explorer lp-browser" aria-labelledby="graph-title">
      <div className="ce-toolbar">
        <h2 id="graph-title"><GitFork size={19} aria-hidden="true" /> One argument, five ideas</h2>
        <div className="cr-steps" role="group" aria-label="Step through the argument">
          {steps.map((s, i) => (
            <button key={s.id} type="button" aria-pressed={i === step} onClick={() => { setStep(i); setPicked(undefined); }}>
              <b>{i + 1}</b> {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="cr-canvas" role="group" aria-label="Select a record to read it">
        {["Results", "Claims", "Assumptions and doubts", "What uses them"].map((col, c) => (
          <div key={col} className="cr-col">
            <span className="cr-col-label">{col}</span>
            {nodes.filter(x => x.col === c).map(x => (
              <button key={x.id} type="button" className="cr-node" data-on={lit.has(x.id)} aria-pressed={picked === x.id}
                aria-controls="graph-notes" onClick={() => setPicked(x.id)}>
                <span>{x.kind}</span><strong>{x.title}</strong><code>{x.id}</code>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div id="graph-notes" className="ce-notes" aria-live="polite" aria-atomic="true">
        <p>{node ? <><strong>{node.kind}.</strong> {node.detail}</> : <><strong>{step + 1}. {current.label}.</strong> {current.text}</>}</p>
        <a className="lp-text-link" href={`#${current.id}`}>Read step {step + 1} <ArrowRight size={15} /></a>
      </div>
    </section>
  );
}

function Section({ id, icon, kicker, title, lede, children }: { id: string; icon: ReactNode; kicker: string; title: string; lede: ReactNode; children: ReactNode }) {
  return (
    <section className="lp-container ce-section" id={id} aria-labelledby={`${id}-title`}>
      <div className="lp-section-heading">
        <span className="ft-kicker">{icon} {kicker}</span>
        <h2 id={`${id}-title`}>{title}</h2>
        <p>{lede}</p>
      </div>
      {children}
    </section>
  );
}

function Pending({ children }: { children: ReactNode }) {
  return <aside className="cr-pending" aria-label="Pending change"><strong>Pending, not yet published.</strong> {children}</aside>;
}

function Kinds() {
  const max = kinds[0][1];
  return (
    <Section id="kinds" icon={<BookOpen size={16} />} kicker="1 · Claims, bindings and kinds" title="Say what kind of statement it is."
      lede="A trial measures a group of people. A claim says what that result means for a situation. OnCo records which kind of claim it is, because each kind needs different checks.">
      <div className="ft-block-shot cr-panel">
        <p className="cr-panel-head">{n(counts.claims)} claims at the pinned commit
          <Tip label="Kinds and bindings">Each result has a binding: its population, endpoint and comparison in a controlled vocabulary. The graph compares the binding with the claim on every evidence line and raises a gap where they differ. CLAIM_KINDS in argument-schema.ts lists the seven kinds.</Tip>
        </p>
        <ul className="cr-bars">
          {kinds.map(([kind, value]) => (
            <li key={kind}><span>{kind}</span><i style={{ width: `${(value / max) * 100}%` }} /><b>{n(value)}</b></li>
          ))}
        </ul>
      </div>
      <div className="ft-grid cr-grid">
        <article className="ft-card"><h3>Effect</h3><p>What a trial found for the people it enrolled.</p><code>{certainty.claim}</code></article>
        <article className="ft-card"><h3>Translation</h3><p>Carries a finding to people the trial didn’t include, and must say what it assumes.</p><code>{transfer.claim}</code></article>
        <article className="ft-card"><h3>Practice</h3><p>What a guideline or regulator says, quoted with its issuer.</p><code>tnbc-ta886-olaparib</code></article>
      </div>
      <Pending>
        On 17 December, {pending.rekinded} claims were re-kinded from translation to effect claims (commit 3a992d9e7). Each read a subgroup,
        an interaction test, a sensitivity analysis or an early data cut from the trial’s own results, so it carried nothing to another setting.
        Effect claims get more checks: the change raised {pending.doubts} doubts on {pending.doubtClaims} of them. It isn’t yet in the published
        source this page is pinned to.
      </Pending>
    </Section>
  );
}

function Transfer() {
  const [resolved, setResolved] = useState(false);
  const grade = resolved ? adc.resolved : adc.open;
  const a = transfer.assumption;
  return (
    <Section id="transfer" icon={<Scale size={16} />} kicker="2 · Typed transfer assumptions" title="Write down what has to be true."
      lede="When the evidence comes from different people, using it means assuming something. OnCo records that assumption as data: what it carries, which difference it bridges, and what follows if it’s wrong.">
      <div className="cr-split">
        <div className="ce-code cr-record">
          <span>{transfer.claim} · assumptions[0]</span>
          <dl>
            {([["id", a.id], ["kind", a.kind], ["bridges", a.bridges], ["carries", a.carries], ["failsTo", a.failsTo], ["untestedPer", a.untestedPer]] as const).map(([k, v]) => (
              <div key={k}><dt>{k}</dt><dd>{v}</dd></div>
            ))}
          </dl>
          <p>“{a.statement}”</p>
        </div>
        <div className="cr-aside">
          <h3><CircleAlert size={18} /> The defeater aims at the assumption</h3>
          <p>“{transfer.defeater.statement}”</p>
          <p><code>{transfer.defeater.id}</code> targets <code>{a.id}</code>, so the assumption is contested. If it fails, the
            composed estimate below falls back to no effect.</p>
          <p className="cr-small">This claim stays very low either way, because its own observational lines also grade very low.
            <Tip label="Two routes">gradeClaim grades a typed translation two ways, through its own evidence lines and through its premises plus its assumptions, and keeps the more certain route. Here both reach very low.</Tip></p>
          <Out href={transfer.defeater.href}>Read the defeater</Out>
        </div>
      </div>
      <div className="ft-block-shot cr-panel">
        <p className="cr-panel-head">Where the defeater changes the grade: <code>{adc.claim}</code></p>
        <p>“{adc.statement}” It rests on two trials, each graded moderate, and assumes: “{adc.assumption}”</p>
        <fieldset>
          <legend>Defeater <code>{adc.defeater.id}</code></legend>
          <label><input type="radio" name="adc" checked={!resolved} onChange={() => setResolved(false)} /> Open, as recorded</label>
          <label><input type="radio" name="adc" checked={resolved} onChange={() => setResolved(true)} /> Resolved (hypothetical)</label>
        </fieldset>
        <div className="ce-verdict" data-gap={!resolved} aria-live="polite" aria-atomic="true">
          <strong>{resolved ? <Check size={18} /> : <CircleAlert size={18} />} {tierName(grade.tier)} certainty</strong>
          <Ledger entries={grade.entries} start="moderate" />
        </div>
        <p className="cr-small">The defeater cites Mai et al.: “{adc.defeater.quote}” <Out href={adc.defeater.source}>Abstract</Out></p>
      </div>
      <ul className="cr-facts">
        <li><b>{counts.typedAssumptions}</b> typed assumptions on {counts.typedClaims} claims</li>
        <li><b>{counts.defeatersAimedAtAssumption}</b> defeaters aimed at an assumption</li>
        <li><b>{counts.untypedTranslations}</b> claims still state their assumption as one sentence
          <Tip label="What can be bridged">An assumption must name a recorded difference between the claim and a premise: a situation dimension, endpoint, time origin, intervention, comparator or regimen. The gate ratchet holds the untyped count at 45 or fewer.</Tip></li>
      </ul>
      <Pending>
        Commit 8121c677a types {pending.typed} more and aims {pending.aimedAdded} more defeaters at assumptions. With the re-kinding above, {pending.untyped} untyped
        claims remain and {pending.aimed} defeaters aim at an assumption. The two left, <code>{pending.left[0]}</code> and <code>{pending.left[1]}</code>,
        can’t be typed: the graph records no difference between them and their premises, so there is nothing to bridge.
      </Pending>
      <Out href={doc}>Read Transferability assumptions</Out>
    </Section>
  );
}

function Certainty() {
  return (
    <Section id="certainty" icon={<ShieldCheck size={16} />} kicker="3 · Certainty" title="Every downgrade has a reason."
      lede="OnCo grades each claim in GRADE style. A randomized trial starts high. Each concern lowers the grade by a step and is written down, so you can see why a claim is weak.">
      <div className="ft-block-shot cr-panel">
        <p className="cr-panel-head"><code>{certainty.claim}</code> <Out href={certainty.href}>Claim</Out></p>
        <Ledger entries={certainty.entries} start="high" />
      </div>
      <h3 className="cr-h3">When a later data cut replaces an earlier one</h3>
      <p className="cr-lede">Trials report again as follow-up grows. Each OlympiA result records the one it supersedes, and a gate stops any
        claim from resting only on superseded cuts. Across the graph, {n(counts.supersededResults)} results have been superseded.</p>
      <ol className="cr-cuts">
        {cuts.map((c, i) => (
          <li key={c.id} data-current={i === cuts.length - 1}>
            <span>{c.year} · median follow-up {c.followUp} years</span>
            <strong>HR {c.estimate} <small>({c.lower} to {c.upper})</small></strong>
            <code>{c.id}</code>
            <Out href={pubmed(c.pmid)}>Paper</Out>
          </li>
        ))}
      </ol>
      <p className="ft-caption">Invasive disease-free survival in OlympiA’s neoadjuvant subgroup. <code>{citedCut.claim}</code> cites only the 2026 cut.</p>
    </Section>
  );
}

function Compose() {
  const [pick, setPick] = useState(0);
  const s = composition.scenarios[pick];
  const pos = (v: number) => `${((v - 70) / 25) * 100}%`;
  return (
    <Section id="compose" icon={<Calculator size={16} />} kicker="4 · Composed estimates across trials" title="Combine trials, then show what could break."
      lede="No trial measured capecitabine after pembrolizumab in RCB-II disease. OnCo can still compute a planning figure from two trials, but only with each assumption named and a case for each one failing.">
      <div className="cr-split">
        <div className="ft-block-shot cr-panel">
          <p className="cr-panel-head"><code>{composition.input}</code></p>
          <p className="cr-formula">100 × {composition.baseline.value / 100} <sup>{composition.ratio.value}</sup> = <b>{composition.central}%</b>
            <Tip label="Proportional hazards">S = S0^HR. The baseline is KEYNOTE-522’s 36-month event-free survival in RCB-II. The exponent is CREATE-X’s triple-negative disease-free survival hazard ratio. Raising a rate to a ratio assumes the hazards kept one proportion across follow-up.</Tip></p>
          <p className="cr-small"><Out href={pubmed(composition.baseline.pmid)}>KEYNOTE-522 by RCB</Out> <Out href={pubmed(composition.ratio.pmid)}>CREATE-X</Out></p>
          <div className="cr-scale" aria-hidden="true">
            <i style={{ left: pos(composition.central) }} data-central />
            {s.value !== undefined && <b style={{ left: pos(s.value) }} />}
            {s.range && <u style={{ left: pos(s.range[0]), right: `calc(100% - ${pos(s.range[1])})` }} />}
            <span>70%</span><span>95%</span>
          </div>
        </div>
        <fieldset className="cr-cases">
          <legend>If this fails…</legend>
          {composition.scenarios.map((c, i) => (
            <label key={c.assumption}>
              <input type="radio" name="case" checked={pick === i} onChange={() => setPick(i)} />
              <span><code>{c.assumption}</code>{c.failsTo && <small> fails to {c.failsTo}</small>}</span>
              <b>{c.value !== undefined ? `${c.value}%` : c.range ? `${c.range[0]}–${c.range[1]}%` : "No figure"}</b>
            </label>
          ))}
        </fieldset>
      </div>
      <p className="ft-caption">Ratio-interval cases move one ratio to an end of its own 95% interval. None is a confidence interval of the composed figure.</p>
      <h3 className="cr-h3">Built and wired in</h3>
      <div className="cr-table">
        <table>
          <caption>The {counts.composedInputs} live composed planning inputs. None is shown on a decision card.</caption>
          <thead><tr><th scope="col">Input</th><th scope="col">Used by</th><th scope="col">Central</th><th scope="col">Standing</th></tr></thead>
          <tbody>{compositions.map(c => <tr key={c.id}><td><code>{c.id}</code></td><td><code>{c.use}</code></td><td>{c.central}%</td><td>{c.standing}</td></tr>)}</tbody>
        </table>
      </div>
      <div className="ft-grid cr-grid">
        <article className="ft-card">
          <h3>Seven refusals</h3>
          <p>The engine gives no figure, whatever is assumed, when:</p>
          <ul className="cr-codes">{refusals.map(r => <li key={r}><code>{r}</code></li>)}</ul>
        </article>
        <article className="ft-card">
          <h3>A joint interval, when it’s honest</h3>
          <p>With two or more ratios, the engine moves them together to the ends of one interval on the log scale. Only the CDK4/6 input
            has two ratios, and it gets no joint interval: OlympiA’s 0.648 isn’t the geometric centre of 0.508 to 0.823, so no standard
            error is rebuilt from it.</p>
        </article>
        <article className="ft-card">
          <h3>The hazard-shape assumption</h3>
          <p>Each of the five ratios in these inputs now carries a <code>hazard-shape</code> assumption. It isn’t evidence that hazards
            were proportional. It records that the figure relies on it and what the source says, and it fails to “unknown direction”.</p>
        </article>
      </div>
      <h3 className="cr-h3">A proposal, not built: comparing trials through a shared control</h3>
      <div className="cr-pending cr-proposal">
        <p><strong>Proposal.</strong> An anchored indirect comparison (<code>bucher-indirect</code>) would compare two treatments that were each
          tested against the same control. It is Phase 2 of a proposal and isn’t in the engine. Its back-test script is built and reports:</p>
        <ul>
          <li>A standard error can be rebuilt from {n(backtest.rebuilt)} of {n(backtest.ratios)} cited hazard-ratio intervals; {backtest.refused} are refused.</li>
          <li>In {backtest.inside} of {backtest.triangles} within-trial triangles the direct estimate lies inside the indirect interval.
            Treating legs that share a control as independent overstates the standard error {backtest.seMin} to {backtest.seMax} times.</li>
          <li>The graph holds {backtest.across} across-trial triangles, so the case that matters for patients can’t be back-tested yet.</li>
          <li>For all {backtest.pairs} candidate pairs, the indirect interval contains 1. That means these trials don’t separate the options. It doesn’t mean the options are the same.</li>
        </ul>
        <div className="ce-links"><Out href={proposal}>Read the proposal</Out><Out href={`${onco}/docs/proposals/indirect-backtest.md`}>Read the back-test</Out></div>
      </div>
    </Section>
  );
}

function Impact() {
  const [id, setId] = useState<ImpactId>("create-x-dfs-hr-tnbc");
  const report = impact[id];
  const command = `npx tsx scripts/reasoning/report.ts --impact ${id}`;
  return (
    <Section id="impact" icon={<GitBranch size={16} />} kicker="5 · Impact tracing" title="Change one result. See what moves."
      lede="When a trial reports again or a number is corrected, OnCo follows it through every claim that depends on it to the cards and planning inputs that need another look.">
      <div className="ce-impact ft-block-shot">
        <label>
          Trace a result
          <select value={id} onChange={e => setId(e.target.value as ImpactId)}>
            {(Object.keys(impact) as ImpactId[]).map(k => <option key={k} value={k}>{impact[k].label}</option>)}
          </select>
        </label>
        <dl aria-live="polite" aria-atomic="true">
          {([["Direct claims", report.direct], ["Dependent claims", report.transitive], ["Decision cards", report.cards],
            ["Model inputs", report.inputs], ["Trial records", report.trials]] as const).map(([name, ids]) => (
            <div key={name}><dt><b>{ids.length}</b> {name}</dt><dd>{ids.length ? ids.map(x => <code key={x}>{x}</code>) : "None linked"}</dd></div>
          ))}
        </dl>
      </div>
      <div className="ce-terminal">
        <div className="ce-toolbar"><span><Terminal size={16} /> Output pinned from this command at {"33085788a"}</span></div>
        <code>{command}</code>
      </div>
      <p className="cr-lede">An assumption can be traced the same way. <code>impactOfAssumption</code> on <code>{transfer.assumption.id}</code> reaches{" "}
        {transfer.impact.claims.length} claims, the composed input <code>{transfer.impact.inputs[0]}</code>, the card <code>{transfer.impact.cards[0]}</code>{" "}
        and the decision option <code>{transfer.impact.options[0]}</code>.</p>
      <Out href={`${onco}/src/lib/reasoning/argument.ts#L1011-L1024`}>Read impactOfResult</Out>
    </Section>
  );
}

export default function ClaimsReasoningPage() {
  useEffect(() => {
    updateClientRouteMetadata(claimsReasoningRouteMetadata());
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="landing-page ft-page ce-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#claims-main">Skip to content</a>
        <PublicHeader items={nav} navLabel="Reasoning sections" />
        <main id="claims-main">
          <section className="ft-hero-band" aria-labelledby="reasoning-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Reasoning</div>
              <h1 id="reasoning-title">Reasoning when <span>evidence is imperfect.</span></h1>
              <p className="ft-hero-lede">You want to make a decision about your care, and you want something you can act on. There is rarely an
                obvious thing to do, because there is rarely a large randomized trial for exactly your situation. Even when one exists, you may be
                weighing options that have none.</p>
              <p className="ft-hero-lede">So you decide on imperfect information. That means modelling benefits under stated assumptions, drawing on
                evidence from many places, as transparently and with as much structure as possible. This page shows how OnCo does that, with real records.</p>
              <MiniGraph />
              <p className="ft-caption">Every box is a real record in OnCo at commit 33085788a. This is not medical advice.</p>
            </div>
          </section>
          <Kinds />
          <Transfer />
          <Certainty />
          <Compose />
          <Impact />
          <section className="ft-cta" aria-labelledby="next-title">
            <div className="lp-container">
              <h2 id="next-title">Follow one evidence line in detail.</h2>
              <p>Ask your care team which assumptions could change your choice.</p>
              <div className="ft-hero-actions">
                <a className="lp-button" href="/claims/how-it-works">Technical walkthrough <ArrowRight size={16} /></a>
                <Out href={`${onco}/docs/REASONING.md`}>Read the engineering notes</Out>
              </div>
            </div>
          </section>
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/claims"><ArrowLeft size={15} /> Claims engine</a>
                <a href="/claims/how-it-works">Technical walkthrough</a>
                <a href="/claims-reasoning.md">For agents</a>
              </nav>
            </div>
            <p className="ft-footer-credit">These examples use public trial records in OnCo. Discuss treatment decisions with your care team.</p>
          </div>
        </footer>
      </div>
    </div>
  );
}
