import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { isOncobaseHost, siteOrigin } from "../src/site-host";
import {
  claimsDecisionsRouteMetadata,
  claimsExplorerRouteMetadata,
  claimsReasoningRouteMetadata,
  claimsQualityRouteMetadata,
  claimsIngestionRouteMetadata,
  claimsRouteMetadata,
  designGuideMetadata,
  featuresRouteMetadata,
  oncobaseHomeRouteMetadata,
  type SpecialRouteMetadata,
} from "../src/special-route-metadata";
import { injectHeadMetadata } from "./html-head";
import { safeStaticPath, staticHeaders } from "./static-files";

/**
 * oncobase.io is the Oncobase marketing site: home, features (with the comparison), claims and design guides, with no wiki, no
 * sign-in, and no API. It shares a deployment with Diana's knowledge base and answers by host, so
 * this handler runs before the password gate, the reader session, and the database are involved.
 */
const PAGES: Record<string, () => SpecialRouteMetadata> = {
  "/": oncobaseHomeRouteMetadata,
  "/features": featuresRouteMetadata,
  "/claims": () => claimsRouteMetadata(),
  "/claims/how-it-works": () => claimsRouteMetadata(true),
  "/claims/decisions": claimsDecisionsRouteMetadata,
  "/claims/explorer": claimsExplorerRouteMetadata,
  "/claims/reasoning": claimsReasoningRouteMetadata,
  "/claims/quality": claimsQualityRouteMetadata,
  "/claims/ingestion": claimsIngestionRouteMetadata,
  "/design-guide": designGuideMetadata,
};

/** Pages folded into another page on this site. */
const FOLDED: Record<string, string> = { "/compare": "/features#compare" };

export { isMarketingRequest, requestHost } from "./marketing-host";

const MOVED_PATHS = new Set(["/features", "/compare", "/features.md", "/compare.md"]);

/** On Diana's site, the Oncobase pages (and their markdown twins) that used to live there now live on oncobase.io. */
export function movedToMarketingSite(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const url = new URL(request.url);
  if (!MOVED_PATHS.has(url.pathname)) return null;
  const origin = siteOrigin("oncobase", { protocol: url.protocol, hostname: url.hostname, port: url.port });
  return new Response(null, {
    status: 301,
    headers: {
      // Short cache so the move can be reversed quickly.
      "Cache-Control": "public, max-age=300",
      Location: `${origin}${url.pathname}${url.search}`,
      Vary: "Host",
    },
  });
}

const text = (body: string, init: ResponseInit & { headers?: Record<string, string> } = {}) =>
  new Response(body, {
    ...init,
    headers: { "Content-Type": "text/plain; charset=utf-8", Vary: "Host", ...init.headers },
  });

export async function handleMarketingRequest(
  request: Request,
  { distDir, indexHtml }: { distDir: string; indexHtml?: string },
): Promise<Response> {
  const url = new URL(request.url);

  // Password-gated Healthier trial preview at oncobase.io/trial (lazy-loaded so it adds 0 bytes to hot startup).
  if (
    url.pathname === "/trial" ||
    url.pathname.startsWith("/trial/") ||
    url.pathname === "/trial-v1" ||
    url.pathname.startsWith("/trial-v1/")
  ) {
    const { handleHealthierTrialRequest } = await import("./healthier-trial");
    return handleHealthierTrialRequest(request);
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", Vary: "Host" } });
  }

  if (url.pathname === "/robots.txt") {
    return text(`User-agent: *\nAllow: /\nSitemap: ${url.origin}/sitemap.xml\n`, {
      headers: { "Cache-Control": "public, max-age=3600" },
    });
  }
  if (url.pathname === "/sitemap.xml") {
    const urls = Object.keys(PAGES).map((page) => `  <url><loc>${url.origin}${page === "/" ? "/" : page}</loc></url>`);
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`,
      { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600", Vary: "Host" } },
    );
  }
  const folded = FOLDED[url.pathname];
  if (folded) {
    return new Response(null, {
      status: 301,
      headers: { "Cache-Control": "public, max-age=300", Location: `${url.origin}${folded}`, Vary: "Host" },
    });
  }
  // There is no API here: no wiki, no sign-in, no telemetry.
  if (url.pathname.startsWith("/api/")) return text("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

  const page = PAGES[url.pathname];
  if (page) {
    const indexPath = path.join(distDir, "index.html");
    const html = indexHtml ?? (await readFile(indexPath, "utf8"));
    const metadata = page();
    const withHead = injectHeadMetadata(html, {
      ...metadata,
      openGraphImage: new URL(metadata.openGraphImage!, request.url).toString(),
      canonicalUrl: `${url.origin}${url.pathname}`,
      noIndex: false,
    });
    // The <html> stamp lets the inline preload script skip the reader on preview aliases too.
    const body = withHead.replace(/<html(?=[\s>])/, '<html data-wiki-site="oncobase"').replace(
      "</head>",
      '<meta name="wiki-site" content="oncobase" /><meta name="wiki-reader-account" content="public" /><meta name="wiki-reader-access" content="public" /></head>',
    );
    return new Response(body, {
      headers: { ...staticHeaders(indexPath), "Cache-Control": "public, max-age=0, must-revalidate", Vary: "Host" },
    });
  }

  // Built files (scripts, styles, images, and the markdown and text files for agents).
  const filePath = safeStaticPath(distDir, url.pathname);
  if (filePath === null) return text("Bad request", { status: 400 });
  if (path.basename(filePath) !== "index.html" && existsSync(filePath) && statSync(filePath).isFile()) {
    return new Response(await readFile(filePath), { headers: { ...staticHeaders(filePath), Vary: "Host" } });
  }
  return text("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
}
