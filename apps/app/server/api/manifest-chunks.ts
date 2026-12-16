// W1 (format v3) chunk routes. Chunks are content-addressed, public-scope
// manifest rows; the handlers live in @oncobase/wiki-content/server beside
// the manifest response they belong to.
import { createWikiManifestChunkResponse, createWikiManifestChunksResponse } from "@oncobase/wiki-content/server";
import type { ApiRouteRequest } from "../api-routes";
import { traceBackendAttributes } from "../backend-tracing";

export const MANIFEST_CHUNK_PREFIX = "/api/wiki/manifest/chunk/";

function methodNotAllowed() {
  return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "private, no-store" } });
}

/** `GET /api/wiki/manifest/chunk/<hash>` */
export function handleManifestChunk({ request, pathname, wiki }: ApiRouteRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed();
  // The path names a hash; tracing records only the fixed route family.
  traceBackendAttributes({ "manifest.route": "chunk" });
  return createWikiManifestChunkResponse(request, wiki, pathname.slice(MANIFEST_CHUNK_PREFIX.length));
}

/** `GET /api/wiki/manifest/chunks?ids=h1,h2,…` */
export function handleManifestChunks({ request, wiki }: ApiRouteRequest) {
  if (request.method !== "GET" && request.method !== "HEAD") return methodNotAllowed();
  traceBackendAttributes({ "manifest.route": "chunks" });
  return createWikiManifestChunksResponse(request, wiki);
}
