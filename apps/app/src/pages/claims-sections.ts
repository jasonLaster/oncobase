// The Claims pages on oncobase.io, in reading order. Every Claims page renders
// ClaimsSectionNav from this list, so adding a page means adding one row here.
export const claimsSections = [
  { path: "/claims", label: "Overview" },
  { path: "/claims/ingestion", label: "Ingestion" },
  { path: "/claims/reasoning", label: "Reasoning" },
  { path: "/claims/decisions", label: "Decisions" },
  { path: "/claims/explorer", label: "Explorer" },
  { path: "/claims/quality", label: "Quality" },
  { path: "/claims/how-it-works", label: "How it works" },
] as const;

export type ClaimsSectionPath = (typeof claimsSections)[number]["path"];
