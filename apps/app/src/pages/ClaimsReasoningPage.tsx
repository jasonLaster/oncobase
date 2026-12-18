import { useEffect, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsReasoningRouteMetadata } from "../marketing-route-metadata";
import {
  adc, claimUrl, commit, composition, contestedUrl, counts, kernel, measured, onco, pubmed, transfer, typedUrl, type Tier,
} from "./claims-reasoning-data";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { ClaimsSectionNav } from "./ClaimsSectionNav";
import "./marketing-styles";
import claims from "./claims.css?inline";
import styles from "./claims-reasoning.css?inline";

adoptStyles("claims", claims);
adoptStyles("claims-reasoning", styles);

const tierName: Record<Tier, string> = { high: "High", moderate: "Moderate", low: "Low", "very-low": "Very low" };

function Out({ href, children }: { href: string; children: ReactNode }) {
  return <a className="lp-text-link" href={href} target="_blank" rel="noopener noreferrer">{children} <ArrowUpRight size={15} /></a>;
}

/** A record id, linked to where it lives. */
function Rec({ id, href = claimUrl(id) }: { id: string; href?: string }) {
  return <a className="cr-rec" href={href} target="_blank" rel="noopener noreferrer"><code>{id}</code></a>;
}

function Section({ id, title, lede, children }: { id: string; title: string; lede: ReactNode; children: ReactNode }) {
  return (
    <section className="lp-container ce-section cr-section" id={id} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{title}</h2>
      <p className="cr-lede">{lede}</p>
      {children}
    </section>
  );
}

function Translation() {
  const s = transfer.source;
  return (
    <Section id="translation" title="One translation, as OnCo records it"
      lede="No trial has tested capecitabine after surgery for people who had pembrolizumab before it. The closest trial, CREATE-X, enrolled people who had chemotherapy alone.">
      <ol className="cr-rows">
        <li>
          <h3>Who was studied</h3>
          <div>
            <p>CREATE-X’s triple-negative subgroup, with cancer left after chemotherapy without immunotherapy. Disease-free survival,
              hazard ratio <b>{s.estimate}</b> ({s.lower} to {s.upper}).</p>
            <blockquote>“{s.quote}”</blockquote>
            <p className="cr-links"><Rec id={s.claim} /> <Out href={pubmed(s.pmid)}>CREATE-X</Out></p>
          </div>
        </li>
        <li>
          <h3>The question</h3>
          <div>
            <p>Does that benefit hold after chemotherapy <em>with</em> pembrolizumab? The translation claim carries the result over.</p>
            <p className="cr-links"><Rec id={transfer.claim} /> <Out href={transfer.href}>Source</Out></p>
          </div>
        </li>
        <li>
          <h3>What it assumes</h3>
          <div>
            <p>Each difference between the trial and the question must be named by a typed assumption, or the audit fails.</p>
            <div className="cr-assume">
              {transfer.assumptions.map(a => (
                <dl key={a.id} aria-label={`Assumption ${a.id}`}>
                  {([["id", a.id], ["kind", a.kind], ["bridges", a.bridges], ["carries", a.carries], ["failsTo", a.failsTo]] as const).map(([k, v]) => (
                    <div key={k}><dt>{k}</dt><dd><code>{v}</code></dd></div>
                  ))}
                  <div><dt>status</dt><dd data-status={a.status}>{a.status}</dd></div>
                </dl>
              ))}
            </div>
            <blockquote>“{transfer.assumptions[0].statement}”</blockquote>
          </div>
        </li>
        <li>
          <h3>The doubt on record</h3>
          <div>
            <p>A defeater aims at <code>{transfer.assumptions[0].id}</code> itself, not at the whole claim, so that assumption is contested:</p>
            <blockquote>“{transfer.defeater.statement}”</blockquote>
            <p className="cr-links"><Rec id={transfer.defeater.id} href={transfer.defeater.href} /></p>
          </div>
        </li>
        <li>
          <h3>What it reaches</h3>
          <div>
            <p>If the assumption changes, <code>impactOfAssumption</code> lists what needs another look: {transfer.impact.claims.length} claims,
              the planning figure below, the capecitabine decision card and {transfer.impact.options.length} decision option.</p>
            <p className="cr-links"><Rec id={transfer.impact.claims[1]} /> <Rec id={transfer.impact.cards[0]} href={`${onco}/src/data/decision-tools/tnbc-after-chemotherapy.ts`} />
              <Out href={`${onco}/src/lib/reasoning/transferability.ts#L305-L314`}>impactOfAssumption</Out></p>
          </div>
        </li>
      </ol>
    </Section>
  );
}

function Estimate() {
  const c = composition;
  return (
    <Section id="estimate" title="What the translation is worth"
      lede={<>KEYNOTE-522 measured 36-month event-free survival for people with RCB-II residual disease after pembrolizumab. Carrying
        CREATE-X’s ratio onto it gives a planning figure, with a named fallback for every assumption.</>}>
      <p className="cr-formula">100 × {c.baseline.value / 100}<sup>{c.ratio.value}</sup> = <b>{c.central}%</b></p>
      <p className="cr-links">
        <Out href={pubmed(c.baseline.pmid)}>KEYNOTE-522, {c.baseline.value}% (n {c.baseline.n})</Out>
        <Out href={pubmed(c.ratio.pmid)}>CREATE-X, HR {c.ratio.value}</Out>
        <Out href={c.href}><code>{c.input}</code></Out>
      </p>
      <div className="cr-table">
        <table>
          <thead><tr><th scope="col">If this assumption fails</th><th scope="col">It falls back to</th><th scope="col">36-month figure</th></tr></thead>
          <tbody>
            <tr><td>All hold</td><td>—</td><td><b>{c.central}%</b></td></tr>
            {c.cases.map(x => <tr key={x.assumption}><td><code>{x.assumption}</code></td><td>{x.failsTo}</td><td>{x.value}</td></tr>)}
          </tbody>
        </table>
      </div>
      <p className="ft-caption">Moving the CREATE-X ratio to the ends of its own 95% interval gives {c.interval.upper}% to {c.interval.lower}%.
        That is not a confidence interval for the composed figure. It is a planning input and appears on no decision card.</p>
    </Section>
  );
}

function Grade() {
  return (
    <Section id="grade" title="A doubt on an assumption lowers the grade"
      lede={<>Two trials each showed a survival gain from an antibody-drug conjugate. Nothing tested giving one after the other, so <Rec id={adc.claim} /> assumes:
        “{adc.assumption.statement}”</>}>
      <blockquote>“{adc.defeater.quote}” <Out href={adc.defeater.source}>Mai et al.</Out></blockquote>
      <div className="cr-table">
        <table>
          <caption>Both premises grade {tierName[adc.start].toLowerCase()}. The defeater <Rec id={adc.defeater.id} href={adc.defeater.href} /> aims at the assumption.</caption>
          <thead><tr><th scope="col">Defeater</th><th scope="col">Indirectness</th><th scope="col">Certainty</th></tr></thead>
          <tbody>
            <tr><td>Open, as recorded</td><td>−{adc.open.steps}</td><td><b>{tierName[adc.open.tier]}</b></td></tr>
            <tr><td>Resolved (what-if)</td><td>−{adc.resolved.steps}</td><td><b>{tierName[adc.resolved.tier]}</b></td></tr>
          </tbody>
        </table>
      </div>
      <p className="ft-caption">Of the {counts.defeatersAimedAtAssumption} defeaters aimed at an assumption, this is the only one whose resolution changes its claim’s grade.
        The capecitabine claim stays very low either way, because its own evidence also grades very low.</p>
    </Section>
  );
}

function Kernel() {
  const k = kernel;
  return (
    <Section id="kernel" title="The kernel"
      lede={<>“Kernel” is a role that several modules under <code>src/lib/reasoning/</code> play, not one file. The only file that
        carries the word is <a className="cr-rec" href={k.projection} target="_blank" rel="noopener noreferrer"><code>projection.ts</code></a>,
        “the claim projection kernel”: it computes once what any surface shows about a claim, and grades nothing itself.</>}>
      <div className="cr-table cr-stack">
        <table>
          <caption>Figures measured at OnCo <a href={`https://github.com/jasonLaster/OnCo/commit/${k.measuredAt}`} target="_blank" rel="noopener noreferrer"><code>{k.measuredAt.slice(0, 9)}</code></a>,
            {" "}as <Out href={k.table}>KERNEL.md</Out> records them.</caption>
          <thead><tr><th scope="col">Module</th><th scope="col">What it decides</th><th scope="col">At {k.measuredAt.slice(0, 9)}</th></tr></thead>
          <tbody>
            {k.modules.map(m => (
              <tr key={m.name}>
                <td>{m.name}{m.files.map(([f, href]) => <small key={f}><a className="cr-rec" href={href} target="_blank" rel="noopener noreferrer"><code>{f}</code></a></small>)}</td>
                <td>{m.does}</td>
                <td>{m.figure}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ft-caption">It is deterministic: it calls no language model and puts no number on belief. Where no claim compares two options,
        it leaves them incomparable instead of ranking them: {measured.incomparable.toLocaleString("en-US")} of {measured.pairs.toLocaleString("en-US")} pairs.</p>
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
        <PublicHeader current="claims" />
        <ClaimsSectionNav current="/claims/reasoning" />
        <main id="claims-main">
          <section className="ft-hero-band" aria-labelledby="reasoning-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Reasoning</div>
              <h1 id="reasoning-title">Translating trials <span>to your situation.</span></h1>
              <p className="ft-hero-lede">A trial measures one group of people. Your question is about you. OnCo’s reasoning engine writes down
                every step between the two: how the people studied differ from you, what has to be assumed to carry the result across, and how
                much each assumption lowers certainty.</p>
              <ul className="cr-facts">
                <li><a href={typedUrl} target="_blank" rel="noopener noreferrer"><b>{counts.typedAssumptions}</b> typed assumptions on {counts.typedClaims} claims</a></li>
                <li><a href={contestedUrl} target="_blank" rel="noopener noreferrer"><b>{counts.defeatersAimedAtAssumption}</b> defeaters aimed at an assumption</a></li>
                <li><a href={composition.href} target="_blank" rel="noopener noreferrer"><b>{counts.composedInputs}</b> planning figures built across trials</a></li>
              </ul>
              <p className="ft-caption">Counted at OnCo <a href={`https://github.com/jasonLaster/OnCo/tree/${commit}`} target="_blank" rel="noopener noreferrer"><code>{commit.slice(0, 9)}</code></a>.</p>
            </div>
          </section>
          <Translation />
          <Estimate />
          <Grade />
          <Kernel />
          <section className="ft-cta" aria-labelledby="next-title">
            <div className="lp-container">
              <h2 id="next-title">Read the rules behind each field.</h2>
              <div className="ft-hero-actions">
                <a className="lp-button" href="/claims/how-it-works">Technical walkthrough <ArrowRight size={16} /></a>
                <Out href={`${onco}/docs/TRANSFERABILITY-ASSUMPTIONS.md`}>Transferability assumptions</Out>
                <a className="lp-text-link" href="/claims/docs/kernel">The reasoning kernel <ArrowRight size={16} /></a>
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
