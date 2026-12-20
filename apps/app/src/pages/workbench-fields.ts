import { readable } from "./workbench-labels";
export type Fields = Record<string, unknown>;
export const fields = (v: unknown): Fields => (v && typeof v === "object" ? (v as Fields) : {});
export const text = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
export const list = (v: unknown) => (Array.isArray(v) ? v.map(fields) : []);

export function decisionOptions(data: unknown) {
  return list(fields(data).options)
    .map((o) => ({
      id: text(o.id),
      name: text(o.label) || readable(text(o.id)),
      groups: [
        ["For", o.argumentsFor],
        ["Against", o.argumentsAgainst],
        ["Uncertain", o.uncertainties],
      ].map(([label, items]) => ({
        label: String(label),
        items: Array.isArray(items)
          ? items
              .map((item) => ({
                id: text(fields(item).claim) || text(item),
                summary: text(fields(item).summary),
              }))
              .filter((a) => a.id)
          : [],
      })),
    }))
    .filter((o) => o.name);
}
