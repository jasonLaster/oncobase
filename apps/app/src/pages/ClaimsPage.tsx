import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Braces,
  Check, CircleAlert, CodeXml, GitBranch, GitFork, Network, ScanSearch, ShieldCheck,
} from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsRouteMetadata } from "../special-route-metadata";
import { ClaimExplorer, ExamplePicker } from "./ClaimExplorer";
import { cases, examples, exampleQuery, onco, schema, type ExampleId, type ExampleProps } from "./claims-example";
import { ClaimsGuide } from "./ClaimsGuide";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import "./marketing-styles";
import styles from "./claims.css?inline";

adoptStyles("claims", styles);

const landingNav = [["graph", "Evidence graph"], ["scope", "Applicability"], ["checks", "Checks"]] as const;
const guideNav = [["model", "Data model"], ["validate", "Validation"], ["impact", "Impact"]] as const;

function scopeFor(example: ExampleId) {
  const data = cases[examples[example].key];
  if (data.carbo) {
    return {
      title: "Which drug changed?",
      intro: "Two comparisons in BrighTNess used the same paclitaxel control arm. Choose what the researchers added to see which question each comparison answers.",
      link: "Read the comparison in OnCo",
      legend: "Compared with paclitaxel",
      choices: [data.trials[1], data.trials[0]].map(({ fields }) => {
        const single = fields.binding.intervention.length === 1;
        return {
          label: single ? "Add carboplatin" : "Add carboplatin and veliparib",
          matches: single,
          verdict: single ? "One drug changed" : "Two drugs changed",
          detail: single
            ? "This isolates the addition of carboplatin. The comparison was post hoc."
            : "This comparison measures the combination. It cannot tell us how much each drug contributed.",
        };
      }),
    };
  }
  const { population } = data.trials[0].fields.binding;
  return {
    title: "Does the claim still apply?",
    intro: `${data.brca ? "OlympiA studied olaparib" : "CREATE-X studied capecitabine"} after surgery. What if the patient also had pembrolizumab before surgery? Compare the trial population with the question you’re asking.`,
    link: "Read the assumption in OnCo",
    legend: "Treatment before surgery",
    choices: ["not-given", "given"].map(value => {
      const matches = "neoadjuvantImmunotherapy" in population && population.neoadjuvantImmunotherapy.includes(value);
      return {
        label: value === "given" ? "Chemotherapy with pembrolizumab" : "Chemotherapy alone",
        matches,
        verdict: matches ? "Prior treatment matches" : "An assumption is required",
        detail: matches
          ? "The trial and the question agree on prior immunotherapy. The subgroup and stage limitations still apply."
          : "The trial didn’t measure the effect after pembrolizumab. Carrying the estimate over assumes the relative effect stays the same.",
      };
    }),
  };
}

function ScopeExample({ example }: { example: ExampleId }) {
  const { title, intro, link, legend, choices } = scopeFor(example);
  const [index, choose] = useState(0);
  const { matches, verdict, detail } = choices[index];
  return (
    <section className="lp-container ft-block ce-section" id="scope" aria-labelledby="scope-title">
      <div>
        <span className="ft-kicker"><ScanSearch size={16} /> Applicability</span>
        <h2 id="scope-title">{title}</h2>
        <p>{intro}</p>
        <a className="lp-text-link" href={cases[examples[example].key].outputs[0].href} target="_blank" rel="noopener noreferrer">
          {link} <ArrowUpRight size={16} />
        </a>
      </div>
      <div className="ce-scope ft-block-shot">
        <fieldset>
          <legend>{legend}</legend>
          {choices.map(({ label }, i) => (
            <label key={label}>
              <input type="radio" name="prior" checked={index === i} onChange={() => choose(i)} />
              {label}
            </label>
          ))}
        </fieldset>
        <div className="ce-verdict" data-gap={!matches} aria-live="polite">
          <strong>{matches ? <Check size={19} /> : <CircleAlert size={18} />} {verdict}</strong>
          <p>{detail}</p>
        </div>
      </div>
    </section>
  );
}

function Landing({ example, onChange }: ExampleProps) {
  const guidePath = "/claims/how-it-works" + exampleQuery(example);
  return (
    <>
      <section className="ft-hero-band" aria-labelledby="claims-title">
        <VillageTexture />
        <div className="ft-hero lp-container">
          <div className="ft-kicker ce-kicker"><Network size={17} /> Claims engine <span aria-hidden="true">·</span> <ExamplePicker example={example} onChange={onChange} /></div>
          <h1 id="claims-title">Trace a claim <span>to its source.</span></h1>
          <p className="ft-hero-lede" aria-live="polite">{examples[example].intro}</p>
          <div className="ft-hero-actions">
            <a className="lp-button" href="#graph">Explore the graph <ArrowDown size={16} /></a>
            <a className="lp-text-link" href={guidePath}>
              <CodeXml size={18} /> Technical walkthrough <ArrowRight size={16} />
            </a>
          </div>
          <ClaimExplorer key={example} example={example} />
          <p className="ft-caption">
            “Supports” and “disputes” show OnCo’s interpretation. Select a study for its source or open Certainty to see how the claim was graded.
          </p>
        </div>
      </section>
      <ScopeExample key={example} example={example} />
      <section className="lp-container ce-section" id="checks" aria-labelledby="checks-title">
        <div className="lp-section-heading">
          <span className="ft-kicker"><ShieldCheck size={16} /> Graph checks</span>
          <h2 id="checks-title">What can the engine check?</h2>
          <p>
            People interpret the research. OnCo checks the links they write down,
            so a reviewer can find a missing source or an unsupported leap.
          </p>
        </div>
        <div className="ft-grid">
          <article className="ft-card">
            <Braces size={22} />
            <h3>Where did the number come from?</h3>
            <p>Trace a figure to a cited result, quotation, search or premise. A matching number still needs the right context.</p>
          </article>
          <article className="ft-card">
            <GitFork size={22} />
            <h3>Is the reasoning circular?</h3>
            <p>Claims can depend on other claims. The engine follows those dependencies and flags any path back to the original claim.</p>
          </article>
          <article className="ft-card">
            <GitBranch size={22} />
            <h3>Did a newer result replace this one?</h3>
            <p>Link a new estimate to the one it replaces. Find claims that still rely entirely on older results and the decision cards that cite them.</p>
          </article>
        </div>
      </section>
      <section className="ft-cta" aria-labelledby="guide-title">
        <div className="lp-container">
          <h2 id="guide-title">Inside the Claims engine.</h2>
          <p>See the types behind the graph, try the checks, and trace a changed result through the model.</p>
          <div className="ft-hero-actions">
            <a className="lp-button" href={guidePath}>Technical walkthrough <ArrowRight size={16} /></a>
            <a className="lp-text-link" href={schema} target="_blank" rel="noopener noreferrer">
              <CodeXml size={17} /> View the engine <ArrowUpRight size={15} />
            </a>
          </div>
        </div>
      </section>
    </>
  );
}

export default function ClaimsPage({ guide }: { guide: boolean }) {
  const [params, setParams] = useSearchParams();
  const requested = params.get("example");
  const example = requested === "olaparib" || requested === "carboplatin" ? requested : "capecitabine";
  const onChange = (id: ExampleId) => setParams(exampleQuery(id));
  useEffect(() => {
    updateClientRouteMetadata(claimsRouteMetadata(guide));
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [guide]);

  return (
    <div className="landing-page ft-page ce-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#claims-main">Skip to content</a>
        <PublicHeader items={guide ? guideNav : landingNav} navLabel="Claims engine sections" />
        <main id="claims-main">
          {guide ? <ClaimsGuide example={example} onChange={onChange} /> : <Landing example={example} onChange={onChange} />}
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/features">Features</a>
                {guide
                  ? <a href={"/claims" + exampleQuery(example)}><ArrowLeft size={15} /> Claims engine</a>
                  : <a href={"/claims/how-it-works" + exampleQuery(example)}>Technical walkthrough</a>}
                <a href="/claims.md">For agents</a>
                <a href={`${onco}/docs/REASONING.md`} target="_blank" rel="noopener noreferrer"><BookOpen size={15} /> OnCo documentation</a>
              </nav>
            </div>
            <p className="ft-footer-credit">
              This interactive example uses selected public records from OnCo. It illustrates the reasoning model. For treatment decisions, talk with your care team.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
