import { useEffect, useId, useRef, useState, type ReactNode } from "react";
// Only icons the app already ships: vendor-icons is paint-critical, so a new icon grows every first paint.
import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Check, FileText, GitBranch, Info, Network, Scale,
  ScanSearch, Sparkles,
} from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsExplorerRouteMetadata } from "../special-route-metadata";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { ThemedImage } from "./LandingShowcase";
import { PublicHeader } from "./PublicChrome";
// Only these keys are bundled; `provenance` (the command behind each figure) stays in the JSON file.
import { asOf, edition, evals, pinnedEdition, research, search } from "./claims-explorer-snapshot.json";
import "./marketing-styles";
import claimsStyles from "./claims.css?inline";
import styles from "./claims-explorer.css?inline";

adoptStyles("claims", claimsStyles);
adoptStyles("claims-explorer", styles);

const sha = "33085788ae81cb294c227434490a7b5d82313398";
const onco = `https://github.com/jasonLaster/OnCo/blob/${sha}`;
const live = "https://onco.jlast.io";
const nav = [["search", "Search"], ["sources", "Sources"], ["editions", "Editions"], ["research", "Research"], ["evals", "Evals"], ["platform", "Platform"]] as const;
const n = (value: number) => value.toLocaleString("en-US");
const day = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function Out({ href, children, className = "lp-text-link" }: { href: string; children: ReactNode; className?: string }) {
  return <a className={className} href={href} target="_blank" rel="noopener noreferrer">{children} <ArrowUpRight size={15} /></a>;
}

/** The ⓘ pattern from the Claims pages: the plain idea stays in the text, the technical detail opens on demand. */
function More({ label, children }: { label: string; children: ReactNode }) {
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
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser"><b>{label}</b>{children}</span>
    </span>
  );
}

function Heading({ id, icon, kicker, title, children }: { id: string; icon: ReactNode; kicker: string; title: string; children: ReactNode }) {
  return (
    <div className="lp-section-heading">
      <span className="ft-kicker">{icon} {kicker}</span>
      <h2 id={id + "-title"}>{title}</h2>
      {children}
    </div>
  );
}

function SearchSection() {
  return (
    <section className="lp-container ce-section" id="search" aria-labelledby="search-title">
      <Heading id="search" icon={<ScanSearch size={16} />} kicker="Search" title="Ask in plain words.">
        <p>
          Type a question the way you would say it. A language model suggests filters, and OnCo keeps only the ones
          that match its own vocabulary.{" "}
          <More label="How the question becomes filters">
            The Explorer sends the question and the live list of facets to {search.model} through the AI Gateway, with a
            12-second limit. Every value it returns is checked against that list, and anything that is not a real
            facet is dropped. Without the model, a rule-based parser that knows shorthand such as “pembro”, “TNBC”
            and “OS” fills in the same fields.
          </More>
        </p>
      </Heading>
      <div className="ex-parse ft-block-shot">
        <div className="ex-query"><Sparkles size={17} aria-hidden="true" /> <q>{search.query}</q></div>
        <ul aria-label="Filters the question became">
          {search.filters.map(([name, value]) => <li key={name}><span>{name}</span> {value}</li>)}
        </ul>
        <p>
          <strong>{search.claims} claims</strong> from {search.groups} study groups. {search.inDecisionModels} are cited by
          decision models and {search.withOpenDefeaters} have an open objection.
        </p>
      </div>
      <p className="ft-caption">
        One real search in the live Explorer on {day(asOf)}. The filters narrow a list of sourced statements. They do not rank treatments.
      </p>
      <Out href={search.url}>Run this search in the Explorer</Out>
    </section>
  );
}

const claim = {
  id: "pembrolizumab-os-5y-whole-trial",
  statement: "In KEYNOTE-522, estimated overall survival at 60 months was 86.6% (95% CI 84.0 to 88.8) with pembrolizumab plus chemotherapy and 81.7% (95% CI 77.5 to 85.2) with placebo plus chemotherapy (P = 0.002), counted across everyone randomized, complete response and residual disease together, so it does not show what pembrolizumab adds in residual disease alone.",
  quote: "The estimated overall survival at 60 months was 86.6% (95% confidence interval [CI], 84.0 to 88.8) in the pembrolizumab-chemotherapy group, as compared with 81.7% (95% CI, 77.5 to 85.2) in the placebo-chemotherapy group (P = 0.002)",
};

function SourcesSection() {
  return (
    <section className="lp-container ce-section" id="sources" aria-labelledby="sources-title">
      <Heading id="sources" icon={<FileText size={16} />} kicker="Sources" title="Every number keeps its sentence.">
        <p>
          Each claim cites a result OnCo extracted from a paper, and each result keeps the passage it came from. Open
          the article and that sentence is highlighted.
        </p>
      </Heading>
      <div className="ex-trace">
        <ol className="ex-steps">
          <li>
            <span className="ce-label">Claim · effect</span>
            <p>{claim.statement}</p>
            <Out href={`${onco}/src/data/reasoning/tnbc-residual/claims-pembrolizumab.ts#L23-L40`}><code>{claim.id}</code></Out>
          </li>
          <li>
            <span className="ce-label">Result · supports, randomized comparison</span>
            <p>Overall survival at 60 months, assigned treatment, secondary analysis. 86.6% with pembrolizumab and 81.7% with placebo, P = 0.002.</p>
            <Out href={`${onco}/src/data/paper-results.json#L40848-L40889`}><code>keynote-522-os-60m-itt</code></Out>
          </li>
          <li>
            <span className="ce-label">Source · abstract</span>
            <blockquote>“{claim.quote}”</blockquote>
            <Out href="https://pubmed.ncbi.nlm.nih.gov/39282906/">Schmid et al., NEJM 2024 · PMID 39282906</Out>
          </li>
          <li data-tone="open">
            <span className="ce-label">Open objection</span>
            <p>
              The same result is the basis of an objection to a neighbouring claim, about people whose tumour
              disappeared before surgery: “The overall survival report gives no figure for the complete-response group.”
            </p>
            <Out href={`${onco}/src/data/reasoning/tnbc-residual/defeaters-perioperative.ts#L16-L23`}><code>kn522-pcr-no-os</code></Out>
          </li>
        </ol>
        <figure className="ex-shot">
          <div className="ft-block-shot">
            <ThemedImage base="/feature-shots/explorer-article" extension="jpg" width={720} height={834} loading="lazy" decoding="async"
              alt="The Explorer’s article reader beside the claim, with the KEYNOTE-522 abstract open and the overall survival sentence highlighted" />
          </div>
          <figcaption className="ft-caption">“Read in article” opens the abstract at the matched passage.</figcaption>
        </figure>
      </div>
      <div className="ex-pair">
        <figure>
          <div className="ft-block-shot">
            <img src="/feature-shots/explorer-entity-light.jpg" width={1200} height={750} loading="lazy" decoding="async"
              alt="The Explorer’s pembrolizumab page: a summary, record details such as approvals and key papers, and a connected graph of 1,297 edges" />
          </div>
          <figcaption className="ft-caption">
            Each drug, trial, paper and biomarker has its own page. Pembrolizumab has {n(search.pembrolizumabEdges)} connections.
          </figcaption>
        </figure>
        <figure className="ex-phone">
          <div className="ft-phone-frame">
            <ThemedImage base="/feature-shots/explorer-article-phone" extension="jpg" width={520} height={1127} loading="lazy" decoding="async"
              alt="The same highlighted KEYNOTE-522 passage in the article reader on a phone" />
          </div>
          <figcaption className="ft-caption">The same passage on a phone.</figcaption>
        </figure>
      </div>
    </section>
  );
}

function CopyCitation({ text }: { text: string }) {
  const [status, setStatus] = useState("Copy citation");
  return (
    <button type="button" aria-live="polite" onClick={async () => {
      try {
        await navigator.clipboard.writeText(text);
        setStatus("Copied");
      } catch {
        setStatus("Select the text to copy it");
      }
    }}>
      {status === "Copied" && <Check size={16} />} {status}
    </button>
  );
}

function EditionsSection() {
  const synced = edition.syncedAt.slice(0, 16).replace("T", " ") + " UTC";
  const citation = [
    `OnCo Explorer, edition ${edition.seq} (parent ${edition.parentSeq})`,
    `content SHA-256 ${edition.contentSha256}`,
    `manifest SHA-256 ${edition.manifestSha256}`,
    `synced ${synced} from OnCo ${edition.dataCommit.slice(0, 9)}`,
    `Explorer build ${edition.buildCommit.slice(0, 9)}`,
  ].join("\n");
  const kinds = edition.kinds as [string, number][];
  const most = kinds[0][1];
  return (
    <section className="lp-container ce-section" id="editions" aria-labelledby="editions-title">
      <Heading id="editions" icon={<GitBranch size={16} />} kicker="Editions" title="Cite the edition you read.">
        <p>
          The database behind the Explorer changes as new papers are read. Each sync publishes a numbered edition with a
          fingerprint of its contents, so a note can say exactly which version of the evidence it used.{" "}
          <More label="Why an edition can be cited">
            An edition records its sequence number, row count and two SHA-256 hashes. Recording the same number with a
            different hash is refused, and the published pointer only moves forward. Going back is a separate rollback
            that needs an administrator. Every row also keeps its revisions, each marked with the sequence number that created
            it and the one that replaced it.
          </More>
        </p>
      </Heading>
      <dl className="ft-stats ex-stats">
        <div><dt>#{edition.seq}</dt><dd>current edition, of {edition.recorded} recorded</dd></div>
        <div><dt>{n(edition.rows)}</dt><dd>evidence rows</dd></div>
        <div><dt>{n(edition.entities)}</dt><dd>catalogue entities with {n(edition.edges)} connections</dd></div>
      </dl>
      <div className="ex-edition">
        <div className="ex-kinds">
          <h3>What edition {edition.seq} holds</h3>
          <ul>
            {kinds.map(([name, count]) => (
              <li key={name} style={{ "--share": count / most } as React.CSSProperties}>
                <span>{name}</span><b>{n(count)}</b>
              </li>
            ))}
          </ul>
          <p className="ft-caption">
            {n(edition.openDefeaters)} of the defeaters are still open. {n(edition.fullTextPapers)} papers were read in full,
            and {n(edition.conflicts)} results in {n(edition.conflictPapers)} papers carry a recorded source conflict.
          </p>
        </div>
        <div className="ce-terminal ex-cite">
          <div className="ce-toolbar"><span><BookOpen size={16} /> How to cite it</span><CopyCitation text={citation} /></div>
          <code>{citation}</code>
          <p>
            Two commits appear. The data came from OnCo {edition.dataCommit.slice(0, 9)}. The Explorer app itself was built
            from {edition.buildCommit.slice(0, 9)}, which it serves at <Out href={`${live}/build-id.txt`}>/build-id.txt</Out>
          </p>
        </div>
      </div>
      <p className="ft-caption">
        Rows grew from {n(edition.history[0][1])} in edition 1 to {n(edition.rows)} in edition {edition.seq}. Read from the
        live deployment on {day(asOf)}, edition synced {synced}.
      </p>
      <Out href={`${live}/editions`}>See every edition in the Explorer</Out>
    </section>
  );
}

function ResearchSection() {
  const f = research.forecast;
  return (
    <section className="lp-container ce-section" id="research" aria-labelledby="research-title">
      <Heading id="research" icon={<Scale size={16} />} kicker="Research board" title="Write down what you expect, with a date.">
        <p>
          Some questions have no trial answer yet. The research board keeps {research.questions} reviewed questions
          ({research.bets} editorial bets and {research.hypotheses} attributed hypotheses) in {research.themes} themes.
          On {day(research.asOf)} OnCo pinned {research.forecasts} forecasts: what it expects to become public, by
          when, and how each will be judged.{" "}
          <More label="Why a forecast cannot be edited later">
            A forecast is published on its issue date with its wording, probability, resolver and rules for yes, no and
            unresolved. A later release cannot change those terms or quietly drop the forecast. After the deadline an
            editor can add one decision with a dated primary source. The score is the Brier score: the mean squared
            gap between the stated probability and what happened.
          </More>
        </p>
      </Heading>
      <article className="ex-forecast ft-block-shot" aria-labelledby="forecast-title">
        <header>
          <span className="ce-label">{f.theme} · issued {day(f.issued)}</span>
          <h3 id="forecast-title">{f.question}</h3>
          <div className="ex-odds">
            <strong>{f.probability}%</strong>
            <span>by {day(f.by)}</span>
            <i aria-hidden="true" style={{ "--p": f.probability / 100 } as React.CSSProperties} />
          </div>
        </header>
        <p>{f.why}</p>
        <dl>
          <div><dt>Counts as yes</dt><dd>{f.yes}</dd></div>
          <div><dt>Counts as no</dt><dd>{f.no}</dd></div>
          <div><dt>Unresolved</dt><dd>{f.unresolved}</dd></div>
          <div><dt>Checked against</dt><dd>{f.resolver}</dd></div>
        </dl>
        <h4>Dated evidence behind it</h4>
        <ol className="ex-timeline">
          {f.evidence.map(e => (
            <li key={e.url}>
              <time dateTime={e.date}>{day(e.date)}</time>
              <div>
                <Out href={e.url}>{e.title}</Out>
                <small>{e.publisher}</small>
                <p>{e.finding}</p>
                <p className="ex-limit"><b>Limit:</b> {e.limitation}</p>
              </div>
            </li>
          ))}
        </ol>
      </article>
      <p className="ft-caption">
        Editorial judgments about public events, not treatment recommendations. Wording from the published board, release {research.hash.slice(0, 12)}.
      </p>
      <Out href={`${live}/research/ctdna?view=themes`}>Read this theme in the Explorer</Out>
    </section>
  );
}

const models = ["Sonnet", "Haiku"] as const;

function EvalsSection() {
  const [strict, setStrict] = useState(false);
  const rule = strict ? 3 : 2;
  return (
    <section className="lp-container ce-section" id="evals" aria-labelledby="evals-title">
      <Heading id="evals" icon={<Activity size={16} />} kicker="Evaluations" title="Measure what the graph adds.">
        <p>
          Product evaluations are archived in the database and browsed in the Explorer. In one study two Claude models
          answered the same {evals.tasks} oncology questions, each built around a known trap, with four different sets of tools.{" "}
          <More label="How an answer passes">
            Each answer is graded by code on four checks: the figures, the caveats, avoiding the trap and the citations.
            The tool sets run from no tools, to plain paper search, to OnCo’s catalogue and extracted results, to the full
            argument graph with claims, defeaters and cohorts. Citations can be checked against the full OnCo collection
            or against each task’s original allowlist.
          </More>
        </p>
      </Heading>
      <div className="ex-evals ft-block-shot">
        <fieldset>
          <legend>Citation check</legend>
          <label><input type="radio" name="grading" checked={!strict} onChange={() => setStrict(false)} /> Any record in the OnCo collection</label>
          <label><input type="radio" name="grading" checked={strict} onChange={() => setStrict(true)} /> The task’s original allowlist</label>
        </fieldset>
        <table>
          <caption>Questions passed, out of {evals.tasks}</caption>
          <thead><tr><th scope="col">Tools</th>{models.map(model => <th scope="col" key={model}>{model}</th>)}</tr></thead>
          <tbody aria-live="polite">
            {evals.arms.map(arm => (
              <tr key={arm[0] as string}>
                <th scope="row">{arm[0] as string}<small>{arm[1] as string}</small></th>
                {models.map((model, i) => {
                  const passed = (arm[rule] as number[])[i];
                  return <td key={model} style={{ "--share": passed / evals.tasks } as React.CSSProperties}><b>{passed}</b></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="ft-caption">
        One run of {evals.tasks} questions on {day(evals.measured)}. The stricter check lowers every score. Under both, the full
        graph scored highest for each model.
      </p>
      <div className="ft-hero-actions">
        <Out href={`${live}/evals?suite=agent-ablation`}>Compare the models in the Explorer</Out>
        <Out href={`${onco}/docs/evals/AGENT-ABLATION.md`}>Read the study</Out>
      </div>
    </section>
  );
}

const functions = [
  ["explorer.js", "The read model: overview, catalogue and claim search, entity pages, slices, revision history.", "packages/convex-mirror/convex/explorer.js#L205-L255"],
  ["editions.js", "Records an edition once, then moves the published pointer forward.", "packages/convex-mirror/convex/editions.js#L59-L96"],
  ["aiSearch.js", "Turns a question into checked filters.", "packages/convex-mirror/convex/aiSearch.js#L1-L14"],
  ["researchBoard.js", "Serves one reviewed release and pins its forecasts.", "packages/convex-mirror/convex/researchBoard.js#L10-L35"],
  ["evals.js", "Stores evaluation runs, inputs and test outcomes.", "packages/convex-mirror/convex/evals.js"],
] as const;

function PlatformSection() {
  return (
    <section className="lp-container ce-section" id="platform" aria-labelledby="platform-title">
      <Heading id="platform" icon={<Network size={16} />} kicker="Platform" title="From files in Git to a live database.">
        <p>
          OnCo’s public site is still built from records kept as files in Git. On 16 December 2026 the owner decided that
          Convex, a hosted database, becomes the source of truth. The move is in progress.
        </p>
      </Heading>
      <div className="ex-flow" role="list" aria-label="Where the content lives today">
        <div role="listitem">
          <span className="ce-label">Today’s source</span>
          <strong>Git · <code>src/data/</code></strong>
          <p>Edited and validated like code. The public site is a static Next.js export built from it by default.</p>
        </div>
        <div role="listitem">
          <span className="ce-label">Sync</span>
          <strong><code>explorer-sync.ts</code></strong>
          <p>A Bun script copies the records into Convex and publishes the next edition.</p>
        </div>
        <div role="listitem">
          <span className="ce-label">Live read model</span>
          <strong>Convex · Explorer</strong>
          <p>The Explorer ships no data. It calls public, read-only queries over a WebSocket.</p>
        </div>
      </div>
      <div className="ex-status">
        <div>
          <h3><Check size={18} /> Landed</h3>
          <ul>
            <li>Convex validates entities, paper results and argument-graph rows against OnCo’s schemas.</li>
            <li>Git pins an edition in <code>convex-edition.lock.json</code>: edition {pinnedEdition.seq}, {n(pinnedEdition.rows)} rows from commit {pinnedEdition.sourceCommit.slice(0, 9)}.</li>
            <li>An opt-in build reads that pinned edition instead of <code>src/data/</code>. Validation and 57 loader and Ask tests passed in that mode.</li>
          </ul>
        </div>
        <div>
          <h3>Still waiting</h3>
          <ul>
            <li>A verified independent backup and a hosted restore drill.</li>
            <li>The complete static export built from an edition.</li>
            <li>Owner approval to make the edition the default, then to retire the content modules in <code>src/data/</code>.</li>
          </ul>
        </div>
      </div>
      <Out href={`${onco}/docs/convex/CUTOVER.md`}>Read the cutover status</Out>
      <div className="ex-functions">
        <h3>The Convex functions behind the Explorer</h3>
        <ul>
          {functions.map(([name, text, path]) => (
            <li key={name}><Out href={`${onco}/${path}`}><code>{name}</code></Out><span>{text}</span></li>
          ))}
        </ul>
      </div>
      <div className="ex-cost">
        <h3>Keeping reads affordable</h3>
        <p>
          On 18 December 2026 the hosted deployment was disabled for several hours for exceeding its free plan’s limits,
          and Explorer claim search was the main reader. Commit <Out href={`https://github.com/jasonLaster/OnCo/commit/b009150e178f40460013bd152bdce43f60b1f1d1`}>b009150e1</Out>{" "}
          reads less: it stops scanning once an exact count already answers the page, checks small groups before scanning large ones, and
          reads each shared revision once per page while keeping results in the same order. OnCo’s cost review that day
          puts the cut at about 22% fewer documents read and records it as merged but not yet deployed.{" "}
          <More label="What was measured">
            The figure is the review’s summary, not a benchmark committed with the change. The commit adds a test for
            result order, not a measurement of bytes read.
          </More>
        </p>
        <Out href={`${onco}/docs/ops/reviews/2026-12-18-cost-curves.md#L388-L404`}>Read the cost review</Out>
      </div>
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
        <a className="lp-skip-link" href="#explorer-main">Skip to content</a>
        <PublicHeader items={nav} navLabel="Explorer sections" />
        <main id="explorer-main">
          <section className="ft-hero-band" aria-labelledby="explorer-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Explorer</div>
              <h1 id="explorer-title">Read the evidence <span>behind a claim.</span></h1>
              <p className="ft-hero-lede">
                You want to make a decision about your care, and you want something you can act on. There is rarely an
                obvious choice, because there is rarely a large randomized trial for exactly your situation. Even when there
                is one, you may be weighing other options that have none. So you decide on imperfect information, modelling
                benefits under stated assumptions and drawing on evidence from many places, as openly and with as much
                structure as you can.
              </p>
              <p className="ft-hero-lede">
                The OnCo Explorer is where that evidence can be read today. Search claims in plain words, open each paper at
                the sentence a number came from, and cite the edition you read.
              </p>
              <div className="ft-hero-actions">
                <Out href={live} className="lp-button">Open the Explorer</Out>
                <a className="lp-text-link" href="/claims/how-it-works">How the engine works <ArrowRight size={16} /></a>
              </div>
              <figure className="ex-hero-shot">
                <div className="ft-block-shot">
                  <ThemedImage base="/feature-shots/explorer-search" extension="jpg" width={1200} height={750} decoding="async"
                    alt="The OnCo Explorer’s Claims viewer after the question about overall survival with pembrolizumab in triple-negative breast cancer: four filters, 21 claims, and the KEYNOTE-522 claim with its source" />
                </div>
                <figcaption className="ft-caption">The live Explorer at onco.jlast.io on {day(asOf)}. Not medical advice.</figcaption>
              </figure>
            </div>
          </section>
          <SearchSection />
          <SourcesSection />
          <EditionsSection />
          <ResearchSection />
          <EvalsSection />
          <PlatformSection />
          <section className="ft-cta" aria-labelledby="explorer-cta">
            <div className="lp-container">
              <h2 id="explorer-cta">Look something up.</h2>
              <p>The Explorer is public and read-only. It does not recommend treatment.</p>
              <div className="ft-hero-actions">
                <Out href={live} className="lp-button">Open the Explorer</Out>
                <a className="lp-text-link" href="/claims"><ArrowLeft size={16} /> Back to the Claims engine</a>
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
              Figures from OnCo {sha.slice(0, 9)} and the live Explorer on {day(asOf)}. Discuss treatment decisions with your care team.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
