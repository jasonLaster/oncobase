import type { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api.js";
import { getSessionUser } from "../reader-access";
import { boundedJson } from "../reader-telemetry";
import { PRIVATE_FILE_DENIAL_HEADERS } from "./files";

export async function handlePdfAccessRequest(request: Request, client: ConvexHttpClient, siteSlug: string) {
  const headers = PRIVATE_FILE_DENIAL_HEADERS;
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  }
  if (request.headers.get("origin") !== new URL(request.url).origin) {
    return new Response(null, { status: 403, headers });
  }
  const user = await getSessionUser(request, client, siteSlug);
  if (!user) return new Response(null, { status: 401, headers });

  const body = await boundedJson(request, 8192).catch(() => null) as { path?: unknown } | null;
  const path = body?.path;
  if (typeof path !== "string" || path.length > 1024 || !/\.pdf$/i.test(path) ||
      /[\\\u0000-\u001f\u007f]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) {
    return Response.json({ error: "Invalid PDF path" }, { status: 400, headers });
  }

  // A request records the link the reader supplied. Its response reveals no file metadata.
  const saved = await client.mutation(api.access.requestPdfAccess, { siteSlug, userId: user._id, path });
  return new Response(null, { status: saved ? 204 : 401, headers });
}
