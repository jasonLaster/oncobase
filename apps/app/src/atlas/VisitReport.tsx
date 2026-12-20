import { useState, useEffect } from "react";
import { Link, useSearchParams, useLocation, useNavigate } from "react-router";
import { ArrowLeft, ArrowUpRight, ChevronRight } from "lucide-react";
import { entry, type Selection } from "./atlasData";
import type { useEvaluation } from "./evaluations";
import { destination } from "./links";
import styles from "./visit.css?inline";

// Authored for this synthetic chart only. The related cards carry the
// findings, caveats and paper identifiers, not a patient-specific ranking.
const options = [
  {
    name: "Cilta-cel",
    study: "CARTITUDE-4",
    summary:
      "People lived longer and went longer before their myeloma got worse than those on standard care.",
    id: "mm-cilta-cel",
    comparison: "Standard care",
    finding: "mm-cartitude-pfs",
    text: "People assigned to cilta-cel went longer before their myeloma got worse than people assigned to standard care. The updated study also found a survival benefit. Ask about serious immune reactions and nerve problems.",
  },
  {
    name: "Ide-cel",
    study: "KarMMa-3",
    summary:
      "People went longer before their myeloma got worse. The study found no clear difference in length of life at that point.",
    id: "mm-ide-cel",
    comparison: "Standard regimens",
    finding: "mm-karmma-pfs",
    text: "People assigned to ide-cel went longer before their myeloma got worse. The interim results didn’t show a clear difference in how long people lived. Many in the comparison group later received ide-cel, which makes that result harder to interpret.",
  },
  {
    name: "Elranatamab",
    study: "MagnetisMM-3",
    summary:
      "About 6 in 10 people who hadn’t had a BCMA treatment responded. Everyone in this group received the antibody.",
    id: "mm-elranatamab",
    comparison: "No comparison group",
    finding: "mm-magnetismm-response",
    text: "About 6 in 10 people in the group with no previous BCMA treatment responded. Some had serious infections. The study involved people whose myeloma resisted several types of treatment. Ask how closely their treatment histories match yours.",
  },
].map((o) => ({ ...o, key: "card:myeloma-treatment-decision/" + o.id }));
type Option = (typeof options)[number];
type Card = {
  card: string;
  claims: { id: string; statement: string; tier: string }[];
  papers: { pmid: string }[];
};
async function readOptions() {
  return Promise.all(
    options.map(async (o) => {
      const { body } = await entry(o.key);
      if (
        body?.card !== o.id ||
        ![o.finding, "mm-no-bcma-head-to-head", "mm-bcma-choice"].every((id) =>
          body.claims.some((c: { id: string }) => c.id === id),
        )
      )
        throw Error("Card changed");
      return { ...o, card: body as Card };
    }),
  );
}
type Study = Option & { card: Card };
function StudyDetail({ study }: { study: Study }) {
  const [p] = useSearchParams();
  const { card } = study;
  return (
    <>
      <h2>{study.name}</h2>
      <p>{study.text}</p>
      <details>
        <summary>See the findings and certainty</summary>
        {card.claims.map((c) => (
          <Link
            className="vr-finding"
            key={c.id}
            to={destination("claim:" + c.id, p)}
          >
            {c.statement}
            <small>
              {c.tier.replaceAll("-", " ")} certainty · Inspect claim ↗
            </small>
          </Link>
        ))}
      </details>
      <details>
        <summary>Read the original papers</summary>
        {card.papers.map(({ pmid }) => (
          <a
            key={pmid}
            className="vr-finding"
            target="_blank"
            rel="noreferrer"
            href={"https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/"}
          >
            PubMed · {pmid} ↗
          </a>
        ))}
      </details>
    </>
  );
}
function Comparison({ studies }: { studies: Study[] }) {
  const [p] = useSearchParams();
  return (
    <div className="vr-compare">
      {studies.map((s) => (
        <Link
          key={s.key}
          to={destination(s.key, p)}
          title={"Read about " + s.study}
        >
          <span>
            <strong>{s.name}</strong> · {s.study}
            <span className="vr-result">{s.summary}</span>
          </span>
          <ChevronRight size={14} />
        </Link>
      ))}
    </div>
  );
}
export default function VisitReport({
  item,
  evaluation,
}: {
  item: Selection;
  evaluation: ReturnType<typeof useEvaluation>;
}) {
  const [studies, setStudies] = useState<Study[]>();
  const [failed, setFailed] = useState(false);
  const [p] = useSearchParams();
  useEffect(() => {
    let live = true;
    readOptions().then(
      (data) => {
        if (live) setStudies(data);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const chart = p.get("report") === "chart";
  const source = new URLSearchParams(p);
  source.set("report", "chart");
  const location = useLocation();
  const navigate = useNavigate();
  const { archive, scenario } = evaluation;
  const selected = studies?.find((o) => o.key === item.label.key);
  const ready =
    archive?.revision === "b57b4087fce2e806b9277eea8ed893ad2935ba24" &&
    archive.caseDetail.id === "myeloma-bcma";
  return (
    <article className="vr" key={String(chart)}>
      <style>{styles}</style>
      <div className="vr-label">
        Myeloma visit guide <span>Simulated case</span>
      </div>
      {failed || evaluation.failed || (archive && !ready) ? (
        <p>
          We couldn’t verify this visit and its linked studies. Open Evidence to
          inspect the selected record.
        </p>
      ) : !ready || !studies ? (
        <p role="status">Checking the visit and its three studies…</p>
      ) : selected ? (
        <>
          <Link className="vr-back" to={destination(scenario!.decision, p)}>
            ← Back to your report
          </Link>
          <div className="vr-switch">
            {studies.map((s) => (
              <Link
                key={s.key}
                aria-current={s === selected ? "page" : undefined}
                to={destination(s.key, p)}
              >
                {s.name}
              </Link>
            ))}
          </div>
          <small>
            {selected.study} · {selected.comparison}
          </small>
          <StudyDetail study={selected} />
          <section className="vr-note">
            <small>What this means for your choice</small>This study can’t tell
            you whether {selected.name} would work better for you than either of
            the other treatments you discussed.
          </section>
          <Link
            className="vr-back"
            to={destination("claim:mm-no-bcma-head-to-head", p)}
          >
            Why the comparison is uncertain <ArrowUpRight size={14} />
          </Link>
        </>
      ) : chart ? (
        <>
          <Link
            className="vr-back"
            to={destination(scenario!.decision, p)}
            onClick={(event) => {
              if (
                location.state?.fromReport &&
                event.button === 0 &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                navigate(-1);
              }
            }}
          >
            <ArrowLeft size={16} /> Back to your report
          </Link>
          <h1>Original question and chart</h1>
          <p className="vr-chart">{archive.caseDetail.question}</p>
        </>
      ) : (
        <>
          <h1>Have I already had a BCMA treatment?</h1>
          <p>
            My myeloma has come back after two different courses of treatment.
            If I haven’t had a BCMA drug yet, can the studies tell me which cell
            therapy works best, or whether either beats the ready-made antibody?
          </p>
          <Link
            className="vr-source"
            to={"?" + source}
            state={{ fromReport: true }}
          >
            Original question and chart <ChevronRight size={14} />
          </Link>
          <h2>We checked your treatment history</h2>
          <p>
            <strong>You haven’t received a BCMA drug.</strong> Your medication
            list says your team discussed belantamab. The pharmacy and infusion
            records confirm you never received it.
          </p>
          <p>
            You’re 66 and have had two lines of treatment, including bortezomib,
            daratumumab and lenalidomide. Your myeloma is growing again despite
            lenalidomide.
          </p>
          <h2>We checked what each trial compared</h2>
          <p>
            We looked at the three options you discussed.{" "}
            <Link to={destination("claim:mm-no-bcma-head-to-head", p)}>
              We found no reported randomized trial comparing them directly.
            </Link>{" "}
            The two cell therapy trials each compared one treatment with
            standard care. The antibody study had no comparison group.
          </p>
          <Comparison studies={studies} />
          <h2>What this means for you</h2>
          <p>
            <Link to={destination("claim:mm-bcma-choice", p)}>
              These results can’t tell us which treatment would work best for
              you.
            </Link>{" "}
            The cell therapy trials enrolled different people and used different
            standard treatments. In the ide-cel trial, many people on standard
            treatment later received ide-cel. That makes the survival results
            harder to interpret.
          </p>
          <p>
            The antibody study measured how often myeloma shrank. That’s a
            different question from how long people lived.
          </p>
          <section className="vr-note">
            <small>For your next conversation</small>“With my bone pain and the
            90-minute trip to the center, which treatments could I start soon
            enough, and what would each involve?”
          </section>
          <p>
            Ask your team to check which options fit your history, what support
            you’d need near the center and which side effects matter most to
            you.
          </p>
          <small>
            Written for this simulated visit using the linked evidence. This is
            not a treatment recommendation or an archived model verdict.
          </small>
        </>
      )}
    </article>
  );
}
