import { matchConfiguredRedirect, type RedirectEntry } from "../src/configured-redirects.ts";

// Old URLs of pages Diana's vault moved, from its Git history (public research,
// education, wiki and provider paths only; see redirects-history.json). The
// table is ~170 KB, so it loads on first use instead of at server startup and
// never ships to the reader. A moved page's old document stays published, so
// these apply before the page lookup, like the curated redirects.
// Regenerate: `oncobase links --site diana --emit-redirects <file>`, then drop
// personal paths (emails, diagnostics, meeting notes, logs, ...).

type Lookup = (pathname: string) => RedirectEntry | null;
let lookup: Promise<Lookup> | null = null;

function loadLookup(): Promise<Lookup> {
  lookup ??= import("../redirects-history.json").then(({ default: entries }) => {
    const exact = new Map<string, RedirectEntry>();
    const patterns: RedirectEntry[] = [];
    for (const entry of entries as RedirectEntry[]) {
      if (entry.source.includes(":path*")) patterns.push(entry);
      else if (!exact.has(entry.source)) exact.set(entry.source, entry);
    }
    return (pathname: string) => {
      const hit = exact.get(pathname);
      if (hit) return hit;
      for (const entry of patterns) {
        const destination = matchConfiguredRedirect(pathname, entry);
        if (destination) return { ...entry, destination };
      }
      return null;
    };
  }).catch((error) => {
    lookup = null;
    throw error;
  });
  return lookup;
}

export async function historyRedirectResponse(request: Request, siteSlug = "diana") {
  if (siteSlug !== "diana" || (request.method !== "GET" && request.method !== "HEAD")) return null;
  const url = new URL(request.url);
  if (url.pathname.startsWith("/api/") || url.pathname === "/") return null;
  const entry = (await loadLookup())(url.pathname);
  if (!entry) return null;
  const target = new URL(entry.destination, request.url);
  target.search = url.search;
  return Response.redirect(target, entry.permanent ? 308 : 307);
}
