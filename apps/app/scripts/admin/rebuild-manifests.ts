import { createBackendClient } from "../../server/backend-client";
/** Rebuild active sites' public manifests and verify their installed bytes.
 * Supply the intended deployment URL and CONVEX_DEPLOY_KEY through the environment.
 * Optional: --site <slug>, --check (verify without rebuilding).
 * --root (W1, format v3): run the full root build instead, then verify the
 *   installed root: every chunk against its hash and root entry, the legacy
 *   manifest assembled from them, and, while the site still has a current v2
 *   snapshot, that both hold exactly the same content.
 * Output contains aggregate metadata only; URLs and document content stay in memory.
 */
import { createHash } from "node:crypto";
import { makeFunctionReference, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { parseWikiManifest, type WikiManifest } from "@oncobase/wiki-content";
import {
  createManifestSnapshotCache,
  createWikiManifestResponse,
  manifestChunksFromManifest,
  type WikiApiDocumentsGateway,
  type WikiManifestChunkRecord,
  type WikiManifestRootRecord,
} from "@oncobase/wiki-content/server";
import { internal } from "../../convex/_generated/api";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "../../convex/lib/serviceAuth";

const args = process.argv.slice(2);
const siteIndex = args.indexOf("--site");
const siteSlug = siteIndex === -1 ? undefined : args[siteIndex + 1];
const checkOnly = args.includes("--check");
const rootMode = args.includes("--root");
if (siteIndex !== -1 && (!siteSlug || !/^[a-z0-9-]{1,32}$/.test(siteSlug))) throw new Error("Use --site <slug>");
const key = process.env.CONVEX_DEPLOY_KEY;
const url = process.env.NEXT_PUBLIC_CONVEX_URL || process.env.CONVEX_URL;
if (!key || !url) throw new Error("An explicit deployment URL and CONVEX_DEPLOY_KEY are required");
// The normal HTTP client types expose only public functions. Admin credentials
// also permit these internal operator functions; retain their argument/result types.
const client = createBackendClient(url, { logger: false }) as unknown as {
  setAdminAuth(key: string, identity?: Record<string, string>): void;
  query<Q extends FunctionReference<"query", "internal" | "public">>(fn: Q, args: FunctionArgs<Q>): Promise<FunctionReturnType<Q>>;
  action<A extends FunctionReference<"action", "internal">>(fn: A, args: FunctionArgs<A>): Promise<FunctionReturnType<A>>;
};
// The v3 reads authenticate as the application server does (service identity).
client.setAdminAuth(key, rootMode ? { issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" } : undefined);

// W1 slice A's functions, named by string (the generated API may predate them).
const v3 = {
  currentRoot: makeFunctionReference<"query", { siteSlug: string }, { format: 2 | "shadow" | 3; root: WikiManifestRootRecord | null }>("manifestChunks:currentRoot"),
  chunks: makeFunctionReference<"query", { siteSlug: string; hashes: string[] }, Array<WikiManifestChunkRecord | null>>("manifestChunks:chunks"),
  rootStatus: makeFunctionReference<"query", { siteSlug: string }, Record<string, unknown>>("manifestChunks:rootStatus"),
  fullBuild: makeFunctionReference<"action", { siteSlug: string }, unknown>("manifestRootFullBuilder:build") as unknown as FunctionReference<"action", "internal", { siteSlug: string }, unknown>,
};

/** The v2 snapshot when it is current and verifies, else null. */
async function currentSnapshot(slug: string): Promise<{ manifest: WikiManifest; revision: number } | null> {
  const [current] = await client.query(internal.manifestCache.status, { siteSlug: slug });
  if (!current?.url || !current.hash) return null;
  const response = await fetch(current.url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) return null;
  const raw = JSON.parse(await response.text());
  const manifest = parseWikiManifest(raw);
  const { schemaVersion, siteSlug: site, scope, compactTree, pages, assets, assetVersions } = raw;
  const core = { schemaVersion, siteSlug: site, scope, compactTree, pages, assets, ...(assetVersions?.length ? { assetVersions } : {}) };
  const hash = createHash("sha256").update(JSON.stringify(core)).digest("hex").slice(0, 24);
  return hash === current.hash && manifest.manifestHash === hash ? { manifest: raw, revision: current.revision } : null;
}

const unused = async (): Promise<never> => { throw new Error("No live reads while verifying a root"); };
const noLiveReads = new Proxy({}, { get: () => unused }) as WikiApiDocumentsGateway;

async function verifyRoot(slug: string) {
  const started = performance.now();
  for (let attempt = 0; attempt < (checkOnly ? 1 : 3); attempt++) {
    if (!checkOnly) await client.action(v3.fullBuild, { siteSlug: slug });
    const current = await client.query(v3.currentRoot, { siteSlug: slug });
    if (!current.root) {
      // Not format 3 yet ("shadow" keeps v2 serving), or a publisher holds the site.
      console.log(JSON.stringify({ site: slug, root: false, format: current.format, status: await client.query(v3.rootStatus, { siteSlug: slug }).catch(() => null) }));
      return current.format !== 3;
    }
    const root = current.root;
    let chunkCount = 0, chunkBytes = 0, fallback: string | null = null;
    // The app server's own loader: verifies the root hash, every chunk hash,
    // every chunk against its root entry, and assembles the legacy manifest.
    const response = await createWikiManifestResponse(new Request("https://manifest.internal/api/wiki/manifest?scope=public"), {
      siteSlug: slug, documents: noLiveReads, getSessionUser: async () => null, manifestSnapshotCache: createManifestSnapshotCache(),
      getManifestRoot: async () => root,
      getManifestChunks: async (hashes) => {
        const records = await client.query(v3.chunks, { siteSlug: slug, hashes });
        for (const record of records) { if (record) { chunkCount++; chunkBytes += record.body.length; } }
        return records;
      },
      onManifestFallback: reason => { fallback = reason; },
    });
    if (!response.ok || !/^chunks/.test(response.headers.get("X-Wiki-Manifest-Source") ?? "")) {
      console.error(JSON.stringify({ site: slug, verified: false, stage: "assemble", reason: fallback }));
      continue;
    }
    const assembled = await response.json() as WikiManifest;
    const snapshot = await currentSnapshot(slug);
    // Same content as the v2 snapshot: the root built from it, and the
    // legacy manifest assembled from the chunks, agree hash for hash.
    const matches = snapshot ? {
      root: manifestChunksFromManifest(snapshot.manifest).root.rootHash === root.rootHash,
      manifest: assembled.manifestHash === snapshot.manifest.manifestHash,
      revision: snapshot.revision === root.revision,
    } : null;
    const after = await client.query(v3.currentRoot, { siteSlug: slug });
    if (after.root?.rootHash !== root.rootHash) continue;
    const verified = matches ? matches.root && matches.manifest : true;
    console.log(JSON.stringify({
      site: slug, verified, revision: root.revision, rootHash: root.rootHash, comparedWithV2: matches,
      pages: assembled.pages.length, assets: assembled.assets.length, chunks: chunkCount, chunkBytes,
      rootBytes: root.sections.length, elapsedMs: Math.round(performance.now() - started),
    }));
    return verified;
  }
  return false;
}

try {
  const sites = await client.query(internal.manifestCache.status, siteSlug ? { siteSlug } : {});
  if (!sites.length) throw new Error("No active sites found");
  let failures = 0;
  for (const site of sites) {
    if (rootMode) {
      if (!(await verifyRoot(site.siteSlug))) { failures++; console.error(JSON.stringify({ site: site.siteSlug, verified: false })); }
      continue;
    }
    let verified = false;
    const started = performance.now();
    for (let attempt = 0; attempt < (checkOnly ? 1 : 3); attempt++) {
      if (!checkOnly) await client.action(internal.manifestBuilder.build, { siteSlug: site.siteSlug });
      const [current] = await client.query(internal.manifestCache.status, { siteSlug: site.siteSlug });
      if (!current?.url || !current.hash) continue;
      const response = await fetch(current.url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) continue;
      const json = await response.text();
      const raw = JSON.parse(json);
      const manifest = parseWikiManifest(raw);
      const core = {
        schemaVersion: raw.schemaVersion, siteSlug: raw.siteSlug,
        scope: raw.scope, compactTree: raw.compactTree,
        pages: raw.pages, assets: raw.assets,
        ...(raw.assetVersions?.length ? { assetVersions: raw.assetVersions } : {}),
      };
      const hash = createHash("sha256").update(JSON.stringify(core)).digest("hex").slice(0, 24);
      const [after] = await client.query(internal.manifestCache.status, { siteSlug: site.siteSlug });
      if (manifest.scope !== "public" || manifest.siteSlug !== site.siteSlug ||
          manifest.pages.some(page => page.sensitive) || hash !== manifest.manifestHash ||
          hash !== current.hash || after?.revision !== current.revision || after.hash !== hash || !after.url) continue;
      console.log(JSON.stringify({
        site: site.siteSlug, verified: true, revision: after.revision, hash,
        pages: manifest.pages.length, assets: manifest.assets.length,
        bytes: Buffer.byteLength(json), elapsedMs: Math.round(performance.now() - started),
      }));
      verified = true;
      break;
    }
    if (!verified) { failures++; console.error(JSON.stringify({ site: site.siteSlug, verified: false })); }
  }
  if (failures) process.exitCode = 1;
} catch {
  // Backend errors can include arguments or storage URLs. Keep operational logs safe.
  console.error("Manifest rebuild or verification failed; no credentials or content were logged.");
  process.exitCode = 1;
}
