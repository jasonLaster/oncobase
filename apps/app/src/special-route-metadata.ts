export type SpecialRouteMetadata = {
  description: string;
  openGraphDescription: string;
  /** Public path; servers make it absolute for link previews. */
  openGraphImage?: string;
  openGraphTitle: string;
  openGraphType: "website";
  title: string;
  twitterDescription: string;
  twitterTitle: string;
};

export const LANDING_TITLE = "Diana TNBC Knowledge Base";
export const SIGN_IN_TITLE = `Sign in — ${LANDING_TITLE}`;
const LANDING_DESCRIPTION =
  "Diana’s records, scans, and research in one knowledge base, so everyone helping with her triple-negative breast cancer care can work from the same page.";

/** What a shared link to the landing page shows in chats and social apps. */
export function landingRouteMetadata(): SpecialRouteMetadata {
  return {
    description: LANDING_DESCRIPTION,
    openGraphDescription: LANDING_DESCRIPTION,
    openGraphImage: "/landing/og-image.jpg",
    openGraphTitle: "It takes a village",
    openGraphType: "website",
    title: LANDING_TITLE,
    twitterDescription: LANDING_DESCRIPTION,
    twitterTitle: "It takes a village",
  };
}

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
  const title = "From evidence to a care conversation | Oncobase";
  const description = "Answer a real OnCo decision aid's questions in your browser and see which options apply, which are ineligible and which turn on a missing result, then the safety checks, local guidance and questions for your team.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsExplorerRouteMetadata(): SpecialRouteMetadata {
  const title = "OnCo Explorer | Oncobase";
  const description =
    "Search OnCo’s claims in plain words, read each number in its source passage, cite a hashed edition, and see the research board, evaluations and the move to Convex.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsReasoningRouteMetadata(): SpecialRouteMetadata {
  const title = "Reasoning on imperfect evidence | Oncobase";
  const description = "How OnCo’s Claims engine reasons when no trial matches your situation: claim kinds, typed transfer assumptions, certainty, composed estimates and impact tracing, with real records.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsQualityRouteMetadata(): SpecialRouteMetadata {
  const title = "How OnCo checks its claims | Oncobase";
  const description = "Real mistakes OnCo's checks caught, its eval results with run ids, the gates that block a release, and what checking costs.";
  return {
    title, description, openGraphTitle: title, openGraphDescription: description,
    openGraphImage: "/oncobase-og.jpg", openGraphType: "website",
    twitterTitle: title, twitterDescription: description,
  };
}

export function claimsIngestionRouteMetadata(): SpecialRouteMetadata {
  const title = "From a paper to a verified result | Oncobase";
  const description = "Follow one published paper through OnCo’s ingestion pipeline: selection, reading, extraction, quote verification, audit and the cost ledger.";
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

type RouteDefinition = {
  description?: string;
  openGraphTitle?: string;
  routeTitle: string;
};

function routeDefinition(pathname: string): RouteDefinition | null {
  if (pathname === "/terms-and-conditions") {
    return {
      routeTitle: "Terms and Conditions",
      description: "Terms and conditions for the Diana TNBC Knowledge Base.",
      openGraphTitle: "Terms and Conditions",
    };
  }
  if (pathname === "/comments") {
    return {
      routeTitle: "Comments",
      description: "Recent comments and discussions",
      openGraphTitle: "Comments",
    };
  }
  if (pathname === "/chat" || pathname.startsWith("/chat/")) {
    return {
      routeTitle: "Chat",
      description: "Ask questions about TNBC research and treatment",
      openGraphTitle: "Chat",
    };
  }
  if (pathname === "/diagnostics") {
    return { routeTitle: "Diagnostics" };
  }
  if (pathname === "/diagnostics/imaging") {
    return { routeTitle: "Diagnostic Imaging" };
  }
  if (pathname === "/diagnostics/cellularity") {
    return { routeTitle: "Tumor-Bed Cellularity" };
  }
  if (pathname === "/tools") {
    return { routeTitle: "Tools", description: "Interactive tools: who each is for, what it shows and the question it answers." };
  }
  if (pathname === "/tools/single-cell") {
    return { routeTitle: "Single-Cell Viewer" };
  }
  if (pathname === "/tools/dicom-viewer") {
    return { routeTitle: "DICOM Viewer" };
  }
  if (pathname === "/tools/pathology-viewer") {
    return { routeTitle: "Pathology Slide Viewer" };
  }
  if (pathname === "/tools/pdf-viewer") return { routeTitle: "PDF Viewer" };
  if (pathname === "/tools/dicom-compare") {
    return { routeTitle: "DICOM Comparison" };
  }
  if (pathname === "/tools/medical-deduction") {
    return { routeTitle: "Medical Expense Deduction Calculator" };
  }
  if (pathname === "/admin/pages" || pathname === "/admin/access") {
    return { routeTitle: "Admin Pages" };
  }
  if (pathname === "/admin/users" || pathname === "/access") {
    return { routeTitle: "Admin Users" };
  }
  if (pathname === "/admin/roles") {
    return { routeTitle: "Admin Roles" };
  }
  if (pathname === "/admin") {
    return { routeTitle: "Admin" };
  }
  return null;
}

export function specialRouteMetadata({
  defaultDescription,
  pathname,
  siteName,
}: {
  defaultDescription: string;
  pathname: string;
  siteName: string;
}): SpecialRouteMetadata | null {
  if (pathname === "/login") return landingRouteMetadata();
  if (pathname === "/sign-in") {
    return { ...landingRouteMetadata(), title: SIGN_IN_TITLE };
  }
  const definition = routeDefinition(pathname);
  if (!definition) return null;

  const description = definition.description ?? defaultDescription;
  return {
    description,
    openGraphDescription: definition.description ?? defaultDescription,
    openGraphTitle: definition.openGraphTitle ?? siteName,
    openGraphType: "website",
    title: `${definition.routeTitle} — ${siteName}`,
    twitterDescription: defaultDescription,
    twitterTitle: siteName,
  };
}
