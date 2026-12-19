import type { ClaimsDocSlug } from "./claims-docs-slugs.ts"; // the extension lets scripts/build-claims-docs.mjs import this under plain Node

// OnCo's technical docs, published under /claims/docs on oncobase.io.
//
// scripts/build-claims-docs.mjs renders each one from OnCo at the pinned commit into
// public/claims-docs/<slug>.html (fetched by ClaimsDocsPage) and a markdown twin at
// public/claims-docs-<slug>.md. Only these titles reach the server, for the page metadata.

/** The OnCo commit the docs are pinned to, and the commit their counts were measured at. */
export const claimsDocsPin = { commit: "36f4e04d4", measuredAt: "056486323" } as const;

export { claimsDocSlugs, type ClaimsDocSlug } from "./claims-docs-slugs.ts";

export const claimsDocs: readonly { slug: ClaimsDocSlug; source: string; title: string; summary: string }[] = [
  { slug: "architecture", source: "docs/ARCHITECTURE.md", title: "OnCo architecture",
    summary: "The map: sources, ingestion, the argument graph, the reasoning kernel, the decision compiler and the surfaces that read them, with the measured size of each part." },
  { slug: "ingestion", source: "docs/INGESTION.md", title: "Ingestion",
    summary: "How a published paper becomes result rows with their source spans: pools, the ledger, the span verifier, the archive and the yield audit." },
  { slug: "argument-graph", source: "docs/REASONING.md", title: "The argument graph",
    summary: "The records that connect a reported result to a claim and a decision option: bindings, cohorts, evidence lines, typed assumptions, defeaters and decision models." },
  { slug: "kernel", source: "docs/KERNEL.md", title: "The reasoning kernel",
    summary: "The deterministic program that reads the graph: applicability gaps, doubts, certainty grades, three-valued eligibility, head-to-head comparison and safety gates." },
  { slug: "compiler", source: "docs/COMPILER.md", title: "The decision compiler",
    summary: "How a decision model becomes an interactive decision aid whose cards quote their sources, and what makes a compile fail." },
  { slug: "explorer", source: "docs/convex/EXPLORER.md", title: "How the Explorer reads Convex",
    summary: "The Explorer's public Convex queries, the limit on each, what its totals count and the tests that keep the client isolated." },
  { slug: "evals", source: "docs/evals/README.md", title: "Evaluation registry",
    summary: "Every evaluation command, its fixture, the floor it enforces and what it misses. Floors only rise." },
];

export const claimsDocPath = (slug: ClaimsDocSlug) => `/claims/docs/${slug}`;
