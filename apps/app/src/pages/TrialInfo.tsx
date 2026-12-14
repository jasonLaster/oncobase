import { useId, useRef } from "react";
import { Info } from "lucide-react";

// Counts describe the whole randomized trial, even on a subgroup row.
// Each summary refers to the paper linked by the matching result.
const summaries: Record<string, [string, string]> = {
  "CREATE-X": ["910", "People with HER2-negative breast cancer still had invasive disease after chemotherapy. The trial tested adding capecitabine after surgery. We use only the triple-negative subgroup."],
  "SYSUCC-001": ["443", "People with early triple-negative breast cancer received a year of low-dose capecitabine or observation after standard treatment. They didn’t need to have residual disease."],
  "GEICAM/CIBOMA": ["876", "People with early triple-negative breast cancer received capecitabine or observation. Chemotherapy could come before or after surgery, so only some match this question."],
  OlympiA: ["1,836", "People with high-risk, HER2-negative early breast cancer and an inherited BRCA1 or BRCA2 variant received olaparib or placebo for a year. The subgroups overlap."],
  BrighTNess: ["634", "For stage II or III triple-negative breast cancer, researchers tested paclitaxel alone, with carboplatin, or with both carboplatin and veliparib before surgery. Only one comparison isolates carboplatin."],
};

export function TrialInfo({ name }: { name: string }) {
  const id = useId();
  const tip = useRef<HTMLSpanElement>(null);
  const [count, summary] = summaries[name];
  return (
    <span className="ce-info" onPointerLeave={e => {
      if (e.pointerType === "mouse") tip.current?.hidePopover();
    }}>
      <button type="button" aria-label={`About ${name}`} aria-describedby={id} popoverTarget={id}
        onPointerEnter={e => { if (e.pointerType === "mouse") tip.current?.showPopover(); }}
        onFocus={e => { if (e.target.matches(":focus-visible")) tip.current?.showPopover(); }}
        onBlur={() => tip.current?.hidePopover()}>
        <Info size={15} />
      </button>
      <span ref={tip} id={id} role="tooltip" popover="auto" className="lp-browser">
        <b>{name} · {count} people in the full trial</b>{summary}
      </span>
    </span>
  );
}
