import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
  ArrowDown, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen,
  Check, CircleAlert, CodeXml, Network, ScanSearch,
} from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsRouteMetadata } from "../marketing-route-metadata";
import { Certainty, ClaimExplorer, Estimates, ExamplePicker, Outcome, Scenario } from "./ClaimExplorer";
import { cases, examples, exampleQuery, onco, resolveTrace, schema, stepsQuery, type ExampleId, type TraceProps } from "./claims-example";
import { TrialInfo } from "./TrialInfo";
import { ClaimsGuide } from "./ClaimsGuide";
import { ClaimsBuilt, ClaimsHub } from "./ClaimsHub";
import { ClaimsSectionNav } from "./ClaimsSectionNav";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import "./marketing-styles";
import styles from "./claims.css?inline";
import hubStyles from "./claims-hub.css?inline";

adoptStyles("claims", styles + hubStyles);

function scopeFor(example: ExampleId) {
  const data = cases[examples[example].key];
  if (data.carbo) {
    return {
      title: "Which drug changed?",
      intro: "Both comparisons share a paclitaxel control group. Change what the trial added.",
      link: "Read the comparison in OnCo",
      legend: "Compared with paclitaxel",
      choices: [data.trials[1], data.trials[0]].map(({ binding }) => {
        const single = binding.intervention.length === 1;
        return {
          label: single ? "Add carboplatin" : "Add carboplatin and veliparib",
          matches: single,
          verdict: single ? "One drug changed" : "Two drugs changed",
          detail: single
            ? "This post-hoc comparison isolates carboplatin."
            : "Only the combined effect can be measured.",
        };
      }),
    };
  }
  const { population } = data.trials[0].binding;
  return {
    title: "Does the claim still apply?",
    intro: "What if the patient also had pembrolizumab before surgery? Try changing the prior treatment.",
    link: "Read the assumption in OnCo",
    legend: "Treatment before surgery",
    choices: ["not-given", "given"].map(value => {
      const matches = "neoadjuvantImmunotherapy" in population && population.neoadjuvantImmunotherapy.includes(value);
      return {
        label: value === "given" ? "Chemotherapy with pembrolizumab" : "Chemotherapy alone",
        matches,
        verdict: matches ? "Prior treatment matches" : "An assumption is required",
        detail: matches
          ? "Prior treatment matches, but subgroup and stage limitations remain."
          : "The trial didn’t test this sequence. Using its estimate assumes the relative effect stays the same.",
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

function ClaimSteps(props: TraceProps) {
  const { example, data } = props;
  const source = props.trial ?? data.firstResult;
  return (
    <ol className="lp-container ce-steps">
      <li id="question">
        <h2>Start with one patient’s question.</h2>
        <p>{examples[example].background}</p>
        <div className="ce-toolbar ft-block-shot">
          <strong aria-live="polite">{data.question}</strong>
          <Outcome {...props} />
        </div>
      </li>
      <li id="result">
        <h2>Connect a result to a claim.</h2>
        <p>A claim is a possible answer. Does the result support it?</p>
        <div className="ce-evidence ce-canvas ft-block-shot" data-tone={source.evidence.direction}>
          <div className="ce-node">
            <span className="ce-label">
              <a className="ce-hit" href={source.href} target="_blank" rel="noopener noreferrer">{source.label}</a>
              <TrialInfo name={source.label} /> · {source.title} <ArrowUpRight size={15} />
            </span>
            <strong>Hazard ratio {source.result.estimate}</strong>
            <span className="ce-subtitle">95% confidence interval {source.interval} · {data.endpoint}</span>
          </div>
          <b>{source.evidence.direction} <ArrowRight size={17} /></b>
          <a className="ce-node" data-node="claim" href={data.effect.href} target="_blank" rel="noopener noreferrer">
            <span className="ce-label">Effect claim <ArrowUpRight size={15} /></span>
            <strong>{data.effect.title}</strong>
          </a>
        </div>
        <p>{source.detail}</p>
      </li>
      <li id="compare">
        <h2>Compare the estimates.</h2>
        <p>{data.effect.detail}</p>
        <Estimates {...props} />
      </li>
      <li id="grade">
        <h2>How certain is the claim?</h2>
        <p>Follow each change in OnCo’s grade back to the evidence.</p>
        <Certainty data={data} />
      </li>
      <li><ScopeExample key={example} example={example} /></li>
      <li id="argument">
        <h2>Bring it back to the decision.</h2>
        <p>Select the decision option to see how this claim fits alongside possible harms and open questions.</p>
        <ClaimExplorer key={example} {...props} />
        <p><strong>Ask your care team</strong> “How much might each option help me? What are the downsides, and which assumptions could change our choice?”</p>
      </li>
    </ol>
  );
}

const engineTabs = [["graph", "Graph"], ["estimates", "Estimates"], ["certainty", "Certainty"]] as const;
type EngineTab = (typeof engineTabs)[number][0];
const isEngineTab = (id: string): id is EngineTab => engineTabs.some(([tab]) => tab === id);

/** The worked examples in one panel: pick a question, then switch between its graph, estimates and certainty. */
function Engine(props: TraceProps) {
  const [tab, setTab] = useState<EngineTab>("graph");
  // #graph, #estimates and #certainty still link here: they open their tab.
  useEffect(() => {
    const open = () => {
      const id = location.hash.slice(1);
      if (!isEngineTab(id)) return;
      setTab(id);
      requestAnimationFrame(() => document.getElementById("engine")?.scrollIntoView());
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  function onKeyDown(event: React.KeyboardEvent) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = (engineTabs.findIndex(([id]) => id === tab) + step + engineTabs.length) % engineTabs.length;
    setTab(engineTabs[index][0]);
    document.getElementById(`engine-tab-${engineTabs[index][0]}`)?.focus();
  }
  return (
    <div id="engine" className="ce-engine lp-browser">
      <div className="ce-engine-head">
        <span className="ft-kicker ce-kicker"><Network size={16} /> Example <span aria-hidden="true">·</span> <ExamplePicker example={props.example} onChange={props.onChange} /></span>
        <Scenario example={props.example} data={props.data} />
      </div>
      <div className="ce-tabs" role="tablist" aria-label="Engine views">
        {engineTabs.map(([id, label]) => (
          <button type="button" role="tab" key={id} id={`engine-tab-${id}`} aria-selected={tab === id}
            aria-controls={`engine-panel-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)} onKeyDown={onKeyDown}>{label}</button>
        ))}
      </div>
      <div role="tabpanel" id="engine-panel-graph" aria-labelledby="engine-tab-graph" hidden={tab !== "graph"}>
        <ClaimExplorer key={props.example} {...props} />
        <p className="ft-caption">OnCo’s authors interpret each result. Select one to read the paper.</p>
      </div>
      <div role="tabpanel" id="engine-panel-estimates" aria-labelledby="engine-tab-estimates" hidden={tab !== "estimates"}>
        <Estimates {...props} />
      </div>
      <div role="tabpanel" id="engine-panel-certainty" aria-labelledby="engine-tab-certainty" hidden={tab !== "certainty"}>
        <Certainty data={props.data} />
      </div>
    </div>
  );
}

function Landing(props: TraceProps) {
  const { example, onChange, query, steps } = props;
  const guidePath = "/claims/how-it-works" + query;
  // The overview tells one real question first; the worked examples continue that story with the same parts.
  const Title = steps ? "h1" : "h2";
  return (
    <>
      {!steps && <ClaimsHub />}
      <section className={steps ? "ft-hero-band" : "ce-examples"} aria-labelledby="claims-title">
        {steps && <VillageTexture />}
        <div className="ft-hero lp-container">
          <div className="ft-kicker ce-kicker"><Network size={17} /> {steps ? <>Claims engine <span aria-hidden="true">·</span> <ExamplePicker example={example} onChange={onChange} /></> : "Three more questions"}</div>
          <Title id="claims-title">{steps ? <>Which treatment <span>fits you?</span></> : <>Same engine, <span>three more questions.</span></>}</Title>
          {steps ? <>
            <p className="ft-hero-lede">You need to decide what to do next. A large randomized controlled trial may tell you how one treatment worked for people like you. What if the other option was only studied in a different group?</p>
            <p className="ft-hero-lede">To compare possible benefits and harms, you have to draw on several studies. OnCo helps you build a model that separates what researchers measured from what you need to assume.</p>
          </> : <p className="ft-hero-lede" aria-live="polite">{examples[example].intro}</p>}
          {!steps && <>
            <div className="ft-hero-actions">
              <a className="lp-button" href="#graph">Explore the graph <ArrowDown size={16} /></a>
              <a className="lp-text-link" href={guidePath}>
                <CodeXml size={18} /> Technical walkthrough <ArrowRight size={16} />
              </a>
            </div>
            <Engine {...props} />
          </>}
        </div>
      </section>
      {steps && <ClaimSteps {...props} />}
      {!steps && <ClaimsBuilt />}
      <section className="ft-cta" aria-labelledby="guide-title">
        <div className="lp-container">
          <h2 id="guide-title">Inside the Claims engine.</h2>
          <p>See the data model, try the checks and trace the impact of a changed result.</p>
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
  const steps = params.get("view") === "steps";
  const version = (query: string) => steps ? stepsQuery(query) : query;
  const onChange = (id: ExampleId) => setParams(version(exampleQuery(id)));
  const trace = resolveTrace(example, params.get("result"), params.get("outcome"));
  const chooseResult = (id?: string, data = trace.data) => setParams(version(exampleQuery(example, id, data)), { replace: true });
  const props: TraceProps = { example, onChange, ...trace, steps, query: version(trace.query), chooseResult };
  useEffect(() => {
    updateClientRouteMetadata(claimsRouteMetadata(guide));
    if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [guide]);

  return (
    <div className="landing-page ft-page ce-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#claims-main">Skip to content</a>
        <PublicHeader current="claims" />
        <ClaimsSectionNav current={guide ? "/claims/how-it-works" : "/claims"} />
        <main id="claims-main">
          {guide ? <ClaimsGuide {...props} /> : <Landing {...props} />}
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href="/features">Features</a>
                {!guide && <a href={"/claims" + (steps ? trace.query : stepsQuery(trace.query))}>{steps ? "Graph first" : "Step by step"}</a>}
                {guide
                  ? <a href={"/claims" + props.query}><ArrowLeft size={15} /> Claims engine</a>
                  : <a href={"/claims/how-it-works" + props.query}>Technical walkthrough</a>}
                <a href="/claims.md">For agents</a>
                <a href={`${onco}/docs/REASONING.md`} target="_blank" rel="noopener noreferrer"><BookOpen size={15} /> OnCo documentation</a>
              </nav>
            </div>
            <p className="ft-footer-credit">
              These examples use selected public OnCo records. Discuss treatment decisions with your care team.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
