// Page history for the reader: GET ?slug= lists a page's versions, and
// GET ?slug=&id= returns one past version. Diana history requires an admin
// except for public lessons without live redactions. Otherwise access mirrors
// /api/page-copy: public pages answer from the public scope, restricted ones
// need a session that may read the slug. The Convex queries add the version
// rule (a restricted version stays hidden while the live page is public).
import type { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api.js";
import type { Id } from "../../convex/_generated/dataModel.js";
import { isAdminSessionUser } from "../admin-auth";
import { isEducationSlug, isPublicEducationPage } from "../education-access";
import { applyPiiRedactions } from "@oncobase/wiki-content/pii";
import { DEFAULT_SITE_SLUG, getSessionUser, getPiiPatterns, withSiteSlug } from "../reader-access";

const PUBLIC_HEADERS = {
  "Cache-Control": "public, max-age=60, s-maxage=60, stale-while-revalidate=300",
  Vary: "Accept, Host",
  "X-Wiki-Cache-Scope": "public",
};
const SESSION_HEADERS = {
  "Cache-Control": "private, no-store",
  Vary: "Accept, Cookie, Host",
  "X-Wiki-Cache-Scope": "session",
};

function validSlug(slug: string) {
  return Boolean(slug) && !slug.startsWith("/") && !slug.split("/").some(part => part === "..");
}

const notFound = () => Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "private, no-store" } });

export async function handlePageVersionsRequest(request: Request, client: ConvexHttpClient, siteSlug: string, educationOnly = false) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method not allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const url = new URL(request.url);
  const slug = url.searchParams.get("slug") ?? "";
  const versionId = url.searchParams.get("id");
  if (!validSlug(slug) || (versionId !== null && !/^[a-z0-9]{1,64}$/i.test(versionId))) {
    return new Response("Invalid request", { status: 400 });
  }

  const args = (userId?: Id<"users">) => withSiteSlug(siteSlug, userId ? { slug, userId } : { slug });
  const read = (userId?: Id<"users">) => versionId
    ? client.query(api.documents.getVersion, { ...args(userId), versionId })
    : client.query(api.documents.listVersions, args(userId));

  // Public registration alone cannot confer access to pre-redaction history.
  const adminOnly = siteSlug === DEFAULT_SITE_SLUG && !isEducationSlug(slug);
  const admin = adminOnly ? await getSessionUser(request, client, siteSlug) : null;
  if (adminOnly && (educationOnly || !admin || !(await isAdminSessionUser(client, siteSlug, admin)))) return notFound();
  let result = await read(admin?._id);
  let headers = adminOnly ? SESSION_HEADERS : PUBLIC_HEADERS;
  if (educationOnly && !isPublicEducationPage(result)) return notFound();
  if (!result && !adminOnly) {
    const user = await getSessionUser(request, client, siteSlug);
    if (!user || (siteSlug === DEFAULT_SITE_SLUG && !(await isAdminSessionUser(client, siteSlug, user)))) return notFound();
    result = await read(user._id);
    headers = SESSION_HEADERS;
  }
  if (!result) return notFound();

  const patterns = await getPiiPatterns(client, siteSlug);
  const redact = (text: string) => applyPiiRedactions(text, { patterns });
  const metadata = <T extends { title: string; commitMessage?: string }>(version: T) => ({
    ...version, title: redact(version.title),
    ...(version.commitMessage ? { commitMessage: redact(version.commitMessage) } : {}),
  });
  if ("content" in result) {
    return Response.json({
      ...metadata(result), content: redact(result.content), tags: result.tags.map(redact),
    }, { headers });
  }
  return Response.json({ ...result, current: metadata(result.current), versions: result.versions.map(metadata) }, { headers });
}
