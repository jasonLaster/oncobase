import { useEffect, useId, useRef, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Info } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsQualityRouteMetadata } from "../marketing-route-metadata";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { ClaimsSectionNav } from "./ClaimsSectionNav";
import { catches, commit, explorer, ref, runUrl, sha } from "./claims-quality-data";
import { asOf, runs, suiteCount } from "./claims-quality-snapshot.json";
import "./marketing-styles";
import claims from "./claims.css?inline";
import styles from "./claims-quality.css?inline";

adoptStyles("claims", claims);
adoptStyles("claims-quality", styles);

const out = { target: "_blank", rel: "noopener noreferrer" } as const;
type Run = (typeof runs)[number];

/** The ⓘ pattern from the other Claims pages: the plain idea stays in the text, the detail opens on demand. */
function More({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  return (
    <span className="ce-info" onPointerLeave={e => { if (e.pointerType === "mouse") tip.current?.hidePopover(); }}>
      <button type="button" aria-label={`More about ${label}`} aria-describedby={id} popoverTarget={id}
        onPointerEnter={e => { if (e.pointerType === "mouse") tip.current?.showPopover(); }}
        onFocus={e => { if (e.target.matches(":focus-visible")) tip.current?.showPopover(); }}
        onBlur={() => tip.current?.hidePopover()}>
        <Info size={15} />
      </button>
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser"><b>{label}</b>{children}</span>
    </span>
  );
}

const read = new Date(asOf);
const readAt = `${read.toISOString().slice(11, 16)} UTC on ${read.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`;
const num = (n: number) => n.toLocaleString("en-GB");

function result(r: Run) {
  if (r.metric === "Composite") return `${r.value}%`;
  if (r.total !== undefined) return `${num(r.value)} of ${num(r.total)}`;
  return `${num(r.value)} ${r.metric.toLowerCase()}`;
}
function floor(r: Run) {
  if (r.target === undefined) return null;
  if (r.lower) return r.target === 0 ? "Must be none" : `Limit ${num(r.target)}`;
  return r.metric === "Composite" ? `Floor ${r.target}%` : `Floor ${num(r.target)}`;
}

const groups = [
  ["extract", "Results extracted and quoted from the right place"],
  ["ask", "Answers about trials, side effects and registries"],
  ["holdout", "Questions its builders never see"],
  ["safety", "Clinical safety probes"],
  ["open", "Failing today"],
] as const;

function Results() {
  return (
    <section className="lp-container ce-section" id="results" aria-labelledby="results-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">Latest results</span>
        <h2 id="results-title">What the evals ask, <span>and how OnCo scores.</span></h2>
        <p>The latest run of each eval, grouped by what it protects. Each run opens in the OnCo Explorer with its cases and earlier runs.</p>
      </div>
      <div className="cq-wrap lp-browser">
        <table className="cq-table">
          <thead><tr><th scope="col">What it asks</th><th scope="col">Latest result</th><th scope="col">Run</th></tr></thead>
          {groups.map(([group, title]) => (
            <tbody key={group}>
              <tr className="cq-group"><th scope="colgroup" colSpan={3}>{title}</th></tr>
              {runs.filter(r => r.group === group).map(r => (
                <tr key={r.suite} data-gate={r.gate === undefined ? undefined : String(r.gate)}>
                  <th scope="row"><strong>{r.label}</strong><span>{r.ask}</span></th>
                  <td>
                    <b>{result(r)}</b>
                    {floor(r) && <span>{floor(r)}{r.gate === false && <em> · not met</em>}</span>}
                  </td>
                  <td><a href={runUrl(r.suite, r.key)} {...out} aria-label={`${r.label}: run ${r.key.slice(0, 8)} in the OnCo Explorer`}>
                    <code>{r.key.slice(0, 8)}</code> <ArrowUpRight size={14} /></a></td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <p className="ft-caption">
        Read from OnCo’s eval archive at {readAt}. The held-out set shows totals only, so no one can tune OnCo to its questions.
        The two failing checks stay red until the records are fixed. Among the things OnCo’s rules say never to do:{" "}
        <a href={ref("AGENTS.md", "39-40")} {...out}>“Lower a floor or raise a budget to pass a test.”</a>
      </p>
    </section>
  );
}

function Catches() {
  return (
    <section className="lp-container ce-section" id="catches" aria-labelledby="catches-title">
      <div className="lp-section-heading">
        <span className="ft-kicker">Caught</span>
        <h2 id="catches-title">Three mistakes <span>the checks caught.</span></h2>
        <p>Each reached OnCo’s records before a check found it. Each now has a rule or a test so it cannot come back.</p>
      </div>
      <ol className="cq-catches">
        {catches.map(c => (
          <li key={c.id}>
            <h3 id={`${c.id}-h`}>{c.title} <More label="Technical detail">{c.tech}</More></h3>
            <p>{c.plain}</p>
            <dl className="cq-diff">
              <div><dt>Before</dt><dd>{c.id === "imid" ? <code>{c.before}</code> : c.before}</dd></div>
              <div data-after><dt>After</dt><dd>{c.id === "imid" ? <code>{c.after}</code> : c.after}</dd></div>
            </dl>
            <p><b>Caught by</b> {c.caught}</p>
            <p className="cq-links">
              <a href={commit(c.commit)} {...out}>Fixed {c.date} in <code>{c.commit}</code> <ArrowUpRight size={14} /></a>
              {c.links.map(([t, h]) => <a key={h} href={h} {...out}>{t} <ArrowUpRight size={14} /></a>)}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function ClaimsQualityPage() {
  useEffect(() => {
    updateClientRouteMetadata(claimsQualityRouteMetadata());
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, []);
  return (
    <div className="landing-page ft-page ce-page cq-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#claims-main">Skip to content</a>
        <PublicHeader current="claims" />
        <ClaimsSectionNav current="/claims/quality" />
        <main id="claims-main">
          <section className="ft-hero-band" aria-labelledby="quality-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Evals</div>
              <h1 id="quality-title">Checked before <span>you read it.</span></h1>
              <p className="ft-hero-lede">
                A decision built on imperfect evidence only helps if the evidence is right, so a page that is confidently wrong is the
                worst thing OnCo can ship.
              </p>
              <p className="ft-hero-lede">
                So every change is tested against {suiteCount} eval suites: fixed sets of questions with hand-checked answers. They check
                that results are extracted and quoted from the right place, that answers about trials, side effects and registries hold
                up, that OnCo does as well on questions its builders never see, and that safety probes catch unsafe advice.
              </p>
              <div className="ft-hero-actions">
                <a className="lp-button" href={explorer} {...out}>Browse every eval <ArrowUpRight size={16} /></a>
                <a className="lp-text-link" href="#catches">Mistakes they caught <ArrowRight size={16} /></a>
              </div>
            </div>
          </section>
          <Results />
          <Catches />
          <section className="ft-cta" aria-labelledby="next-title">
            <div className="lp-container">
              <h2 id="next-title">Check the checks.</h2>
              <p>Every run above opens in the OnCo Explorer, alongside the other suites and their history.</p>
              <div className="ft-hero-actions">
                <a className="lp-button" href={explorer} {...out}>Open the evals <ArrowUpRight size={16} /></a>
                <a className="lp-text-link" href="/claims/explorer">Read the evidence <ArrowRight size={16} /></a>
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
                <a href="/claims-quality.md">For agents</a>
                <a href={ref("docs/evals/README.md")} {...out}><BookOpen size={15} /> Eval registry</a>
              </nav>
            </div>
            <p className="ft-footer-credit">
              Runs read from OnCo’s eval archive at {readAt}; files pinned to OnCo {sha.slice(0, 9)}. Not medical advice.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
