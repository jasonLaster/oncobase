import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BookOpen, Check, CircleAlert, Coins, Gauge, Info, RefreshCw, ShieldCheck,
} from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsQualityRouteMetadata } from "../special-route-metadata";
import { OncobaseBrand, VillageTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { catches, commit, followed, outage, paths, ref, review, rules } from "./claims-quality-data";
import { ablation, ablationStudy, cost, feedback, runs, suiteCount } from "./claims-quality-snapshot.json";
import "./marketing-styles";
import claims from "./claims.css?inline";
import styles from "./claims-quality.css?inline";

adoptStyles("claims", claims);
adoptStyles("claims-quality", styles);

const nav = [["catches", "Catches"], ["evals", "Evals"], ["gates", "Gates"], ["loop", "Improvement"], ["cost", "Cost"]] as const;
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

function Heading({ id, icon, kicker, title, children }: { id: string; icon: ReactNode; kicker: string; title: string; children: ReactNode }) {
  return (
    <div className="lp-section-heading">
      <span className="ft-kicker">{icon} {kicker}</span>
      <h2 id={`${id}-title`}>{title}</h2>
      {children}
    </div>
  );
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const score = (r: Run) => r.unit === "fraction" ? `${r.value} of ${r.total}` : r.unit === "percent" ? `${r.value}%` : `${r.value}`;
// Only the archive's own gate result marks a row; a score without one is shown as recorded.
const passed = (r: Run) => "gate" in r ? r.gate : undefined;

function Catches() {
  const [after, setAfter] = useState<Record<string, boolean>>({});
  return (
    <section className="lp-container ce-section" id="catches" aria-labelledby="catches-title">
      <Heading id="catches" icon={<CircleAlert size={17} />} kicker="Real catches" title="Four mistakes the checks caught.">
        <p>Each one reached the corpus first. Each card shows the record before and after, and links the commit that fixed it.</p>
      </Heading>
      <div className="cq-catches">
        {catches.map(c => {
          const shown = after[c.id] ? c.after : c.before;
          return (
            <article key={c.id} className="ft-card cq-catch" aria-labelledby={`${c.id}-h`}>
              <p className="cq-meta">{c.date} · <a href={commit(c.commit)} {...out}><code>{c.commit}</code> <ArrowUpRight size={13} /></a></p>
              <h3 id={`${c.id}-h`}>{c.title} <More label="Technical detail">{c.tech}</More></h3>
              <p>{c.plain}</p>
              <div className="cq-switch" role="group" aria-label={`${c.title}: record version`}>
                {(["Before", "After"] as const).map(v => (
                  <button key={v} type="button" aria-pressed={(v === "After") === Boolean(after[c.id])}
                    onClick={() => setAfter(a => ({ ...a, [c.id]: v === "After" }))}>{v}</button>
                ))}
              </div>
              <figure className="cq-record" data-after={Boolean(after[c.id])} aria-live="polite">
                <figcaption><code>{shown[0]}</code></figcaption>
                <blockquote>{shown[1]}</blockquote>
              </figure>
              <dl>
                <dt>What caught it</dt><dd>{c.caught}</dd>
                <dt>What holds it now</dt><dd>{c.holds}</dd>
              </dl>
              <p className="cq-links">{c.links.map(([t, h]) => <a key={h} className="lp-text-link" href={h} {...out}>{t} <ArrowUpRight size={14} /></a>)}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
}

function RunTable({ rows, caption }: { rows: Run[]; caption: string }) {
  return (
    <div className="cq-table ft-block-shot">
      <table>
        <caption>{caption}</caption>
        <thead><tr><th scope="col">Check</th><th scope="col">Latest result</th><th scope="col">Floor</th><th scope="col">Run</th></tr></thead>
        <tbody>
          {rows.map(r => {
            const ok = passed(r);
            return (
              <tr key={r.run}>
                <th scope="row">{r.label}{"note" in r && <More label={r.label}>{r.note}</More>}</th>
                <td data-ok={ok}>
                  {ok === false ? <CircleAlert size={15} aria-hidden /> : ok ? <Check size={15} aria-hidden /> : null}
                  {" "}{score(r)} <span className="cq-muted">{r.metric.toLowerCase()}</span>
                  {ok === false && <span className="cq-flag">Failing</span>}
                </td>
                <td>{"target" in r ? `${"lower" in r ? "at most" : "at least"} ${r.target}` : "None"}</td>
                <td><code>{r.run}</code> <span className="cq-muted">{day(r.at)}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const arms = ["No tools", "Paper search", "Entities and results", "Full argument graph"];

function Ablation() {
  const [grade, setGrade] = useState<"corpus" | "strict">("corpus");
  const rows = ablation.map(r => {
    const model = r.label.endsWith("Sonnet") ? "Sonnet" : "Haiku";
    // The archive's primary metric is the bare arm; all four arms come from the study document it references.
    return { model, run: r.run, bare: r.value, scores: ablationStudy[grade][model] };
  });
  return (
    <div className="cq-ablation ft-block-shot">
      <fieldset className="cq-switch">
        <legend>Grade citations against</legend>
        {(["corpus", "strict"] as const).map(g => (
          <label key={g}><input type="radio" name="ablation-grade" checked={grade === g} onChange={() => setGrade(g)} />
            {g === "corpus" ? "Any verified OnCo record" : "Each task’s own list"}</label>
        ))}
      </fieldset>
      {rows.map(({ model, run, scores, bare }) => (
        <figure key={model} aria-labelledby={`${model}-cap`}>
          <figcaption id={`${model}-cap`}>Claude {model} <span className="cq-muted">· 24 tasks · run <code>{run}</code>, archived bare score {bare} of 24</span></figcaption>
          <ol>
            {scores.map((n, i) => (
              <li key={arms[i]}>
                <span>{arms[i]}</span>
                <span className="cq-bar" style={{ "--w": `${(n / 24) * 100}%` } as CSSProperties} data-best={i === 3} />
                <b>{n}</b>
              </li>
            ))}
          </ol>
        </figure>
      ))}
    </div>
  );
}

function Evals() {
  const evals = runs.filter(r => r.group === "eval");
  return (
    <section className="lp-container ce-section" id="evals" aria-labelledby="evals-title">
      <Heading id="evals" icon={<ShieldCheck size={17} />} kicker="Eval suites" title="Questions with known answers, asked again on every change.">
        <p>
          An eval is a fixed set of questions whose right answers were checked by hand. OnCo’s archive holds {suiteCount} suites.
          These are their latest recorded runs, passing or not.{" "}
          <More label="Where these numbers come from">Each row is the latest run in OnCo’s eval archive on its hosted Convex deployment, read once on 18 December 2026 at 16:30 UTC. Run ids are the first eight characters of each archived key; the full keys, and the command that reproduces each row, are in this page’s snapshot file.</More>
        </p>
      </Heading>
      <RunTable rows={evals} caption="Latest archived run of each eval" />
      <div className="ft-block-intro cq-prose">
        <h3>What the evals cannot see</h3>
        <p>
          The coverage map ranks the gaps by clinical and cost risk. Two that remain open: whether a cheaper reasoning setting
          loses accuracy cannot be measured yet, because no two settings have extracted the same paper; and 119 quotations
          that point into supplement PDFs have never been matched, because the test machines cannot read PDF text.
        </p>
        <a className="lp-text-link" href={ref("docs/evals/EVAL-COVERAGE-MAP.md", "22-34")} {...out}>Read the ranked gaps <ArrowUpRight size={15} /></a>
      </div>
      <div className="ft-block-intro cq-prose">
        <h3>Does the graph help an AI model answer?</h3>
        <p>
          On 16 December two Claude models answered the same 24 trap questions four ways, from no tools at all to the full
          argument graph. Scores rose with each layer of structure. How much they rose depends on how citations are graded, so both are shown.{" "}
          <More label="The design">Tasks cover source conflicts, arm denominators, superseded results, overlapping cohorts, absence of evidence and clinical safety, four each. A task passes only if its figure, caveat, trap and citation all pass. The strict grading flagged real trial ids the graph returned that were not on a task’s own list.</More>
        </p>
      </div>
      <Ablation />
      <p className="ft-caption">
        Full graph versus no tools: Haiku 5 to 16 and Sonnet 7 to 18 of 24 with corpus-verified citations. One study of 24 tasks, run once.{" "}
        <a href={ref("docs/evals/AGENT-ABLATION.md", "14-37")} {...out}>Read the study <ArrowUpRight size={14} /></a>
      </p>
    </section>
  );
}

function classify(path: string) {
  const p = path.trim().replace(/^\/+/, "");
  if (p === "package.json") return ["product", "Unless only the scripts section changed"] as const;
  const hit = rules.find(([re]) => re.test(p));
  return [hit?.[1] ?? "neither", hit ? `Matches ${hit[0].source}` : "No rule matches"] as const;
}

const verdicts = { product: "Waits for the owner", data: "Ships on its own", neither: "Never gates a deploy" };

function Classifier() {
  const [path, setPath] = useState(paths[0]);
  const [kind, why] = classify(path);
  return (
    <div className="cq-classify ft-block-shot">
      <label htmlFor="cq-path">A changed file in OnCo</label>
      <input id="cq-path" list="cq-paths" value={path} onChange={e => setPath(e.target.value)} spellCheck={false} autoComplete="off" />
      <datalist id="cq-paths">{paths.map(p => <option key={p} value={p} />)}</datalist>
      <output htmlFor="cq-path" aria-live="polite" data-kind={kind}>
        <strong>{kind}</strong> {verdicts[kind]}
        <span className="cq-muted"><code>{why}</code></span>
      </output>
    </div>
  );
}

function Gates() {
  const gates = runs.filter(r => r.group === "gate");
  return (
    <section className="lp-container ce-section" id="gates" aria-labelledby="gates-title">
      <Heading id="gates" icon={<Gauge size={17} />} kicker="Gates and ratchets" title="Nothing ships past a red check.">
        <p>
          Before a change ships, OnCo validates every record, type-checks and lints the code, and runs the tests,
          including the ones that enforce its writing rules. Some checks are ratchets: a number that may only get better.
        </p>
      </Heading>
      <RunTable rows={gates} caption="Latest archived run of each audit and ratchet" />
      <p className="ft-caption">
        {gates.filter(r => passed(r) === false).length} of these gates are failing today: 222 critical items are overdue for review against
        a limit of 25, the evidence lineage has 21 broken links, and worker cost regressed on 4 measures. Those are open work, not limits to relax.
      </p>
      <blockquote className="cq-pull">
        <p>“Never lower a floor or raise a budget to make a test pass. Fix the corpus, the ranking or the page. If the measure itself is wrong, change what it counts and say why in the comment; that has been the right answer four times and the wrong one never.”</p>
        <footer><a href={ref("AGENTS.md", "52-54")} {...out}>OnCo’s AGENTS.md <ArrowUpRight size={14} /></a></footer>
      </blockquote>
      <p className="cq-prose ft-block-intro">
        Floors move up when a result improves. After the 16 December extraction run matched 64 of 64 gold endpoints, its composite floor
        rose from 0.9933 to 0.9953, the score the latest run records.{" "}
        <a className="lp-text-link" href={ref("docs/evals/EVAL-COVERAGE-MAP.md", "64-68")} {...out}>See the run <ArrowUpRight size={14} /></a>
      </p>
      <div className="ft-block-intro cq-prose">
        <h3>Data ships. Product changes wait.</h3>
        <p>
          On 28 September 2026 the owner set the rule: “we have major changes to the site happening without my sign off, i want
          them to go through my approval (not the typical data cron jobs that increase freshness or coverage but the
          changes to the site).” A script now sorts every changed file. Try one, or type your own.
        </p>
      </div>
      <Classifier />
      <p className="ft-caption">
        The rules run in order and the first match decides. A product change is sent as a pull request with a preview; the owner approves by merging it.
        The document says plainly what this is not: it is not authentication, and it does not bind an agent that holds the owner’s credentials.{" "}
        <a href={ref("docs/PRODUCT-APPROVAL.md", "29-40")} {...out}>Read the rule <ArrowUpRight size={14} /></a>{" "}
        <a href={ref("scripts/change-class.ts", "23-48")} {...out}>Read the script <ArrowUpRight size={14} /></a>
      </p>
    </section>
  );
}

function Loop() {
  const { byStatus, followed: item, incident, open } = feedback;
  return (
    <section className="lp-container ce-section" id="loop" aria-labelledby="loop-title">
      <Heading id="loop" icon={<RefreshCw size={17} />} kicker="Continual improvement" title="Every slowdown becomes an item with a number.">
        <p>
          The agents that build OnCo file what goes wrong or wastes effort. An item closes only after the same measure is
          compared before and after on comparable work. The store holds {byStatus.done} done, {byStatus.in_progress} in progress,
          {" "}{byStatus.open} open and {byStatus.rejected} rejected.{" "}
          <More label="Triage">Each item gets one owner and a baseline for its metric. If the follow-up measurement is missing, the item stays in progress. Counts were read from the hosted store at 16:30 UTC on 18 December 2026.</More>
        </p>
      </Heading>
      <div className="cq-two">
        <article className="ft-card cq-timeline">
          <p className="cq-meta">Followed from report to done · <code>{item.id.slice(0, 11)}</code></p>
          <h3>“{item.title}”</h3>
          <ol>
            {followed.map(([t, text, lines]) => (
              <li key={t}><time>{t}</time> {text}{lines && <> <a href={ref(review, lines)} {...out} aria-label={`Review entry, ${t}`}><ArrowUpRight size={13} /></a></>}</li>
            ))}
          </ol>
          <p className="cq-muted">
            The store records the fix as <a href={commit(item.resolvedBy)} {...out}><code>{item.resolvedBy}</code></a>, which put shared
            instructions first so pools could reuse the prompt cache. The same review says that change left the median at 2,158;
            routing to Codex is what moved it.
          </p>
        </article>
        <article className="ft-card cq-timeline" data-incident>
          <p className="cq-meta">An incident, 18 December 2026 (UTC) · <code>{incident.id.slice(0, 11)}</code></p>
          <h3>The live Explorer lost its data for over three and a half hours.</h3>
          <ol>{outage.map(([t, text]) => <li key={t}><time>{t}</time> {text}</li>)}</ol>
          <p className="cq-muted">
            The cut, <a href={commit(incident.resolvedBy)} {...out}><code>{incident.resolvedBy}</code></a>, reads about 22% fewer documents per
            claim search while keeping result order. At the pinned commit it was waiting to be deployed; the store lists the item as {incident.status} at 16:30 UTC.{" "}
            <a href={ref(review, "388-405")} {...out}>Read the entry <ArrowUpRight size={13} /></a>
          </p>
        </article>
      </div>
      <p className="ft-caption">
        Still open: “{open[0]}” and “{open[1]}”.{" "}
        <a href={ref("docs/ops/CONTINUAL-IMPROVEMENT.md", "113-130")} {...out}>How triage works <ArrowUpRight size={14} /></a>
      </p>
    </section>
  );
}

const usd = (n: number) => `$${n.toFixed(2)}`;

function BillingChart() {
  const days = cost.days;
  const max = 200;
  const [pick, setPick] = useState(days.length - 1);
  const d = days[pick];
  return (
    <figure className="cq-chart ft-block-shot" aria-labelledby="billing-cap">
      <figcaption id="billing-cap">
        <strong>Modal dollars per UTC day</strong>
        <span className="cq-legend"><i data-s="a" /> Billed <i data-s="b" /> Traced by OnCo’s runner</span>
      </figcaption>
      <div className="cq-bars" role="group" aria-label="Days, select one for its figures">
        <div className="cq-grid" aria-hidden>{[200, 100, 0].map(v => <span key={v}>${v}</span>)}</div>
        {days.map((x, i) => (
          <button key={x.day} type="button" aria-pressed={i === pick} onClick={() => setPick(i)} onPointerEnter={() => setPick(i)}
            aria-label={`${day(x.day)}: billed ${usd(x.billedUsd)}, traced ${usd(x.tracedUsd)}`}>
            <span className="cq-pair">
              <span data-s="a" style={{ height: `${(x.billedUsd / max) * 100}%` }} />
              <span data-s="b" style={{ height: `${(x.tracedUsd / max) * 100}%` }} />
            </span>
            <span className="cq-x">{day(x.day)}</span>
          </button>
        ))}
      </div>
      <p className="cq-readout" aria-live="polite">
        <b>{day(d.day)}</b> billed {usd(d.billedUsd)} · traced {usd(d.tracedUsd)} · {d.jobs.toLocaleString("en-GB")} jobs
        {d.billedOverAccounted ? <> · billed over accounted <b>{d.billedOverAccounted}</b></> : <> · nothing ran on Modal</>}
      </p>
    </figure>
  );
}

function TokenChart() {
  const waves = cost.waves;
  const max = 6000;
  const [pick, setPick] = useState(waves.length - 1);
  const w = waves[pick];
  const x = (i: number) => (i / (waves.length - 1)) * 100;
  const line = (k: "uncached" | "output") => waves.map((v, i) => `${x(i)},${100 - (v[k] / max) * 100}`).join(" ");
  return (
    <figure className="cq-chart ft-block-shot" aria-labelledby="tokens-cap">
      <figcaption id="tokens-cap">
        <strong>Tokens per verified result, by ingestion wave</strong>
        <span className="cq-legend"><i data-s="a" /> Uncached input <i data-s="b" /> Output</span>
      </figcaption>
      <div className="cq-plot" onPointerMove={e => {
        const box = e.currentTarget.getBoundingClientRect();
        setPick(Math.round(((e.clientX - box.left) / box.width) * (waves.length - 1)));
      }}>
        <div className="cq-grid" aria-hidden>{[6000, 3000, 0].map(v => <span key={v}>{v.toLocaleString("en-GB")}</span>)}</div>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          <polyline data-s="a" points={line("uncached")} />
          <polyline data-s="b" points={line("output")} />
        </svg>
        <span className="cq-cross" style={{ left: `${x(pick)}%` }} aria-hidden />
      </div>
      <label className="cq-range">
        <span>Wave</span>
        <input type="range" min={0} max={waves.length - 1} value={pick} onChange={e => setPick(+e.target.value)}
          aria-valuetext={`Wave ${w.wave.slice(1)}`} />
      </label>
      <p className="cq-readout" aria-live="polite">
        <b>Wave {w.wave.slice(1)}</b> uncached {w.uncached.toLocaleString("en-GB")} · output {w.output.toLocaleString("en-GB")} ·
        {" "}{(w.verified ?? 0).toLocaleString("en-GB")} verified results
      </p>
    </figure>
  );
}

function Cost() {
  return (
    <section className="lp-container ce-section" id="cost" aria-labelledby="cost-title">
      <Heading id="cost" icon={<Coins size={17} />} kicker="Cost curves" title="What it costs to check.">
        <p>
          Checks run on rented machines from Modal, and reading papers uses AI model tokens. OnCo tracks both every day,
          and compares its own estimate with Modal’s bill.
        </p>
      </Heading>
      <BillingChart />
      <div className="ft-block-intro cq-prose">
        <h3>The billing gap was mostly the calendar.</h3>
        <p>
          An earlier review found the runner’s estimate at about half of Modal’s bill. Trace folders were named in the laptop’s
          time, eight hours behind the UTC days Modal bills by. Grouped by UTC, 16 December matched to within 4%.
          The gap left on 17 December has two real causes.{" "}
          <More label="Two real causes">Runs whose process died left 23 sandboxes the trace cannot fully price: $1.10 at least, $1.65 at most. And the estimate reads one process’s memory, not the sum across a test shard’s eight workers. One sampled shard cost 1.43 times its estimate. Together they bring 17 December’s traced total to $8.38 to $8.93, against $9.03 billed.</More>
        </p>
        <a className="lp-text-link" href={ref(review, "19-81")} {...out}>Read the finding <ArrowUpRight size={15} /></a>
      </div>
      <TokenChart />
      <p className="ft-caption">
        Waves 32 to 74, the waves whose ledger records verified results. Waves 75 to 77 were rebuilt from logs and claim none.
        Model, effort and papers all vary between waves, so a rise is a question to investigate, not yet a regression.{" "}
        <a href={ref("docs/ops/trends/series.json")} {...out}>The series <ArrowUpRight size={14} /></a>
      </p>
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
        <PublicHeader items={nav} navLabel="Quality sections" />
        <main id="claims-main">
          <section className="ft-hero-band" aria-labelledby="quality-title">
            <VillageTexture />
            <div className="ft-hero lp-container">
              <div className="ft-kicker ce-kicker"><a href="/claims"><ArrowLeft size={16} /> Claims engine</a><span aria-hidden="true">·</span> Quality</div>
              <h1 id="quality-title">How we know <span>it’s right.</span></h1>
              <p className="ft-hero-lede">
                You want to make a decision about your care, and you want something you can act on. There is rarely a large
                randomized trial for exactly your situation, so the decision rests on imperfect information: benefits modelled under
                stated assumptions, from evidence gathered in many places.
              </p>
              <p className="ft-hero-lede">
                That only helps if the evidence is right. A page that is confidently wrong is the worst thing OnCo can ship.
                This page shows the checks that guard against it, what they have caught, where they fail today, and what they cost.
              </p>
            </div>
          </section>
          <Catches />
          <Evals />
          <Gates />
          <Loop />
          <Cost />
          <section className="ft-cta" aria-labelledby="next-title">
            <div className="lp-container">
              <h2 id="next-title">Follow the evidence further.</h2>
              <p>OnCo is a research tool, not medical advice. Discuss treatment decisions with your care team.</p>
              <div className="ft-hero-actions">
                <a className="lp-button" href="/claims">Claims engine <ArrowRight size={16} /></a>
                <a className="lp-text-link" href="/claims/how-it-works">Technical walkthrough <ArrowRight size={16} /></a>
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
              Figures are pinned to OnCo commit 33085788a and to archive reads on 18 December 2026. Not medical advice.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}
