// W1 (format v3) server: the root response, the chunk routes, the legacy
// manifest assembled from chunks, and the fallbacks to the v2 path.
import { describe, expect, test } from "bun:test";
import { gunzipSync } from "node:zlib";
import type { WikiManifest, WikiManifestPage } from "./index";
import { VERSIONED_PRIVATE_CACHE_CONTROL, WIKI_VERSION_HEADER } from "./index";
import { compareKeys, verifyChunkBody, type DirRow } from "./manifest-chunks";
import {
  createManifestSnapshotCache,
  createWikiManifestChunkResponse,
  createWikiManifestChunksResponse,
  createWikiManifestResponse,
  loadManifestDirRows,
  manifestChunksFromManifest,
  publicKnownToken,
  type WikiApiContext,
  type WikiApiDocumentsGateway,
  type WikiManifestChunkRecord,
  type WikiManifestRootRecord,
  type WikiManifestState,
} from "./server";

const page = (slug: string, sensitive = false): WikiManifestPage => ({
  slug, title: `Title ${slug}`, tags: slug.includes("tagged") ? ["t"] : [], description: slug.endsWith("index") ? null : `About ${slug}`,
  contentHash: `${slug}-hash`, sensitive, size: slug.length,
});

/** A synthetic site: enough pages for several chunks, images on some pages, PDFs, two sensitive pages. */
function site({ pages = 600, siteSlug = "diana" } = {}) {
  const publicPages = [page("index"), page("wiki/education/index"), page("wiki/education/lesson-1"), page("Wiki/Upper/Case"),
    ...Array.from({ length: pages }, (_, i) => page(`wiki/section-${i % 7}/note-${String(i).padStart(4, "0")}${i % 5 === 0 ? "-tagged" : ""}`))];
  const secret = [page("private/plan", true), page("private/zz", true)];
  const pdfs = [
    { path: "sources/one.pdf", ownerSlugs: [], sensitive: false, contentHash: "pdf-one" },
    { path: "wiki/education/handout.pdf", ownerSlugs: ["wiki/education/lesson-1"], sensitive: false, contentHash: "pdf-handout" },
    { path: "private/plan.pdf", ownerSlugs: ["private/plan"], sensitive: true, contentHash: "pdf-secret" },
  ];
  const versions = publicPages.filter((_, i) => i % 11 === 3).map(p => ({ slug: p.slug, version: `v-${p.slug.length}` }));
  const documents: WikiApiDocumentsGateway = {
    listManifestPage: async ({ includeSensitive }) => ({ page: includeSensitive ? [...publicPages, ...secret] : publicPages, isDone: true, continueCursor: null }),
    listPageWithContent: async () => ({ page: [], isDone: true, continueCursor: null }),
    listPdfAssetPathsPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listFileAssetPathsPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listPdfAssetVisibilityPage: async ({ includeSensitive }) => ({ page: pdfs.filter(a => includeSensitive || !a.sensitive), isDone: true, continueCursor: null }),
    listFileAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listPageAssetVersionsPage: async () => ({ page: versions, isDone: true, continueCursor: null }),
    getBySlug: async () => null,
  };
  return { siteSlug, publicPages, secret, pdfs, documents };
}

/** The v2 public snapshot the builder would store for the site. */
async function v2Snapshot(s: ReturnType<typeof site>) {
  const response = await createWikiManifestResponse(new Request("https://test/api/wiki/manifest?scope=public"),
    { siteSlug: s.siteSlug, documents: s.documents, manifestAssetVersions: true, getSessionUser: async () => null });
  const json = await response.text();
  return { json, manifest: JSON.parse(json) as WikiManifest };
}

const forbidden = new Proxy({}, { get: () => async () => { throw new Error("live backend read"); } }) as WikiApiDocumentsGateway;

/** A context served only by the root and chunks (any live or snapshot read throws). */
function v3Context(record: WikiManifestRootRecord | null, chunks: Map<string, WikiManifestChunkRecord>, extra: Partial<WikiApiContext> = {}) {
  const calls = { root: 0, chunkCalls: 0, chunkHashes: 0, fallbacks: [] as string[], spans: [] as Array<[string, Record<string, unknown>]> };
  const context: WikiApiContext = {
    siteSlug: "diana", documents: forbidden, getSessionUser: async () => null,
    manifestSnapshotCache: createManifestSnapshotCache(),
    getManifestRoot: async () => { calls.root++; return record; },
    getManifestChunks: async (hashes) => {
      calls.chunkCalls++;
      calls.chunkHashes += hashes.length;
      expect(hashes.length).toBeLessThanOrEqual(32);
      return hashes.map(hash => chunks.get(hash) ?? null);
    },
    onManifestFallback: reason => { calls.fallbacks.push(reason); },
    onManifestSpan: (name, _ms, attributes) => { calls.spans.push([name, attributes]); },
    ...extra,
  };
  return { context, calls };
}

const get = (query = "", init: RequestInit = {}) => new Request(`https://test/api/wiki/manifest${query}`, init);
const strip = (json: string) => { const value = JSON.parse(json); delete value.manifestHash; delete value.generatedAt; return value; };

async function fixture(options: Parameters<typeof site>[0] = {}) {
  const s = site(options);
  const v2 = await v2Snapshot(s);
  const chunked = manifestChunksFromManifest(v2.manifest);
  return { s, v2, ...chunked };
}

describe("v3 public root response", () => {
  test("root=1 answers root-v1 with the manifest's headers, validator and token", async () => {
    const f = await fixture();
    const { context, calls } = v3Context(f.record, f.chunks);
    const response = await createWikiManifestResponse(get("?scope=public&format=compact-v1&root=1"), context);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      wireFormat: "root-v1", schemaVersion: 1, siteSlug: "diana", scope: "public", manifestHash: f.root.rootHash,
      generatedAt: new Date(f.record.generatedAt).toISOString(), rootVersion: 1, ruleId: 1, sections: f.root.sections,
    });
    expect(body.sections.pages.entries.length).toBeGreaterThan(2);
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=60, s-maxage=300, stale-while-revalidate=3600");
    expect(response.headers.get("CDN-Cache-Control")).toBe("public, s-maxage=300, stale-while-revalidate=3600");
    expect(response.headers.get("Vary")).toBe("Accept, Accept-Encoding, x-site-slug");
    expect(response.headers.get("ETag")).toBe(`W/"${f.root.rootHash}"`);
    expect(response.headers.get("X-Wiki-Manifest-Source")).toBe("root");
    expect(response.headers.get("X-Wiki-Cache-Scope")).toBe("public");
    const token = publicKnownToken("diana", f.root.rootHash);
    expect(response.headers.get("X-Wiki-Known")).toBe(token);
    // The root alone: no chunk was read.
    expect(calls.chunkCalls).toBe(0);
    expect(calls.spans.find(([name]) => name === "root")?.[1]).toMatchObject({ scope: "public", source: "root", gzip: false });

    // have / known / If-None-Match all answer without a body.
    const have = await createWikiManifestResponse(get(`?scope=public&root=1&have=${f.root.rootHash}`), context);
    expect(have.status).toBe(204);
    expect(have.headers.get("X-Wiki-Known-Result")).toBe("have-match");
    const known = await createWikiManifestResponse(get(`?scope=public&root=1&known=${token}`), context);
    expect(known.status).toBe(204);
    const conditional = await createWikiManifestResponse(get("?scope=public&root=1", { headers: { "If-None-Match": `W/"${f.root.rootHash}"` } }), context);
    expect(conditional.status).toBe(304);
    expect(calls.chunkCalls).toBe(0);
  });

  test("the root is gzipped when accepted and its encoding is memoized", async () => {
    const f = await fixture({ pages: 3000 });
    const { context } = v3Context(f.record, f.chunks);
    const a = await createWikiManifestResponse(get("?root=1", { headers: { "Accept-Encoding": "gzip" } }), context);
    expect(a.headers.get("Content-Encoding")).toBe("gzip");
    const bytes = Buffer.from(await a.arrayBuffer());
    expect(JSON.parse(gunzipSync(bytes).toString()).manifestHash).toBe(f.root.rootHash);
    const b = await createWikiManifestResponse(get("?root=1", { headers: { "Accept-Encoding": "gzip" } }), context);
    expect(Buffer.from(await b.arrayBuffer())).toEqual(bytes);
  });

  test("without a current root (format 2, publishing, build behind) the v2 snapshot answers, root=1 or not", async () => {
    const f = await fixture();
    let snapshotReads = 0;
    const { context } = v3Context(null, f.chunks, {
      getManifestSnapshot: async () => ({ hash: f.v2.manifest.manifestHash, revision: 1, read: async () => { snapshotReads++; return f.v2.json; } }),
    });
    for (const query of ["?root=1", ""]) {
      const response = await createWikiManifestResponse(get(query), context);
      expect(response.headers.get("X-Wiki-Manifest-Source")).toBe("snapshot");
      expect(await response.text()).toBe(f.v2.json);
    }
    expect(snapshotReads).toBe(1);
  });
});

describe("legacy manifest assembled from chunks", () => {
  test("equals the v2 response except manifestHash and generatedAt, assetVersions included", async () => {
    const f = await fixture();
    expect(f.v2.manifest.assetVersions?.length).toBeGreaterThan(10);
    const { context, calls } = v3Context(f.record, f.chunks);
    for (const format of ["", "?format=compact-v1"]) {
      const v2 = await createWikiManifestResponse(get(format), { siteSlug: "diana", documents: f.s.documents, manifestAssetVersions: true, getSessionUser: async () => null });
      const v3 = await createWikiManifestResponse(get(format), context);
      expect(v3.status).toBe(200);
      expect(v3.headers.get("X-Wiki-Manifest-Source")).toMatch(/^chunks(-cached)?$/);
      const [a, b] = [await v2.text(), await v3.text()];
      expect(strip(b)).toEqual(strip(a));
      // Same content, same hashing: the validator survives a path switch.
      expect(JSON.parse(b).manifestHash).toBe(JSON.parse(a).manifestHash);
      for (const header of ["cache-control", "cdn-cache-control", "vary", "x-wiki-cache-scope", "content-type", "etag"]) {
        expect(v3.headers.get(header)).toBe(v2.headers.get(header));
      }
      expect(v3.headers.get("X-Wiki-Known")).toBe(publicKnownToken("diana", f.root.rootHash));
    }
    // Every chunk was loaded once; both sections' misses share batches of at most 32.
    const total = f.root.sections.pages.entries.length + f.root.sections.assets.entries.length;
    expect(calls.chunkHashes).toBe(total);
    expect(calls.chunkCalls).toBe(Math.ceil(total / 32));
    const assemble = calls.spans.filter(([name]) => name === "base-assemble");
    expect(assemble).toHaveLength(1);
    expect(assemble[0]![1]).toMatchObject({ chunks: total, "chunks.backend": total });
  });

  test("a new root reloads only the chunks it does not share", async () => {
    const f = await fixture();
    const cache = createManifestSnapshotCache();
    const first = v3Context(f.record, f.chunks, { manifestSnapshotCache: cache });
    await (await createWikiManifestResponse(get(), first.context)).text();
    // One page edited: one page chunk changes.
    const edited = { ...f.v2.manifest, pages: f.v2.manifest.pages.map(p => p.slug === "wiki/section-3/note-0003" ? { ...p, title: "Edited" } : p) };
    const next = manifestChunksFromManifest(edited);
    const second = v3Context(next.record, next.chunks, { manifestSnapshotCache: cache });
    const body = await (await createWikiManifestResponse(get(), second.context)).json();
    expect(body.pages.find((p: WikiManifestPage) => p.slug === "wiki/section-3/note-0003").title).toBe("Edited");
    expect(second.calls.chunkHashes).toBe(1);
  });

  test("an unverifiable root, a tampered chunk, a sensitive row or a missing chunk falls back to the v2 path", async () => {
    const f = await fixture();
    const [firstHash] = f.root.sections.pages.entries[1]!.slice(1) as [string];
    const tamper = (edit: (chunks: Map<string, WikiManifestChunkRecord>) => void) => {
      const chunks = new Map([...f.chunks].map(([hash, chunk]) => [hash, { ...chunk }]));
      edit(chunks);
      return chunks;
    };
    const cases: Array<{ record: WikiManifestRootRecord; chunks: Map<string, WikiManifestChunkRecord>; reason: string }> = [
      { record: { ...f.record, rootHash: "0".repeat(24) }, chunks: f.chunks, reason: "root-invalid" },
      { record: { ...f.record, sections: f.record.sections.replace("wiki/section-1", "wiki/section-X") }, chunks: f.chunks, reason: "root-invalid" },
      { record: { ...f.record, schemaVersion: 99 }, chunks: f.chunks, reason: "root-invalid" },
      { record: f.record, chunks: tamper(c => { c.get(firstHash)!.body = c.get(firstHash)!.body.replace("Title", "Tampered"); }), reason: "chunks-unavailable" },
      { record: f.record, chunks: tamper(c => { c.delete(firstHash); }), reason: "chunks-unavailable" },
      { record: f.record, chunks: tamper(c => { c.get(firstHash)!.section = "assets"; }), reason: "chunks-unavailable" },
    ];
    // A sensitive row with a correct hash: rebuild one chunk honestly from a leaky manifest.
    const leaky = manifestChunksFromManifest({ ...f.v2.manifest, pages: [...f.v2.manifest.pages, { ...page("wiki/section-1/zz-leak"), sensitive: true }] });
    cases.push({ record: leaky.record, chunks: leaky.chunks, reason: "chunks-unavailable" });
    for (const { record, chunks, reason } of cases) {
      let snapshotReads = 0;
      const { context, calls } = v3Context(record, chunks, {
        getManifestSnapshot: async () => ({ hash: f.v2.manifest.manifestHash, revision: 1, read: async () => { snapshotReads++; return f.v2.json; } }),
      });
      const response = await createWikiManifestResponse(get(), context);
      expect(response.headers.get("X-Wiki-Manifest-Source")).toBe("snapshot");
      expect(await response.text()).toBe(f.v2.json);
      expect(calls.fallbacks).toEqual([reason]);
      expect(snapshotReads).toBe(1);
    }
  });

  test("a public subset by prefix loads only the overlapping chunks and equals the full subset", async () => {
    const f = await fixture({ pages: 3000 });
    const subset = { name: "education", includePage: (p: { slug: string }) => p.slug.startsWith("wiki/education/"),
      includeAsset: (a: { path: string }) => a.path.startsWith("wiki/education/") };
    const full = v3Context(f.record, f.chunks, { publicSubset: subset });
    const byPrefix = v3Context(f.record, f.chunks, { publicSubset: { ...subset, prefixes: ["wiki/education/"] } });
    const a = await createWikiManifestResponse(get(), full.context);
    const b = await createWikiManifestResponse(get(), byPrefix.context);
    expect(b.headers.get("X-Wiki-Manifest-Source")).toBe("chunks-education");
    expect(await b.text()).toBe(await a.text());
    expect(b.headers.get("ETag")).toBe(a.headers.get("ETag"));
    expect(byPrefix.calls.chunkHashes).toBeLessThanOrEqual(4);
    expect(full.calls.chunkHashes).toBeGreaterThan(byPrefix.calls.chunkHashes * 4);
  });
});

describe("chunk routes", () => {
  const chunkRequest = (init: RequestInit = {}) => new Request("https://test/api/wiki/manifest/chunk/x", init);

  test("a known hash is served with P11's versioned headers; unknown, malformed or another site's is 404", async () => {
    const f = await fixture();
    const other = await fixture({ pages: 20, siteSlug: "other" });
    const { context } = v3Context(f.record, f.chunks);
    const [, hash] = f.root.sections.pages.entries[0]!;
    const response = await createWikiManifestChunkResponse(chunkRequest(), context, hash);
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toBe(f.chunks.get(hash)!.body);
    expect(await verifyChunkBody(hash, body)).toBe(true);
    expect(response.headers.get("Cache-Control")).toBe(VERSIONED_PRIVATE_CACHE_CONTROL);
    expect(response.headers.get("Cache-Control")).toContain("immutable");
    expect(response.headers.get(WIKI_VERSION_HEADER)).toBe("match");
    expect(response.headers.get("CDN-Cache-Control")).toBeNull();
    expect(response.headers.get("ETag")).toBe(`W/"${hash}"`);
    expect(response.headers.get("Content-Type")).toBe("application/json");
    const notModified = await createWikiManifestChunkResponse(chunkRequest({ headers: { "If-None-Match": `W/"${hash}"` } }), context, hash);
    expect(notModified.status).toBe(304);
    const gz = await createWikiManifestChunkResponse(chunkRequest({ headers: { "Accept-Encoding": "gzip" } }), context, hash);
    expect(gz.headers.get("Content-Encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await gz.arrayBuffer())).toString()).toBe(body);

    const [, otherHash] = other.root.sections.pages.entries[0]!;
    expect(f.chunks.has(otherHash)).toBe(false);
    for (const unknown of ["f".repeat(24), otherHash, "../../etc", "ABC", ""]) {
      const missing = await createWikiManifestChunkResponse(chunkRequest(), context, unknown);
      expect(missing.status).toBe(404);
      expect(missing.headers.get("Cache-Control")).toBe("private, no-store");
    }
    // A stored body that does not match its hash is never served.
    const corrupt = new Map(f.chunks);
    corrupt.set(hash, { ...f.chunks.get(hash)!, body: "[]" });
    const bad = await createWikiManifestChunkResponse(chunkRequest(), v3Context(f.record, corrupt).context, hash);
    expect(bad.status).toBe(503);
    expect(bad.headers.get("Cache-Control")).toBe("private, no-store");
  });

  test("the batch route answers NDJSON in order, marks missing hashes and caps the batch at 32", async () => {
    const f = await fixture();
    const { context, calls } = v3Context(f.record, f.chunks);
    const hashes = f.root.sections.pages.entries.slice(0, 3).map(entry => entry[1]);
    const ids = [hashes[0], "f".repeat(24), hashes[1], hashes[2]];
    const response = await createWikiManifestChunksResponse(new Request(`https://test/api/wiki/manifest/chunks?ids=${ids.join(",")}`), context);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const lines = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
    expect(lines.map(line => line.hash)).toEqual(ids);
    expect(lines[1]).toEqual({ hash: "f".repeat(24), missing: true });
    for (const line of [lines[0], lines[2], lines[3]]) {
      expect(line.section).toBe("pages");
      expect(await verifyChunkBody(line.hash, line.body)).toBe(true);
    }
    expect(calls.chunkCalls).toBe(1);
    const tooMany = Array.from({ length: 33 }, () => hashes[0]).join(",");
    expect((await createWikiManifestChunksResponse(new Request(`https://test/api/wiki/manifest/chunks?ids=${tooMany}`), context)).status).toBe(400);
    expect((await createWikiManifestChunksResponse(new Request("https://test/api/wiki/manifest/chunks"), context)).status).toBe(400);
  });

  test("dir rows for the navigation slice come from the dirs chunks alone", async () => {
    const f = await fixture();
    const { context, calls } = v3Context(f.record, f.chunks);
    const rows = await loadManifestDirRows(context, ["", "wiki", "wiki/section-3", "missing/dir"]);
    expect([...rows!.keys()].sort(compareKeys)).toEqual(["", "wiki", "wiki/section-3"]);
    const wiki = rows!.get("wiki") as DirRow;
    expect(wiki[1]).toContain("section-3");
    expect(calls.chunkHashes).toBeLessThanOrEqual(f.root.sections.dirs.entries.length);
    expect(await loadManifestDirRows(v3Context(null, f.chunks).context, [""])).toBeNull();
  });
});

describe("v3 session root response", () => {
  async function sessionFixture() {
    const f = await fixture();
    const fence: WikiManifestState = { manifestRevision: 1, accessRevision: 1, policyVersion: 1, snapshotHash: f.root.rootHash, publishing: false };
    let allowed = true;
    const visible = () => f.s.pdfs.filter(asset => allowed || !asset.sensitive);
    const counts = { overlay: 0 };
    const { context, calls } = v3Context(f.record, f.chunks, {
      getSessionUser: async request => request.headers.get("x-user") ? { _id: "reader" } : null,
      access: {
        canUserAccessSlug: async () => allowed,
        filterAccessibleSlugs: async (_user, slugs) => slugs.map(slug => ({ slug, allowed, hasDocument: true })),
        getAllowedSlugs: async () => allowed ? f.s.secret.map(p => p.slug) : [],
        getManifestState: async () => ({ ...fence }),
        listSessionManifestOverlay: async (_user, args) => {
          counts.overlay++;
          const firstPage = args.pages === null;
          return {
            fence: { ...fence }, snapshot: null,
            pages: firstPage && allowed ? f.s.secret : [], pagesDone: true, pagesCursor: null,
            assets: args.assets === null ? visible().map(asset => asset.path) : [],
            assetHashes: args.assets === null ? visible().map(asset => asset.contentHash) : [],
            assetsDone: true, assetsCursor: null,
          };
        },
      },
    });
    const request = (query = "") => new Request(`https://test/api/wiki/manifest?scope=session&format=compact-v1${query}`, { headers: { "x-user": "reader" } });
    return { f, fence, context, calls, counts, request, allow: (value: boolean) => { allowed = value; } };
  }

  test("root=1 inlines the user's overlay; overlayHave elides it; the legacy form matches the v2 session manifest", async () => {
    const t = await sessionFixture();
    const response = await createWikiManifestResponse(t.request("&root=1"), t.context);
    expect(response.headers.get("X-Wiki-Manifest-Source")).toBe("root-overlay");
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=30, stale-while-revalidate=300");
    expect(response.headers.get("X-Wiki-Known")).toMatch(/^[a-f0-9]{40}$/);
    const body = await response.json();
    expect(body).toMatchObject({ wireFormat: "root-v1", scope: "session", sections: t.f.root.sections });
    expect(body.manifestHash).not.toBe(t.f.root.rootHash);
    expect(response.headers.get("ETag")).toBe(`W/"${body.manifestHash}"`);
    expect(body.overlay.pages.map((row: unknown[]) => row[0])).toEqual(["private/plan", "private/zz"]);
    expect(body.overlay.pages.every((row: unknown[]) => row[5] === true)).toBe(true);
    // Only what the public base does not list.
    expect(body.overlay.assets).toEqual([["pdf", "private/plan.pdf", "pdf-secret", null]]);
    // Public chunks only: the assets section, never a page chunk.
    expect(t.calls.chunkHashes).toBe(t.f.root.sections.assets.entries.length);

    const elided = await (await createWikiManifestResponse(t.request(`&root=1&overlayHave=${body.overlay.hash}`), t.context)).json();
    expect(elided.overlay).toEqual({ hash: body.overlay.hash, unchanged: true });
    expect(elided.manifestHash).toBe(body.manifestHash);
    const stale = await (await createWikiManifestResponse(t.request("&root=1&overlayHave=stale"), t.context)).json();
    expect(stale.overlay.pages).toHaveLength(2);
    const have = await createWikiManifestResponse(t.request(`&root=1&have=${body.manifestHash}`), t.context);
    expect(have.status).toBe(204);

    // Access revoked: the overlay (and so the manifest hash) changes.
    t.allow(false);
    const revoked = await (await createWikiManifestResponse(t.request(`&root=1&overlayHave=${body.overlay.hash}`), t.context)).json();
    expect(revoked.overlay).toEqual({ hash: revoked.overlay.hash, pages: [], assets: [] });
    expect(revoked.manifestHash).not.toBe(body.manifestHash);
    t.allow(true);

    // Without root=1: the legacy session manifest over chunks equals the v2 one.
    const legacy = await createWikiManifestResponse(t.request(), t.context);
    expect(legacy.headers.get("X-Wiki-Manifest-Source")).toMatch(/^chunks-overlay/);
    const v2Context: WikiApiContext = { ...t.context, getManifestRoot: undefined, getManifestChunks: undefined,
      access: { ...t.context.access!, listSessionManifestOverlay: undefined }, documents: t.f.s.documents };
    const v2 = await createWikiManifestResponse(t.request(), v2Context);
    expect(v2.headers.get("X-Wiki-Manifest-Source")).toBe("manifest");
    const [a, b] = [await legacy.json(), await v2.json()];
    // The live oracle lists no page asset versions for sessions; the verified base does.
    delete a.assetVersions;
    expect({ ...a, generatedAt: 0, manifestHash: 0 }).toEqual({ ...b, generatedAt: 0, manifestHash: 0 });
  });

  test("a public PDF the overlay does not show with the same hash serves the legacy manifest instead", async () => {
    const t = await sessionFixture();
    const list = t.context.access!.listSessionManifestOverlay!;
    t.context.access!.listSessionManifestOverlay = async (user, args) => {
      const page = (await list(user, args))!;
      return { ...page, assetHashes: page.assetHashes?.map(hash => hash === "pdf-one" ? "pdf-one-changed" : hash) };
    };
    const response = await createWikiManifestResponse(t.request("&root=1"), t.context);
    expect(response.headers.get("X-Wiki-Manifest-Source")).toMatch(/^chunks-overlay/);
    expect((await response.json()).wireFormat).toBe("compact-v1");
    expect(t.calls.fallbacks).toContain("root-overlay-mismatch");
  });

  test("a fence that names another hash (a v2 site, a moved root) does not use the root", async () => {
    const t = await sessionFixture();
    t.fence.snapshotHash = "a".repeat(24);
    t.context.documents = t.f.s.documents;
    const response = await createWikiManifestResponse(t.request("&root=1"), t.context);
    expect(response.headers.get("X-Wiki-Manifest-Source")).toBe("manifest");
    expect(t.calls.fallbacks).toContain("snapshot-unavailable");
  });
});
