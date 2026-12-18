import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowDown, ArrowUpRight, FileText, Info, Network } from "lucide-react";
import { claimsDocPath, claimsDocs, type ClaimsDocSlug } from "../claims-docs-routes";
import { asOf, counts, editionSeq, example, figures, sourceCommit } from "./claims-hub-snapshot.json";
import { suiteCount as qualitySuites } from "./claims-quality-snapshot.json";
import { VillageTexture } from "./LandingBrands";

const onco = `https://github.com/jasonLaster/OnCo/blob/${sourceCommit}`;
const pubmed = (pmid: string) => `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`;
const number = (n: number) => n.toLocaleString("en-US");
const figureValues: Record<string, number> = Object.fromEntries(figures.map(f => [f.id, f.value]));
const figure = (id: string) => number(figureValues[id] ?? 0);
const day = (at: string, year?: boolean) =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: year ? "numeric" : undefined, timeZone: "UTC" });

/** An ⓘ button whose note opens on hover, focus or tap, like the trial notes on the worked examples. */
function HubInfo({ label, title, children }: { label: string; title: string; children: ReactNode }) {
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

const { premise, doubt, assumption, absence, claim, card } = example;
type Estimate = { estimate: number; lower: number; upper: number };
const ci = (r: Estimate) => `${r.estimate.toFixed(2)} (95% confidence interval ${r.lower.toFixed(2)} to ${r.upper.toFixed(2)})`;
const link = (href: string, text: string) =>
  <a className="lp-text-link" href={href} target="_blank" rel="noopener noreferrer">{text} <ArrowUpRight size={15} /></a>;

// Each step's text carries everything the picture shows, so the picture is hidden from assistive technology.
const steps: { kicker: string; title: string; body: ReactNode }[] = [
  {
    kicker: "The problem", title: "You have to decide on imperfect information.",
    body: <figure className="ce-problem">
      <blockquote><p>
        There is rarely a large randomized trial for exactly your situation, and the other options may have none.
        So OnCo models the benefit from the closest evidence, with every assumption stated.
      </p></blockquote>
      <figcaption>Why OnCo’s Claims engine exists</figcaption>
    </figure>,
  },
  {
    kicker: "What was measured", title: "In stage III colon cancer, oxaliplatin helped.",
    body: <>
      <p>Two large trials pooled {premise.people.replace(" in MOSAIC and NSABP C-07", "")}. Adding oxaliplatin after surgery gave a hazard ratio for death of {ci(premise)}.</p>
      {link(pubmed(premise.pmid), "ACCENT pooled analysis, 2024")}
    </>,
  },
  {
    kicker: "What raises doubt", title: "In people aged 70 or older, the benefit wasn’t clear.",
    body: <>
      <p>Across three trials, people aged 70 or older with stage II or III disease had a hazard ratio of {ci(doubt)}. The difference between age groups wasn’t statistically significant either.</p>
      {link(pubmed(doubt.pmid), "ACCENT age analysis, 2013")}
    </>,
  },
  {
    kicker: "What is missing", title: "No trial in older people has reported.",
    body: <>
      <p>OnCo’s dated searches found one randomized trial in people aged 70 to 90, {absence.ongoingTrial}. It is still recruiting.</p>
      {link(`${onco}/${absence.path}`, "Read the search record")}
    </>,
  },
  {
    kicker: "What has to be assumed", title: "So the gap is written down as an assumption.",
    body: <>
      <p>
        Using the first result for someone over 70 assumes the benefit carries over across age. OnCo stores that as a
        typed <code>{assumption.kind}</code> assumption. If it is wrong, the claim falls back to no effect.{" "}
        <HubInfo label="The assumption in full" title={assumption.id}>{assumption.statement}</HubInfo>
      </p>
      {link(`${onco}/docs/TRANSFERABILITY-ASSUMPTIONS.md`, "How typed assumptions work")}
    </>,
  },
  {
    kicker: "How certain", title: "Certainty is very low, and the page says so.",
    body: <>
      <p>
        The carried-over claim can be no more certain than its evidence, and each assumption costs a step. The decision
        card “{card.title}” cites it next to the guideline text.
      </p>
      <p className="ce-story-links">{link(`${onco}/${claim.path}`, "The claim")} {link(`${onco}/${card.path}`, "The decision card")}</p>
    </>,
  },
];

// Hazard ratios on a log axis from 0.6 to 1.4, as a percentage of the track.
const at = (hr: number) => (Math.log(hr / 0.6) / Math.log(1.4 / 0.6)) * 100;
const span = (r: Estimate) => ({ left: `${at(r.lower)}%`, width: `${at(r.upper) - at(r.lower)}%` });
const mark = (r: Estimate) => ({ left: `${((at(r.estimate) - at(r.lower)) / (at(r.upper) - at(r.lower))) * 100}%` });

/**
 * Every row and label has its place from the start, so the figure never changes height as steps reveal it: a step
 * only draws an interval, a placeholder or the assumed carry-over into a row that is already there.
 */
function StoryFigure({ step }: { step: number }) {
  return (
    <div className="ce-story-figure" aria-hidden="true">
      <div className="ce-plot-head">
        <span>Hazard ratio for death</span>
        <span className="ce-story-verdict" data-on={step >= 5}>
          Certainty <span className="ce-meter"><b /><i /><i /><i /></span> <strong>Very low</strong>
        </span>
      </div>
      <div className="ce-plot">
        <div className="ce-plot-null" style={{ "--at": at(1) } as CSSProperties}><span>No difference</span></div>
        <div className="ce-plot-row" data-on={step >= 1} data-tone="measured">
          <span>Stage III</span>
          <div><i style={span(premise)}><b style={mark(premise)} /></i></div>
        </div>
        <div className="ce-plot-row" data-on={step >= 2} data-tone="doubt">
          <span>Aged 70+</span>
          <div><i style={span(doubt)}><b style={mark(doubt)} /></i></div>
        </div>
        <div className="ce-plot-row" data-on={step >= 3} data-tone={step >= 4 ? "assumed" : "missing"}>
          <span>Trial in 70+</span>
          <div>
            <em data-on={step === 3}>Not reported yet</em>
            <i className="ce-plot-assumed" data-on={step >= 4} style={span(premise)}><b style={mark(premise)} /></i>
          </div>
        </div>
        <div className="ce-plot-axis"><span>← Favors oxaliplatin</span><span>Favors leaving it out →</span></div>
      </div>
      <p className="ce-plot-note" data-on={step >= 4}>Dashed: stage III result, assumed to carry over</p>
    </div>
  );
}

function Story() {
  const [step, setStep] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => {
    // The step whose heading crosses a band around the middle of the screen drives the picture.
    // Watching each step's heading, not the whole step, keeps the heading clear of the sticky figure on a phone.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) setStep(Number(entry.target.closest<HTMLElement>("li")?.dataset.step ?? 0));
      }
    }, { rootMargin: "-50% 0px -42% 0px" });
    list.current?.querySelectorAll("h3").forEach(heading => observer.observe(heading));
    return () => observer.disconnect();
  }, []);
  return (
    <section className="lp-container ce-story" id="case" aria-labelledby="case-title">
      <h2 id="case-title" className="ce-story-title">One real question, <span>step by step.</span></h2>
      <p className="ce-story-question">Would oxaliplatin help a fit person aged 70 or older with stage III colon cancer live longer?</p>
      <div className="ce-story-grid" data-step={step}>
        <StoryFigure step={step} />
        <ol ref={list}>
          {steps.map(({ kicker, title, body }, i) => (
            <li key={kicker} data-step={i} data-active={step === i}>
              <span className="ft-kicker">{kicker}</span>
              <h3>{title}</h3>
              {body}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** The top of /claims: a short promise, then one real question told as the reader scrolls. */
export function ClaimsHub() {
  return (
    <>
      <section className="ft-hero-band ce-hub" aria-labelledby="claims-hub-title">
        <VillageTexture />
        <div className="ft-hero lp-container">
          <div className="ft-kicker"><Network size={17} /> Claims engine</div>
          <h1 id="claims-hub-title">There is rarely a trial for <span>exactly your situation.</span></h1>
          <p className="ft-hero-lede">
            OnCo builds claims around your situation by translating the closest published trials. It writes down
            every step: who was studied, which outcomes were measured, and what has to be assumed to carry the
            results over to you.
          </p>
          <div className="ft-hero-actions">
            <a className="lp-button" href="https://onco.jlast.io/claims" target="_blank" rel="noopener noreferrer">Explore the claims <ArrowUpRight size={16} /></a>
            <a className="lp-text-link" href="#case">Follow a real question <ArrowDown size={15} /></a>
          </div>
        </div>
      </section>
      <Story />
    </>
  );
}

const explorer = "https://onco.jlast.io";
const stages: { path: string; title: string; plain: string; numbers: string[][]; technical: string; data: string[][]; docs: ClaimsDocSlug[] }[] = [
  { path: "/claims/ingestion", title: "Ingestion", plain: "Read the papers",
    numbers: [[figure("full-text-papers"), "papers with full-text results"], [figure("results"), "results, each with its source sentence"]],
    technical: `Worker pools added ${number(counts["ledger-results-added"])} results from ${number(counts["ledger-pmids"])} papers in ${number(counts["ledger-runs"])} logged runs, ${day(counts["ledger-first-run"])} to ${day(counts["ledger-last-run"])}.`,
    data: [["Paper catalog", `${explorer}/catalog?kind=paper`], ["Ingest queue", `${explorer}/ingest`]], docs: ["ingestion"] },
  { path: "/claims/reasoning", title: "Reasoning", plain: "Turn results into claims",
    numbers: [[figure("claims"), "claims"], [figure("typed-assumptions"), "typed assumptions"]],
    technical: `Each claim cites results that support or dispute it. Typed assumptions on ${number(counts["claims-with-typed-assumptions"])} claims bridge gaps and lower the grade.`,
    data: [["Claims viewer", `${explorer}/claims`]], docs: ["argument-graph", "kernel"] },
  { path: "/claims/decisions", title: "Decisions", plain: "Weigh the options",
    numbers: [[figure("decision-models"), "decision models"], [number(counts["decision-options"]), "options"]],
    technical: "Each option lists the situations it applies to, the claims for and against it and the absence claims behind its open questions.",
    data: [["Reasoning slices", `${explorer}/slices`]], docs: ["compiler"] },
  { path: "/claims/explorer", title: "Evidence", plain: "Compile the evidence",
    numbers: [[number(counts["explorer-papers"]), "papers"], [number(counts["explorer-trials"]), "trials"]],
    technical: `Published trial papers and the trials, drugs, cancers and targets they name, compiled into one corpus. Every result keeps the sentence it came from. Explorer edition ${editionSeq} holds ${number(counts["explorer-evidence-rows"])} evidence rows.`,
    data: [["Catalog", `${explorer}/catalog`], ["Editions", `${explorer}/editions`]], docs: ["explorer"] },
  { path: "/claims/quality", title: "Evals", plain: "Test the answers",
    numbers: [[number(qualitySuites), "eval suites"], [figure("eval-commands"), "evaluation commands"]],
    technical: "A page that is confidently wrong is the worst thing OnCo can ship. Each eval is a fixed set of questions with hand-checked answers: are results extracted and quoted from the right place, do answers about trials, side effects and registries hold up, and do safety probes catch unsafe advice?",
    data: [["Evals", `${explorer}/evals`]], docs: ["evals"] },
];

/** What has been built: one row per part, with its counts and where its data lives in the OnCo Explorer. */
export function ClaimsBuilt() {
  return (
    <section className="lp-container ce-section ce-built" id="built" aria-labelledby="built-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">What’s been built</span>
        <h2 id="built-title">From papers <span>to decisions.</span></h2>
        <p>Every example on this page runs through the same parts. Each row links to its page here, to its data in the OnCo Explorer and to its technical doc.</p>
      </div>
      <div className="ce-built-wrap lp-browser">
        <table className="ce-built-table">
          <thead>
            <tr><th scope="col">Part</th><th scope="col">What it does</th><th scope="col">Counts</th><th scope="col">Data and docs</th></tr>
          </thead>
          <tbody>
            {stages.map(({ path, title, plain, numbers, technical, data, docs }) => (
              <tr key={path}>
                <th scope="row"><a href={path}>{title}</a><span>{plain}</span></th>
                <td>{technical}</td>
                <td><dl>{numbers.map(([value, unit]) => <div key={unit}><dd>{value}</dd><dt>{unit}</dt></div>)}</dl></td>
                <td><ul>{data.map(([label, href]) => (
                  <li key={href}><a href={href} target="_blank" rel="noopener noreferrer">{label} <ArrowUpRight size={14} /></a></li>
                ))}{docs.map(slug => (
                  <li key={slug}><a href={claimsDocPath(slug)}><FileText size={14} /> {claimsDocs.find(d => d.slug === slug)?.title}</a></li>
                ))}</ul></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ft-caption">
        Counted on {day(asOf + "T12:00:00Z", true)} from{" "}
        <a href={`https://github.com/jasonLaster/OnCo/tree/${sourceCommit}`} target="_blank" rel="noopener noreferrer">OnCo at {sourceCommit.slice(0, 9)}</a>{" "}
        and Explorer edition {editionSeq}. The <a href="/claims.md">text version</a> lists each count’s command.
      </p>
    </section>
  );
}
