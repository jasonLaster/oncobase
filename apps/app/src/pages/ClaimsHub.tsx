import { useId, useRef, type ReactNode } from "react";
import {
  ArrowDown, ArrowRight, ArrowUpRight, BookOpenText, ChartColumn, FileSearch, Gauge, Info, Network,
  Scale, SearchX, Telescope, Waypoints,
} from "lucide-react";
import { asOf, counts, editionSeq, example, figures, sourceCommit } from "./claims-hub-snapshot.json";
import { VillageTexture } from "./LandingBrands";

const onco = `https://github.com/jasonLaster/OnCo/blob/${sourceCommit}`;
const pubmed = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
const number = (n: number) => n.toLocaleString("en-US");
const figureValues: Record<string, number> = Object.fromEntries(figures.map(f => [f.id, f.value]));
const figure = (id: string) => figureValues[id] ?? 0;
const asOfLabel = new Date(asOf + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const ledgerDays = [counts["ledger-first-run"], counts["ledger-last-run"]].map(at =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }));

/** An ⓘ button whose note opens on hover, focus or tap, like the trial notes on the worked examples. */
export function HubInfo({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  return (
    <span className="ce-info" onPointerLeave={e => { if (e.pointerType === "mouse") tip.current?.hidePopover(); }}>
      <button type="button" aria-label={label} aria-describedby={id} popoverTarget={id}
        onPointerEnter={e => { if (e.pointerType === "mouse") tip.current?.showPopover(); }}
        onFocus={e => { if (e.target.matches(":focus-visible")) tip.current?.showPopover(); }}
        onBlur={() => tip.current?.hidePopover()}>
        <Info size={15} />
      </button>
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser">
        <b>{title}</b>{children}
      </span>
    </span>
  );
}


function Interval({ estimate, lower, upper }: { estimate: number; lower: number; upper: number }) {
  return <>Hazard ratio {estimate.toFixed(2)} <span>(95% confidence interval {lower.toFixed(2)} to {upper.toFixed(2)})</span></>;
}

function RealCase() {
  const { premise, doubt, assumption, absence, claim, card } = example;
  return (
    <section className="lp-container ce-section ce-case" id="case" aria-labelledby="case-title">
      <div className="lp-section-heading">
        <span className="ft-kicker"><Scale size={17} /> A real question</span>
        <h2 id="case-title">No trial answers it exactly.</h2>
        <p>
          A fit person aged 70 or older has had surgery for stage III colon cancer. Would adding oxaliplatin to their
          chemotherapy help them live longer? The trials that showed a survival benefit were not limited to older
          people, and no trial limited to older people has reported survival yet.
        </p>
      </div>
      <ol className="ce-case-flow">
        <li data-role="measured">
          <span className="ce-label"><FileSearch size={16} /> What was measured</span>
          <strong>Stage III, two large trials</strong>
          <p className="ce-case-figure"><Interval {...premise} /></p>
          <p>{premise.people}. Overall survival favored adding oxaliplatin.</p>
          <a className="lp-text-link" href={pubmed(premise.pmid)} target="_blank" rel="noopener noreferrer">
            ACCENT pooled analysis, 2024 <ArrowUpRight size={15} />
          </a>
        </li>
        <li data-role="assumed">
          <span className="ce-label"><Waypoints size={16} /> What has to be assumed
            <HubInfo label="About this assumption" title={`${assumption.kind} · ${assumption.id}`}>{assumption.statement}</HubInfo>
          </span>
          <strong>The benefit carries over to people aged 70 or older</strong>
          <p>
            OnCo writes this down as a named assumption. It carries the relative effect across one difference, age.
            If it is wrong, the claim falls back to no effect.
          </p>
        </li>
        <li data-role="doubt">
          <span className="ce-label"><ChartColumn size={16} /> What raises doubt</span>
          <strong>Aged 70 or older, stage II or III</strong>
          <p className="ce-case-figure"><Interval {...doubt} /></p>
          <p>
            Pooled across three trials, this age group showed no clear survival benefit. The difference between age
            groups was not statistically significant either.
          </p>
          <a className="lp-text-link" href={pubmed(doubt.pmid)} target="_blank" rel="noopener noreferrer">
            ACCENT age analysis, 2013 <ArrowUpRight size={15} />
          </a>
        </li>
        <li data-role="searched">
          <span className="ce-label"><SearchX size={16} /> What is missing</span>
          <strong>No dedicated trial has reported</strong>
          <p>
            OnCo’s dated searches of PubMed and ClinicalTrials.gov found one randomized trial in people aged 70 to 90,{" "}
            {absence.ongoingTrial}, still recruiting with no posted results.
          </p>
          <a className="lp-text-link" href={`${onco}/${absence.path}`} target="_blank" rel="noopener noreferrer">
            Read the search record <ArrowUpRight size={15} />
          </a>
        </li>
      </ol>
      <div className="ce-case-outcome ft-block-shot">
        <div>
          <span className="ce-label">Certainty of the carried-over claim</span>
          <strong>Very low</strong>
          <p>
            It can be no more certain than the evidence it carries, and each assumption is recorded as a further step
            down. The stage III claim it starts from is graded high.
          </p>
        </div>
        <div>
          <span className="ce-label">Where it is used</span>
          <strong>{card.title}</strong>
          <p>
            A decision card on chemotherapy after bowel cancer surgery cites this claim next to the NICE guideline text.
            One question it suggests asking: “What do I give up by leaving oxaliplatin out, in plain numbers if you have
            them?”
          </p>
        </div>
      </div>
      <details className="ce-case-record">
        <summary>The assumption as OnCo stores it</summary>
        <pre><code>{[
          `id: "${assumption.id}"`,
          `kind: "${assumption.kind}"`,
          `from: ["${assumption.from}"]`,
          `bridges: ["${assumption.bridges}"]`,
          `carries: "${assumption.carries}"`,
          `failsTo: "${assumption.failsTo}"`,
          `untestedPer: "${assumption.untestedPer}"`,
        ].join("\n")}</code></pre>
        <p>
          The claim <code>{claim.id}</code> holds this assumption. The reasoner checks that every difference between
          the premise and the claim is bridged by a named assumption, and charges each one against the certainty grade.
        </p>
        <p className="ce-case-links">
          <a className="lp-text-link" href={`${onco}/${claim.path}`} target="_blank" rel="noopener noreferrer">Translation claim <ArrowUpRight size={15} /></a>
          <a className="lp-text-link" href={`${onco}/${card.path}`} target="_blank" rel="noopener noreferrer">Decision card <ArrowUpRight size={15} /></a>
          <a className="lp-text-link" href={`${onco}/docs/TRANSFERABILITY-ASSUMPTIONS.md`} target="_blank" rel="noopener noreferrer">How typed assumptions work <ArrowUpRight size={15} /></a>
        </p>
      </details>
    </section>
  );
}

function Numbers() {
  return (
    <section className="lp-container ce-section ce-numbers" id="numbers" aria-labelledby="numbers-title">
      <h2 id="numbers-title">The corpus on {asOfLabel}</h2>
      <dl>
        {figures.map(({ id, value, label, detail }) => (
          <div key={id}>
            <dt>{label} <HubInfo label={`How ${label} are counted`} title={label}>{detail}</HubInfo></dt>
            <dd>{number(value)}</dd>
          </div>
        ))}
      </dl>
      <p className="ft-caption">
        Counted from <a href={`https://github.com/jasonLaster/OnCo/tree/${sourceCommit}`} target="_blank" rel="noopener noreferrer">
          OnCo at {sourceCommit.slice(0, 9)}</a> and Explorer edition {editionSeq}. Each figure and the command
        that produced it is pinned in this page’s <a href="/claims.md#numbers">text version</a>.
      </p>
    </section>
  );
}

const built = [
  {
    path: "/claims/ingestion", icon: BookOpenText, title: "Ingestion",
    plain: "Agents read trial papers and record each reported result with the sentence it came from.",
    technical: "Worker pools extract PaperResult rows with a verbatim source span, and every run is logged in the ingestion ledger.",
    figure: `${number(counts["ledger-results-added"])} results from ${number(counts["ledger-pmids"])} papers in ${number(counts["ledger-runs"])} runs, ${ledgerDays[0]} to ${ledgerDays[1]}`,
  },
  {
    path: "/claims/reasoning", icon: Network, title: "Reasoning",
    plain: "When a trial doesn’t match the question, the gap is written down as an assumption anyone can check.",
    technical: "Typed transfer assumptions name what they bridge, what they carry and what the claim falls back to, and they lower the grade.",
    figure: `${number(figure("typed-assumptions"))} typed assumptions on ${number(counts["claims-with-typed-assumptions"])} claims`,
  },
  {
    path: "/claims/decisions", icon: Scale, title: "Decisions",
    plain: "Each decision lists the options, the evidence for and against each one and the questions still open.",
    technical: "Decision models give each option the situations it applies to, its arguments and the absence claims behind its uncertainties.",
    figure: `${number(figure("decision-models"))} decision models with ${number(counts["decision-options"])} options`,
  },
  {
    path: "/claims/explorer", icon: Telescope, title: "Explorer",
    plain: "Browse the papers, trials, claims and objections in OnCo’s corpus in one read-only app.",
    technical: "A Convex read model publishes numbered editions of the corpus, and Explorer reads only its public queries.",
    figure: `${number(counts["explorer-evidence-rows"])} evidence rows in edition ${editionSeq}`,
  },
  {
    path: "/claims/quality", icon: Gauge, title: "Quality",
    plain: "Fixed sets of questions and checks can be rerun after any change, so a drop in quality shows up as a lower score.",
    technical: "Evaluation commands cover extraction against gold cases, corpus consistency, held-out Ask questions and clinical safety probes.",
    figure: `${number(figure("eval-commands"))} evaluation commands`,
  },
] as const;

function Built() {
  return (
    <section className="lp-container ce-section" id="built" aria-labelledby="built-title">
      <div className="lp-section-heading">
        <span className="ft-kicker"><Waypoints size={17} /> What’s been built</span>
        <h2 id="built-title">Five parts, one argument graph.</h2>
        <p>Each part has its own page. Start with the plain idea, then read how it works.</p>
      </div>
      <ul className="ce-built">
        {built.map(({ path, icon: Icon, title, plain, technical, figure }) => (
          <li key={path}>
            <a className="ft-card" href={path}>
              <Icon size={22} />
              <h3>{title} <ArrowRight size={18} /></h3>
              <p>{plain}</p>
              <p className="ce-built-technical">{technical}</p>
              <strong>{figure}</strong>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The overview at /claims: the problem, one real case, the numbers and a map of the other Claims pages. */
export function ClaimsHub() {
  return (
    <>
      <section className="ft-hero-band ce-hub" aria-labelledby="claims-hub-title">
        <VillageTexture />
        <div className="ft-hero lp-container">
          <div className="ft-kicker"><Network size={17} /> Claims engine</div>
          <h1 id="claims-hub-title">There is rarely a trial for <span>exactly your situation.</span></h1>
          <figure className="ce-problem">
            <blockquote>
              <p>
                You want to make a decision about your care and you want something actionable. There is rarely an
                obvious thing to do, because there is rarely a large randomized trial for exactly your situation. Even
                when one exists, you may be weighing other options that have none. So you have to decide on imperfect
                information. That means modelling benefits under stated assumptions, drawing on evidence from many
                places, as transparently and with as much structure as possible.
              </p>
            </blockquote>
            <figcaption>The problem OnCo’s Claims engine is built for</figcaption>
          </figure>
          <p className="ft-hero-lede">
            This page follows one real question, counts what has been built so far and ends with three worked examples.
            It explains how the engine works. It is not medical advice and does not recommend a treatment.
          </p>
          <div className="ft-hero-actions">
            <a className="lp-button" href="#case">Follow a real question <ArrowDown size={16} /></a>
            <a className="lp-text-link" href="#built">What’s been built <ArrowDown size={16} /></a>
          </div>
        </div>
      </section>
      <RealCase />
      <Numbers />
      <Built />
    </>
  );
}
