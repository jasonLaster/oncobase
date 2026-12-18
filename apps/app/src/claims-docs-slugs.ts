// The route slugs of OnCo's docs under /claims/docs. The eager router imports only this file;
// the titles and summaries live in claims-docs-routes.ts, which only lazy pages and the server read.
export const claimsDocSlugs = ["architecture", "argument-graph", "kernel", "compiler", "ingestion", "explorer", "evals"] as const;
export type ClaimsDocSlug = (typeof claimsDocSlugs)[number];
