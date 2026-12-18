import { useEffect, useId, useRef, type ReactNode } from "react";
// Only icons the app already ships: vendor-icons is paint-critical, so a new icon grows every first paint.
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Info } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsExplorerRouteMetadata } from "../marketing-route-metadata";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { ThemedImage } from "./LandingShowcase";
import { PublicHeader } from "./PublicChrome";
import { ClaimsSectionNav } from "./ClaimsSectionNav";
// Only these keys are bundled; `provenance` (the command behind each figure) stays in the JSON file.
import { corpus, edition, sourceCommit } from "./claims-explorer-snapshot.json";
import "./marketing-styles";
import claimsStyles from "./claims.css?inline";
import styles from "./claims-explorer.css?inline";

adoptStyles("claims", claimsStyles);
adoptStyles("claims-explorer", styles);

const onco = `https://github.com/jasonLaster/OnCo/blob/${sourceCommit}`;
const live = "https://onco.jlast.io";
const n = (value: number) => value.toLocaleString("en-US");

function Out({ href, children, className = "lp-text-link" }: { href: string; children: ReactNode; className?: string }) {
  return <a className={className} href={href} target="_blank" rel="noopener noreferrer">{children} <ArrowUpRight size={15} /></a>;
}

/** The ⓘ pattern from the Claims pages: the plain idea stays in the text, the technical detail opens on demand. */
function More({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  return (
    <span className="ce-info">
      <button type="button" aria-label={label} aria-describedby={id} popoverTarget={id}
        onFocus={e => { if (e.target.matches(":focus-visible")) tip.current?.showPopover(); }}
        onBlur={() => tip.current?.hidePopover()}>
        <Info size={15} />
      </button>
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser"><b>{label}</b>{children}</span>
    </span>
  );
}

const rows = [
  { kind: "Papers", count: corpus.papers, href: `${live}/catalog?kind=paper`,
    text: `Published papers. ${n(corpus.fullTextPapers)} have results read from the full text; the rest have results from the abstract, or none yet.` },
  { kind: "Results", count: corpus.results, href: `${live}/catalog?kind=paper&sort=results`,
    text: "Numbers the papers report, such as a survival rate, a hazard ratio or a response rate. Each is stored with the sentence it came from." },
  { kind: "Trials", count: corpus.trials, href: `${live}/catalog?kind=trial`,
    text: "The studies behind the papers, with registry id, phase and status where known." },
  { kind: "Drugs", count: corpus.drugs, href: `${live}/catalog?kind=drug`,
    text: "Approved and experimental treatments the trials test." },
  { kind: "Cancers", count: corpus.cancers, href: `${live}/catalog?kind=cancer`,
    text: "Cancer types and subtypes, from breast cancer down to triple-negative breast cancer." },
  { kind: "Targets", count: corpus.targets, href: `${live}/catalog?kind=target`,
    text: "The genes and proteins the drugs act on, such as PD-1." },
];

function CorpusSection() {
  return (
    <section className="lp-container ce-section" id="corpus" aria-labelledby="corpus-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">What has been read</span>
        <h2 id="corpus-title">One corpus, <span>linked together.</span></h2>
        <p>
          A paper reports a trial, the trial tests a drug in a cancer, and the drug acts on a target. OnCo keeps each as its
          own record and links them, so you can start anywhere and follow the evidence.
        </p>
      </div>
      <div className="ex-table lp-browser">
        <table>
          <thead><tr><th scope="col">Record</th><th scope="col">Count</th><th scope="col">What it is</th><th scope="col">Explorer</th></tr></thead>
          <tbody>
            {rows.map(({ kind, count, href, text }) => (
              <tr key={kind}>
                <th scope="row">{kind}</th>
                <td className="ex-count">{n(count)}</td>
                <td>{text}</td>
                <td><a href={href} target="_blank" rel="noopener noreferrer" aria-label={`Browse ${kind.toLowerCase()} in the Explorer`}>Browse <ArrowUpRight size={14} /></a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ft-caption">
        Counted in the live Explorer, edition {edition.seq}, synced {new Date(edition.syncedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })} from{" "}
        <a href={`https://github.com/jasonLaster/OnCo/tree/${edition.syncCommit}`} target="_blank" rel="noopener noreferrer">OnCo {edition.syncCommit.slice(0, 9)}</a>:{" "}
        {n(corpus.entities)} records of {corpus.kinds} kinds in all, with {n(corpus.connections)} links between them.
      </p>
    </section>
  );
}

const quote = "The estimated overall survival at 60 months was 86.6% (95% confidence interval [CI], 84.0 to 88.8) in the pembrolizumab-chemotherapy group, as compared with 81.7% (95% CI, 77.5 to 85.2) in the placebo-chemotherapy group (P = 0.002)";

function TraceSection() {
  return (
    <section className="lp-container ce-section" id="trace" aria-labelledby="trace-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">One number, traced</span>
        <h2 id="trace-title">Every number keeps <span>its sentence.</span></h2>
        <p>
          A number is only useful if you can check it. OnCo stores each result next to the exact words the paper used, and
          claims cite those results.{" "}
          <More label="How the sentence is checked">
            Before a result is accepted, a separate checker fetches the paper again from the same source and requires the
            quoted sentence to appear in it exactly. A changed source goes back for review.
          </More>
        </p>
      </div>
      <div className="ex-trace">
        <ol className="ex-steps">
          <li>
            <span className="ce-label">1 · The paper says</span>
            <blockquote>“{quote}”</blockquote>
            <Out href="https://pubmed.ncbi.nlm.nih.gov/39282906/">KEYNOTE-522, NEJM 2024 · PMID 39282906</Out>
          </li>
          <li>
            <span className="ce-label">2 · OnCo stores the result</span>
            <dl className="ex-result">
              <div><dt>Outcome</dt><dd>Overall survival at 60 months</dd></div>
              <div><dt>Pembrolizumab + chemotherapy</dt><dd>86.6%</dd></div>
              <div><dt>Placebo + chemotherapy</dt><dd>81.7%</dd></div>
            </dl>
            <Out href={`${onco}/src/data/paper-results.json#L41463-L41504`}><code>keynote-522-os-60m-itt</code></Out>
          </li>
          <li>
            <span className="ce-label">3 · A claim cites it</span>
            <p>
              The claim adds what the number does not show: it counts everyone randomized, so on its own it does not say what
              pembrolizumab adds for people with cancer left at surgery. Carrying a result to a group the trial didn’t single
              out takes a <a href="/claims/reasoning">translation claim</a>, with its assumptions written down.
            </p>
            <Out href={`${onco}/src/data/reasoning/tnbc-residual/claims-pembrolizumab.ts#L23-L40`}><code>pembrolizumab-os-5y-whole-trial</code></Out>
          </li>
        </ol>
        <figure className="ex-shot">
          <div className="ft-block-shot">
            <ThemedImage base="/feature-shots/explorer-article" extension="jpg" width={720} height={834} loading="lazy" decoding="async"
              alt="The Explorer’s article reader with the KEYNOTE-522 abstract open and the overall survival sentence highlighted" />
          </div>
          <figcaption className="ft-caption">In the Explorer, “Read in article” opens the paper at that sentence.</figcaption>
        </figure>
      </div>
    </section>
  );
}

const starts = [
  { href: `${live}/catalog`, title: "Search the catalog", text: "By name, PubMed id or trial id (NCT…)." },
  { href: `${live}/entity/keynote-522`, title: "KEYNOTE-522", text: "A trial page: its papers, and their results with the sentence each came from." },
  { href: `${live}/entity/pembrolizumab`, title: "Pembrolizumab", text: "A drug page: the trials, cancers and target it connects to." },
  { href: `${live}/entity/tnbc`, title: "Triple-negative breast cancer", text: "A cancer page: the drugs and trials recorded for it." },
  { href: `${live}/entity/pd1`, title: "PD-1", text: "A target page: the drugs that act on it." },
  { href: `${live}/claims`, title: "Claims", text: "Ask in plain words and see the claims built from these results." },
];

function StartSection() {
  return (
    <section className="lp-container ce-section" id="start" aria-labelledby="start-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">Open it yourself</span>
        <h2 id="start-title">Start from <span>a record.</span></h2>
        <p>The OnCo Explorer is public and read-only. Each link opens a live page.</p>
      </div>
      <ul className="ex-starts lp-browser">
        {starts.map(({ href, title, text }) => (
          <li key={href}>
            <a href={href} target="_blank" rel="noopener noreferrer"><strong>{title}</strong><span>{text}</span><ArrowUpRight size={16} /></a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function ClaimsExplorerPage() {
  useEffect(() => {
    updateClientRouteMetadata(claimsExplorerRouteMetadata());
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="landing-page ft-page ce-page ex-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#evidence-main">Skip to content</a>
        <PublicHeader current="claims" />
        <ClaimsSectionNav current="/claims/explorer" />
        <main id="evidence-main">
          <section className="ft-hero-band" aria-labelledby="evidence-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Evidence</div>
              <h1 id="evidence-title">The evidence <span>under every claim.</span></h1>
              <p className="ft-hero-lede">
                There is rarely a trial for exactly your situation, so OnCo translates the closest published ones, and that
                starts with reading them: {n(corpus.papers)} papers so far, the {n(corpus.trials)} trials they report, and the
                drugs, cancers and targets they name. Each of their {n(corpus.results)} results keeps the sentence it came from.
              </p>
              <div className="ft-hero-actions">
                <Out href={`${live}/catalog`} className="lp-button">Browse the evidence</Out>
                <a className="lp-text-link" href="/claims/reasoning">How claims are built <ArrowRight size={16} /></a>
              </div>
              <figure className="ex-hero-shot">
                <div className="ft-block-shot">
                  <ThemedImage base="/feature-shots/explorer-search" extension="jpg" width={1200} height={750} decoding="async"
                    alt="The OnCo Explorer’s claims viewer: a plain-words question about pembrolizumab in triple-negative breast cancer, its filters, and the KEYNOTE-522 claim with its source" />
                </div>
                <figcaption className="ft-caption">The live OnCo Explorer at onco.jlast.io, 18 December 2026.</figcaption>
              </figure>
            </div>
          </section>
          <CorpusSection />
          <TraceSection />
          <StartSection />
          <section className="ft-cta" aria-labelledby="evidence-cta">
            <div className="lp-container">
              <h2 id="evidence-cta">Look something up.</h2>
              <p>Find a trial your doctor mentioned and read what it reported, in its own words.</p>
              <div className="ft-hero-actions">
                <Out href={`${live}/catalog`} className="lp-button">Open the catalog</Out>
                <a className="lp-text-link" href="/claims/quality">Next: how the answers are tested <ArrowRight size={16} /></a>
              </div>
            </div>
          </section>
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/claims">Claims engine</a>
                <a href="/claims/how-it-works">Technical walkthrough</a>
                <a href="/claims-explorer.md">For agents</a>
                <a href={`${onco}/docs/EXPLORER-GUIDE.md`} target="_blank" rel="noopener noreferrer"><BookOpen size={15} /> Explorer guide</a>
              </nav>
            </div>
            <p className="ft-footer-credit">
              Counts from Explorer edition {edition.seq}; examples from OnCo {sourceCommit.slice(0, 9)}. Not medical advice: discuss treatment decisions with your care team.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
