// API router. Routes, their gate rules and their lazily loaded handlers are
// declared once in ./api-routes; this module owns only the shared preamble
// (education aliases, site resolution, the wiki context and the password
// gate). Keep its static imports small: they load on every cold start.
import { recordRemoteSpan, traceBackendAttributes, traceBackendCache, traceBackendHandler, traceConvexClient, traceBackendPhase } from "./backend-tracing";
import {
  DEFAULT_SITE_SLUG,
  resolveSiteSlug,
  createClient,
  getSessionUser,
} from "./reader-access";
export {
  resolveSiteSlug,
  getRequestPasswordGateConfig,
  isDianaPreviewTestAuth,
  authedCookieName,
  hasValidAuthCookie,
  redactPageContent,
  createClient,
  withSiteSlug,
  getSessionUser,
  canUserAccessSlug
} from "./reader-access";
import { requestFromIncoming, sendWebResponse } from "./http-adapter";
import type { Plugin } from "vite";
import { legacyRedirectResponse } from "./redirects.ts";
import { createManifestBuildRequester } from "./manifest-build-requests";
import { createManifestSnapshotCache, type WikiApiContext, type WikiManifestChunkRecord, type WikiManifestRootRecord } from "@oncobase/wiki-content/server";
import { makeFunctionReference } from "convex/server";
import type { ConvexHttpClient } from "convex/browser";
import { api } from "../convex/_generated/api.js";
import { makePublicWikiSessionIdentity, type WikiSessionIdentity } from "@oncobase/wiki-content";
import { educationDocumentsGateway, educationManifestSubset } from "./education-access";
import { EDUCATION_ACCESS_PARTITION } from "../src/education-access";
import { decorateViteHeaders, enforceApiPasswordGate, privatePasswordGateHeaders, privatizePasswordGatedResponse } from "./api/gate";
import { createAccessAdapter, createDocumentsGateway } from "./api/documents";
import { createManifestArtifactStore } from "./api/manifest-artifacts";
import { EDUCATION_API_ALIASES, matchApiRoute, matchRawApiRoute } from "./api-routes";
// Hot reader routes stay in the startup graph; their table loaders resolve
// to this already-evaluated module.
import "./api/reader";
export { getPasswordGateConfig, isPasswordGateEnabled } from "./api/gate";

const MANIFEST_PRIORITY_SLUGS = [
  "index",
  "wiki/logistics/insurance",
  "wiki/examples/smart-table",
  "sources/people/providers/stanford/telli",
];

export { requestFromIncoming, sendWebResponse } from "./http-adapter";

/** `manifestChunks.currentRoot` (W1 slice A). */
export type ManifestCurrentRoot = { format: 2 | "shadow" | 3; root: WikiManifestRootRecord | null };

/**
 * The v3 manifest functions this server calls, behind one seam so tests can
 * fake them. Named by string: they are slice A's, and the generated API may
 * predate them. Both authenticate like `manifestCache.current` (service JWT).
 */
export type ManifestChunksBackend = {
  /** Null when the deployment does not have the function yet. */
  currentRoot(siteSlug: string): Promise<ManifestCurrentRoot | null>;
  chunks(siteSlug: string, hashes: string[]): Promise<Array<WikiManifestChunkRecord | null>>;
};

export const manifestChunkFunctions = {
  currentRoot: makeFunctionReference<"query", { siteSlug: string }, ManifestCurrentRoot>("manifestChunks:currentRoot"),
  chunks: makeFunctionReference<"query", { siteSlug: string; hashes: string[] }, Array<WikiManifestChunkRecord | null>>("manifestChunks:chunks"),
};

const MISSING_FUNCTION = /Could not find (public )?function/i;

export function convexManifestChunksBackend(client: ConvexHttpClient): ManifestChunksBackend {
  // Convex deploys first (design §6.1), but a missing function must not cost
  // every request a failed call: remember it for a minute, like api/documents.
  let missingUntil = 0;
  return {
    async currentRoot(siteSlug) {
      if (missingUntil > Date.now()) return null;
      try {
        return await client.query(manifestChunkFunctions.currentRoot, { siteSlug });
      } catch (error) {
        if (!MISSING_FUNCTION.test(error instanceof Error ? error.message : String(error))) throw error;
        missingUntil = Date.now() + 60_000;
        return null;
      }
    },
    chunks: (siteSlug, hashes) => client.query(manifestChunkFunctions.chunks, { siteSlug, hashes }),
  };
}

/** A site answered format 2 or "shadow": skip `currentRoot` for this long. The
 * flip to 3 is an operator step taken after this deployment (§6.1 step 5). */
const V2_FORMAT_MEMO_MS = 30_000;

export function createWikiApiHandler(client = createClient(), options: { manifestChunks?: ManifestChunksBackend } = {}) {
  client = traceConvexClient(client);
  const manifestChunks = options.manifestChunks ?? convexManifestChunksBackend(client);
  const v2Until = new Map<string, number>();
  // Per-instance: snapshot bytes are content-addressed, build requests throttled.
  // Chunk lookups are many per request; they are counted on the manifest spans instead.
  const manifestSnapshotCache = createManifestSnapshotCache({ onLookup: (hit, kind) => {
    if (kind !== "chunk") traceBackendCache(kind === "derived" ? "manifest-derived" : "manifest-snapshot", hit);
  } });
  const requestManifestBuild = createManifestBuildRequester();
  const manifestArtifacts = new Map<string, ReturnType<typeof createManifestArtifactStore>>();
  const artifactsFor = (siteSlug: string) => {
    if (!manifestArtifacts.has(siteSlug)) manifestArtifacts.set(siteSlug, createManifestArtifactStore(siteSlug));
    return manifestArtifacts.get(siteSlug);
  };
  return traceBackendHandler(async function handleWikiApiRequest(request: Request): Promise<Response | null> {
    let pathname = new URL(request.url).pathname;
    const rawRoute = matchRawApiRoute(pathname);
    if (rawRoute) return (await rawRoute.load())(request);
    const dedicatedEducation = pathname.startsWith("/api/education/");
    if (dedicatedEducation) {
      const target = EDUCATION_API_ALIASES[pathname];
      const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Host" };
      if (!target) return new Response("Not found", { status: 404, headers });
      if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405, headers: { ...headers, Allow: "GET, HEAD" } });
      const url = new URL(request.url);
      url.pathname = target;
      request = new Request(url, request);
      pathname = target;
    }
    const route = matchApiRoute(pathname);
    if (!route) return null;

    const siteSlug = await resolveSiteSlug(request, client);
    if (!siteSlug) {
      return Response.json(
        { error: "Unknown wiki site" },
        {
          status: 404,
          headers: {
            "Cache-Control": "private, no-store",
            Vary: "Host",
          },
        },
      );
    }
    if (dedicatedEducation && siteSlug !== DEFAULT_SITE_SLUG) return new Response("Not found", { status: 404,
      headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Host" } });
    let passwordGateEnabled = dedicatedEducation;
    let educationOnly = dedicatedEducation;
    const context = {
      siteSlug,
      publicIdentity: undefined as WikiSessionIdentity | undefined,
      documents: createDocumentsGateway(client, siteSlug),
      getSessionUser: (nextRequest: Request) =>
        educationOnly ? Promise.resolve(null) : getSessionUser(nextRequest, client, siteSlug),
      access: createAccessAdapter(client, siteSlug),
      manifestPrioritySlugs: MANIFEST_PRIORITY_SLUGS,
      onManifestFallback: (reason: string) => traceBackendAttributes({ "manifest.fallback_reason": reason }),
      onManifestOverlay: (stats: Parameters<NonNullable<WikiApiContext["onManifestOverlay"]>>[0]) => traceBackendAttributes({
        "manifest.overlay.calls": stats.calls,
        "manifest.overlay.lookups": stats.lookups,
        ...Object.fromEntries((["pages", "assets", "files"] as const).flatMap(list =>
          (["read", "deleted", "denied", "kept"] as const).map(key => [`manifest.overlay.${list}_${key}`, stats[list][key]]))),
      }),
      onManifestPhase: (name: Parameters<NonNullable<WikiApiContext["onManifestPhase"]>>[0], ms: number) => recordRemoteSpan(`manifest.${name}`, Date.now() - ms, ms, { "telemetry.source": "api" }),
      manifestSnapshotCache,
      manifestArtifacts: artifactsFor(siteSlug),
      publicSubset: undefined as WikiApiContext["publicSubset"],
      getManifestSnapshot: process.env.WIKI_PREFETCH_SECRET ? async () => {
        // Authenticated by the service JWT; WIKI_PREFETCH_SECRET only gates the feature.
        const args = { siteSlug };
        const snapshot = await client.query(api.manifestCache.current, args);
        traceBackendAttributes({ "manifest.snapshot_hit": Boolean(snapshot) });
        // The reader is served from the live path either way; never await the build.
        if (!snapshot) { requestManifestBuild(siteSlug, () => client.mutation(api.manifestCache.requestBuild, args, { skipQueue: true })); return null; }
        // Storage is read only on a manifestSnapshotCache miss for this hash.
        return { hash: snapshot.hash, revision: snapshot.revision, read: async () => traceBackendPhase("manifest.snapshot-read", async () => {
          const response = await fetch(snapshot.url, { signal: AbortSignal.timeout(5000) });
          if (!response.ok) throw new Error("Manifest snapshot unavailable");
          // Buffer before responding so a broken storage read can use the live
          // fallback. Storage URLs never leave the server.
          return await response.arrayBuffer();
        }) };
      } : undefined,
      // v3 (W1). Same service-JWT gate as the snapshot above.
      getManifestRoot: process.env.WIKI_PREFETCH_SECRET ? async () => {
        if ((v2Until.get(siteSlug) ?? 0) > Date.now()) return null;
        const current = await manifestChunks.currentRoot(siteSlug);
        if (!current) return null;
        traceBackendAttributes({ "manifest.format": String(current.format), "manifest.root_hit": Boolean(current.root) });
        if (current.format !== 3) { v2Until.set(siteSlug, Date.now() + V2_FORMAT_MEMO_MS); return null; }
        // Format 3 without a root: a publisher holds the site or the build is
        // behind (D7). The v2 path answers, as it does today.
        return current.root;
      } : undefined,
      getManifestChunks: process.env.WIKI_PREFETCH_SECRET ? (hashes: string[]) => manifestChunks.chunks(siteSlug, hashes) : undefined,
      onManifestSpan: (name: Parameters<NonNullable<WikiApiContext["onManifestSpan"]>>[0], ms: number, attributes: Record<string, string | number | boolean>) =>
        recordRemoteSpan(`manifest.${name}`, Date.now() - ms, ms, { ...attributes, "telemetry.source": "api" }),
      decorateHeaders: (headers: HeadersInit) =>
        passwordGateEnabled
          ? privatePasswordGateHeaders(headers)
          : decorateViteHeaders(headers),
      logger: console,
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204 });
    }

    // The session lookup is memoized per request (reader-access), so starting it
    // beside the gate overlaps the two round trips without changing any rule:
    // the handler still awaits it, and a denied gate simply discards it.
    if (!dedicatedEducation && request.method !== "OPTIONS" && new URL(request.url).searchParams.get("scope") === "session") {
      void getSessionUser(request, client, siteSlug).catch(() => undefined);
    }
    const gated = route.gate === "required" || (route.gate === "default-site" && siteSlug === DEFAULT_SITE_SLUG);
    if (!dedicatedEducation && gated) {
      const gate = await traceBackendPhase("api.gate", () => enforceApiPasswordGate(
        request,
        client,
        siteSlug,
      ));
      passwordGateEnabled = gate.enabled;
      if (gate.response) {
        // The default site's public education pages remain readable without
        // the password: serve only those, with education-scoped documents.
        const readOnly = request.method === "GET" || request.method === "HEAD";
        if (gate.response.status !== 401 || siteSlug !== DEFAULT_SITE_SLUG || !readOnly ||
          !route.educationRead?.(new URL(request.url))) {
          if (gate.response.status === 401 && pathname === "/api/file" && request.headers.get("Accept")?.includes("text/html")) {
            const { pdfViewerRedirect } = await import("./api/files");
            const redirect = pdfViewerRedirect(request);
            if (redirect) return redirect;
          }
          return gate.response;
        }
        educationOnly = true;
      }
    }
    if (educationOnly) {
      context.documents = educationDocumentsGateway(context.documents);
      context.publicIdentity = makePublicWikiSessionIdentity(siteSlug, EDUCATION_ACCESS_PARTITION);
      context.publicSubset = educationManifestSubset;
    }

    if (!route.load) return null;
    const handler = await route.load();
    const response = await handler({ request, pathname, client, siteSlug, educationOnly, passwordGateEnabled, wiki: context });
    return response && route.privatize && passwordGateEnabled
      ? privatizePasswordGatedResponse(response)
      : response;
  });
}

export function wikiApiPlugin(): Plugin {
  const handleWikiApiRequest = createWikiApiHandler();

  return {
    name: "diana-wiki-api",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        try {
          const request = await requestFromIncoming(req);
          const redirect = legacyRedirectResponse(request);
          if (redirect) return void (await sendWebResponse(res, redirect));
          const response = await handleWikiApiRequest(request);
          if (!response) return next();
          await sendWebResponse(res, response);
        } catch (error) {
          server.config.logger.error(`[wiki-api] ${String(error)}`);
          await sendWebResponse(res, Response.json({ error: "Wiki API failed" }, { status: 500 }));
        }
      });
    },
  };
}
