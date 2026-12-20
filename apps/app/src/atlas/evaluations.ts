import inputsUrl from "./trace-inputs.json?url";
import { createContext, useSyncExternalStore, useCallback } from "react";
import cases from "./cases.json";
import { searchIndex, type Label } from "./atlasData";

// The Explorer's case mappings are orientation aids, not audited tool targets.
export const scenarios = cases;
export type Scenario = (typeof cases)[number];
export type Step = {
  index: number;
  resultBytes?: number;
  tool: string;
  readIds: string[];
  target?: { claimId?: string; modelId?: string; [name: string]: unknown };
  isError?: boolean;
  blocked?: boolean;
};
export type Arm = {
  arm: string;
  result: string;
  grade?: {
    overallPass: boolean;
    answerPass: boolean;
    citationPass: boolean;
    traps: string[];
    missingReferences: string[];
    missingCaveats: string[];
    missingFigures: string[];
  };
  telemetry: { toolSteps: Step[]; readIds: string[] };
};
type Report = {
  revision: string;
  caseDetail: { id: string; question: string; arms: Arm[] };
};
export const ReadContext = createContext<Set<string>>(new Set());
const reports = new Map<string, Promise<Report>>();
async function inspect(c: Scenario): Promise<Report> {
  const r = await fetch("https://expert-gazelle-103.convex.cloud/api/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: "evalInspect:runResults",
      args: { key: c.key, caseId: c.id },
    }),
    signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw Error("Cannot load run");
  const { value } = await r.json();
  if (value?.caseDetail?.id !== c.id) throw Error("Missing case");
  const arm = value.caseDetail.arms.find((a: Arm) => a.arm === "guided-graph");
  if (arm && c.key === cases[0].key) {
    const inputs = await fetch(inputsUrl)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    if (inputs?.key === c.key && inputs.revision === value.revision) {
      for (const step of arm.telemetry.toolSteps) {
        const record = inputs.calls[c.id]?.[step.index - 1];
        if (record && record[0] === step.tool && record[1] === step.resultBytes)
          step.target = { ...record[2], ...step.target };
      }
    }
  }
  return value;
}
function read(c: Scenario) {
  let ready = reports.get(c.id);
  if (!ready) {
    ready = inspect(c);
    reports.set(c.id, ready);
    ready.catch(() => reports.delete(c.id));
  }
  return ready;
}
let lookup: Promise<Map<string, Label>> | undefined;
function references() {
  return (lookup ??= searchIndex()
    .then((items) => {
      const labels = new Map<string, Label>();
      for (const item of items) {
        if (item.type === "claim" || item.type === "decision")
          labels.set(item.key, item);
        if (item.type !== "paper" && item.type !== "trial") continue;
        for (const field of item.detail?.split(" · ") || [])
          if (/^(?:NCT)?\d{5,}$/.test(field)) labels.set(field, item);
      }
      return labels;
    })
    .catch((e) => {
      lookup = undefined;
      throw e;
    }));
}
type Archive = {
  archive?: Report;
  labels?: Map<string, Label>;
  failed?: boolean;
};
const snapshots = new Map<string, Archive>();
const listeners = new Set<() => void>();
function publish(id: string, snapshot: Archive) {
  snapshots.set(id, snapshot);
  listeners.forEach((notify) => notify());
}
function load(scenario: Scenario) {
  if (snapshots.has(scenario.id)) return;
  publish(scenario.id, {});
  Promise.all([read(scenario), references()]).then(
    ([archive, labels]) => publish(scenario.id, { archive, labels }),
    () => publish(scenario.id, { failed: true }),
  );
}
export function useEvaluation(params: URLSearchParams) {
  const scenario = scenarios.find((c) => c.id === params.get("case"));
  const subscribe = useCallback(
    (notify: () => void) => {
      if (scenario) load(scenario);
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    [scenario],
  );
  const snapshot = useSyncExternalStore(subscribe, () =>
    scenario ? snapshots.get(scenario.id) : undefined,
  );
  const { archive, labels, failed } = snapshot ?? {};
  const arm = archive?.caseDetail.arms.find((a) => a.arm === "guided-graph");
  return {
    scenario,
    archive,
    arm,
    labels,
    failed,
    retry: () => {
      if (scenario) {
        snapshots.delete(scenario.id);
        load(scenario);
      }
    },
  };
}
