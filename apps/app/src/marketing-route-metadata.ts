import { claimsDocs, type ClaimsDocSlug } from "./claims-docs-routes";
// Share cards and titles for oncobase.io's pages. They live apart from special-route-metadata.ts so the
// reader's HTML handler, which imports that module at startup, never loads them; the marketing handler
// is a lazy import (server/app-shell.ts).
import type { SpecialRouteMetadata } from "./special-route-metadata";

const ONCOBASE_HOME_DESCRIPTION =
  "Oncobase is an open-source knowledge base for taking control of your care: a private, searchable site for the notes, papers, scans, and results around a diagnosis, with AI search, roles, inline redaction, and clinical viewers. Free, MIT licensed, and made to be run by you or your agent.";

/** What a shared link to oncobase.io shows in chats and social apps. */
export function oncobaseHomeRouteMetadata(): SpecialRouteMetadata {
  return {
    description: ONCOBASE_HOME_DESCRIPTION,
    openGraphDescription: ONCOBASE_HOME_DESCRIPTION,
    openGraphImage: "/oncobase-og.jpg",
    openGraphTitle: "Oncobase: take control of your care",
    openGraphType: "website",
    title: "Oncobase — an open-source knowledge base for taking control of your care",
    twitterDescription: ONCOBASE_HOME_DESCRIPTION,
    twitterTitle: "Oncobase: take control of your care",
  };
}

export function designGuideMetadata(): SpecialRouteMetadata {
  const title = "Oncobase design guide";
  const description = "Live examples of the typography, colors, writing and interactions shared by Oncobase and Diana TNBC.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsRouteMetadata(guide = false): SpecialRouteMetadata {
  const title = guide ? "Inside the Claims engine | Oncobase" : "Claims engine | Oncobase";
  const description = guide
    ? "Explore the data model, validation rules and impact analysis behind a clinical claim in OnCo’s argument graph."
    : "How OnCo’s Claims engine models treatment evidence when no trial matches your situation: one real case, what has been built and three worked examples.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsDecisionsRouteMetadata(): SpecialRouteMetadata {
  const title = "Where the claims meet your options | Oncobase";
  const description = "Answer a real OnCo decision aid in your browser: see which options apply, which do not and which wait on a missing result, with the safety checks, local guidance and questions for your team.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsWorkbenchRouteMetadata(): SpecialRouteMetadata {
  const title = "Evidence workbench | Oncobase";
  const description = "Trace CREATE-X and PACIFIC from paper excerpts through claims and reasoning rules to compiled decision aids.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsExplorerRouteMetadata(): SpecialRouteMetadata {
  const title = "The evidence under every claim | Oncobase";
  const description =
    "What OnCo has read so far: 4,348 published papers, the 6,942 trials they report, and the drugs, cancers and targets they name, with 69,584 results that each keep the sentence they came from.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsReasoningRouteMetadata(): SpecialRouteMetadata {
  const title = "Translating trials to your situation | Oncobase";
  const description = "How OnCo carries the closest trials over to your situation: who was studied, which outcome was measured, and each typed assumption, with real records.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsQualityRouteMetadata(): SpecialRouteMetadata {
  const title = "Evals: how OnCo checks its claims | Oncobase";
  const description = "Why OnCo tests every change against questions with hand-checked answers, the latest result of each eval with its run, and three mistakes the checks caught.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

/** /claims/docs and /claims/docs/<slug>. Only the docs' titles and summaries reach this module, never their text. */
export function claimsDocsRouteMetadata(slug?: ClaimsDocSlug): SpecialRouteMetadata {
  const doc = claimsDocs.find(d => d.slug === slug);
  const title = doc ? `${doc.title} · Claims engine docs | Oncobase` : "Claims engine docs | Oncobase";
  const description = doc?.summary ?? "OnCo's technical documentation: architecture, ingestion, the argument graph, the reasoning kernel, the decision compiler, the Explorer and the evaluation registry.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsIngestionRouteMetadata(): SpecialRouteMetadata {
  const title = "From a paper to a verified result | Oncobase";
  const description = "How OnCo reads a published paper in full and stores every result with who was studied, what was measured and the sentence it came from, checked by a separate verifier.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

const FEATURES_DESCRIPTION =
  "Everything Oncobase can do: a searchable reader with an outline and file palette, smart tables, an AI chat and semantic search over your own records, role-based privacy with inline redaction, clinical viewers, and an open-source publishing pipeline built for people and agents.";

/** What a shared link to the features page shows in chats and social apps. */
export function featuresRouteMetadata(): SpecialRouteMetadata {
  return {
    description: FEATURES_DESCRIPTION,
    openGraphDescription: FEATURES_DESCRIPTION,
    openGraphImage: "/oncobase-og.jpg",
    openGraphTitle: "Everything Oncobase can do",
    openGraphType: "website",
    title: "Oncobase features — open-source tools for taking control of your care",
    twitterDescription: FEATURES_DESCRIPTION,
    twitterTitle: "Everything Oncobase can do",
  };
}

const COMPARE_DESCRIPTION =
  "An honest comparison of Oncobase with Notion, Obsidian, Yuga Bio, Citizen Health, Mere Medical, and Medplum: which to use for your family, and what you can reuse if you’re building your own.";

/** What a shared link to the comparison page shows in chats and social apps. */
export function compareRouteMetadata(): SpecialRouteMetadata {
  return {
    description: COMPARE_DESCRIPTION,
    openGraphDescription: COMPARE_DESCRIPTION,
    openGraphImage: "/oncobase-og.jpg",
    openGraphTitle: "How Oncobase compares",
    openGraphType: "website",
    title: "How Oncobase compares with Notion, Obsidian, and other health tools",
    twitterDescription: COMPARE_DESCRIPTION,
    twitterTitle: "How Oncobase compares",
  };
}
