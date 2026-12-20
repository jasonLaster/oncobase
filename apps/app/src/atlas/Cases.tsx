import { useSearchParams } from "react-router";
import { ListChecks } from "lucide-react";
import { scenarios, type Scenario } from "./evaluations";
export function Cases({ scenario }: { scenario?: Scenario }) {
  const [params, navigate] = useSearchParams();
  return (
    <label className="case-picker">
      <ListChecks size={17} />
      {scenario?.label || "Eval runs"}
      <select
        aria-label="Eval runs"
        value={scenario?.id || ""}
        onChange={(e) => {
          const c = scenarios.find((x) => x.id === e.target.value);
          if (c) {
            navigate({
              case: c.id,
              node: c.report ? c.decision : c.claims[0] || c.decision,
            });
            return;
          }
          const next = new URLSearchParams(params);
          for (const k of ["case", "review", "arm"]) next.delete(k);
          navigate(next);
        }}
      >
        <option value="">{scenario ? "Exit evaluation" : "Eval runs"}</option>
        {Array.from(new Set(scenarios.map((c) => c.name))).map((group) => (
          <optgroup key={group} label={group}>
            {scenarios
              .filter((c) => c.name === group)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}
