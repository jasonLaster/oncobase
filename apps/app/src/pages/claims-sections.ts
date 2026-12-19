// The Claims pages on oncobase.io, in reading order. Every Claims page renders
// ClaimsSectionNav from this list, so adding a page means adding one row here.
export const claimsSections = [
  { path: "/claims", label: "Overview" },
  { path: "/claims/ingestion", label: "Ingestion" },
  { path: "/claims/reasoning", label: "Reasoning" },
  { path: "/claims/decisions", label: "Decisions" },
  { path: "/claims/explorer", label: "Evidence" },
  { path: "/claims/workbench", label: "Workbench" },
  { path: "/claims/quality", label: "Evals" },
  { path: "/claims/how-it-works", label: "How it works" },
  { path: "/claims/docs", label: "Docs" },
] as const;

export type ClaimsSectionPath = (typeof claimsSections)[number]["path"];
