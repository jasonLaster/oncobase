import { claimsDocSlugs } from "./claims-docs-slugs";
import { isEducationPathname } from "./education-access";
import { isEducationHubPathname } from "./education-routes";
import type { SiteKind } from "./site-host";

/** `X-Wiki-Reader-Access` when the server answers "/" with the landing page. */
export const LANDING_READER_ACCESS = "landing";

/** The server showed this signed-out visitor the landing page at "/". */
export function landingResponse(): boolean {
  return document.querySelector<HTMLMetaElement>('meta[name="wiki-reader-access"]')?.content === LANDING_READER_ACCESS;
}

export type RootRoute =
  | "share"
  | "password"
  | "education"
  | "login"
  | "sign-in"
  | "oncobase-home"
  | "features"
  | "claims"
  | "claims-guide"
  | "claims-decisions"
  | "atlas"
  | "claims-workbench"
  | "claims-explorer"
  | "claims-reasoning"
  | "claims-quality"
  | "claims-ingestion"
  | "claims-docs"
  | "design-guide"
  | "compare"
  | "not-found"
  | "terms"
  | "pathology"
  | "pdf"
  | "dicom"
  | "reader";

/** The marketing site (oncobase.io) has no reader, wiki, or sign-in. */
export function marketingRouteFor(pathname: string): RootRoute {
  if (pathname === "/") return "oncobase-home";
  if (pathname === "/features") return "features";
  if (pathname === "/claims") return "claims";
  if (pathname === "/claims/how-it-works") return "claims-guide";
  if (pathname === "/claims/decisions") return "claims-decisions";
  if (pathname === "/claims/workbench/v2") return "atlas";
  if (pathname === "/claims/workbench") return "claims-workbench";
  if (pathname === "/claims/explorer") return "claims-explorer";
  if (pathname === "/claims/reasoning") return "claims-reasoning";
  if (pathname === "/claims/quality") return "claims-quality";
  if (pathname === "/claims/ingestion") return "claims-ingestion";
  if (pathname === "/claims/docs" || claimsDocSlugs.some(slug => pathname === `/claims/docs/${slug}`)) return "claims-docs";
  if (pathname === "/design-guide") return "design-guide";
  if (pathname === "/compare") return "compare";
  return "not-found";
}

/** Which top-level app a pathname renders. Only "reader" needs a wiki session or database. */
export function rootRouteFor(
  pathname: string,
  educationOnly: boolean,
  landing = false,
  site: SiteKind = "diana",
): RootRoute {
  if (site === "oncobase") return marketingRouteFor(pathname);
  if (pathname === "/share") return "share";
  if (landing && pathname === "/") return "login";
  if (educationOnly && !isEducationPathname(pathname) && !isEducationHubPathname(pathname) &&
    !["/search", "/login", "/sign-in", "/terms-and-conditions"].includes(pathname)) return "password";
  if (isEducationHubPathname(pathname)) return "education";
  if (pathname === "/login") return "login";
  if (pathname === "/sign-in") return "sign-in";
  if (pathname === "/terms-and-conditions") return "terms";
  if (pathname === "/tools/pathology-viewer") return "pathology";
  if (pathname === "/tools/pdf-viewer") return "pdf";
  if (pathname === "/tools/dicom-viewer" || pathname === "/tools/dicom-compare") return "dicom";
  return "reader";
}

/** Which site the server answered with: it marks marketing responses, and the dev server mirrors that. */
export function siteResponse(): SiteKind {
  return document.querySelector<HTMLMetaElement>('meta[name="wiki-site"]')?.content === "oncobase" ? "oncobase" : "diana";
}
