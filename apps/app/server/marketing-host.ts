import { isOncobaseHost, siteOrigin } from "../src/site-host";

/** Preview aliases that should serve the marketing site, from ONCOBASE_SITE_HOSTS (comma separated). */
function extraHosts() {
  const hosts = (process.env.ONCOBASE_SITE_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  if (process.env.VERCEL_ENV === "preview") {
    for (const h of [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]) {
      if (h) hosts.push(h.trim().toLowerCase());
    }
  }
  return hosts;
}

export function requestHost(request: Request) {
  return request.headers.get("host") ?? new URL(request.url).host;
}

/** Whether this request is for oncobase.io, the marketing site, which has no wiki and no API. */
export function isMarketingRequest(request: Request) {
  return isOncobaseHost(requestHost(request), extraHosts());
}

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
