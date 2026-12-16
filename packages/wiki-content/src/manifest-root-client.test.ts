import { describe, expect, test } from "bun:test";
import {
  createWikiContentClient,
  MANIFEST_CHUNK_BATCH,
  WIKI_MANIFEST_ROOT_VERSION,
} from "./index.ts";
import { parseManifestRoot } from "./manifest-root-client.ts";
import { chunkRun, entryOf, MANIFEST_ROOT_VERSION, rootOf, type PageRow } from "./manifest-chunks.ts";

// Synthetic rows only (public repository).
const rows: PageRow[] = Array.from({ length: 40 }, (_, i) => [`notes/n-${String(i).padStart(3, "0")}`, `Note ${i}`, [], null, `h${i}`, false, 10]);
const chunks = chunkRun("pages", rows);
const root = rootOf({ schemaVersion: 1, siteSlug: "site", sections: { pages: chunks.map(entryOf), assets: [], dirs: [] } });

function rootWire(extra: Record<string, unknown> = {}) {
  return {
    wireFormat: "root-v1", schemaVersion: 1, siteSlug: "site", scope: "public", manifestHash: root.rootHash,
    generatedAt: "fixture", rootVersion: 1, ruleId: 1, sections: root.sections, ...extra,
  };
}

const legacy = { schemaVersion: 1, siteSlug: "site", manifestHash: "legacy", generatedAt: "fixture", scope: "public", compactTree: [], pages: [], assets: [] };

describe("manifest root client", () => {
  test("the root version this client reads is the library's", () => {
    expect(WIKI_MANIFEST_ROOT_VERSION).toBe(MANIFEST_ROOT_VERSION);
  });

  test("validateManifestRoot asks with root=1, have and overlayHave", async () => {
    const urls: string[] = [];
    const client = createWikiContentClient({ scope: "session", fetch: (async (url: string) => { urls.push(url); return new Response(null, { status: 204 }); }) as unknown as typeof fetch });
    expect(await client.validateManifestRoot("held", { overlayHave: "ov" })).toEqual({ status: "unchanged", partial: false });
    expect(urls[0]).toBe("/api/wiki/manifest?scope=session&format=compact-v1&root=1&have=held&overlayHave=ov");
  });

  test("the cold request URL matches the early read the reader starts", async () => {
    const urls: string[] = [];
    const client = createWikiContentClient({ fetch: (async (url: string) => { urls.push(url); return Response.json(rootWire()); }) as unknown as typeof fetch });
    await client.validateManifestRoot(undefined);
    expect(urls).toEqual(["/api/wiki/manifest?scope=public&format=compact-v1&root=1"]);
  });

  test("a root-v1 answer is a root, with its byte count", async () => {
    const client = createWikiContentClient({ fetch: (async () => Response.json(rootWire())) as unknown as typeof fetch });
    const result = await client.validateManifestRoot(undefined);
    expect(result.status).toBe("root");
    if (result.status !== "root") return;
    expect(result.root.sections.pages.entries).toEqual(root.sections.pages.entries);
    expect(result.root.overlay).toBeNull();
    expect(result.bytes).toBeGreaterThan(0);
  });

  test("a legacy answer to root=1 is the legacy manifest", async () => {
    const client = createWikiContentClient({ fetch: (async () => Response.json(legacy)) as unknown as typeof fetch });
    const result = await client.validateManifestRoot(undefined);
    expect(result.status).toBe("modified");
  });

  test("parseManifestRoot rejects what this client cannot apply", () => {
    expect(() => parseManifestRoot(rootWire({ rootVersion: 2 }))).toThrow();
    expect(() => parseManifestRoot(rootWire({ sections: { ...root.sections, pages: { depth: 2, entries: [] } } }))).toThrow(/depth/);
    expect(() => parseManifestRoot(rootWire({ sections: { pages: root.sections.pages, assets: root.sections.assets } }))).toThrow();
    expect(() => parseManifestRoot(rootWire({ overlay: { hash: "o", unchanged: true } }))).toThrow(/public/);
    const session = parseManifestRoot(rootWire({ scope: "session", overlay: { hash: "o", pages: [["s/1", "S", [], null, "h", true, 1, "v1"]], assets: [["file", "s/a.png", "x", null]] } }));
    expect(session.overlay).toEqual({ hash: "o", pages: [["s/1", "S", [], null, "h", true, 1, "v1"]], assets: [["file", "s/a.png", "x", null]] });
    expect(parseManifestRoot(rootWire({ scope: "session", overlay: { hash: "o", unchanged: true } })).overlay).toEqual({ hash: "o", unchanged: true });
  });

  test("fetches up to eight chunks by immutable URL and verifies each body", async () => {
    const requests: Array<{ url: string; cache?: RequestCache }> = [];
    const bodies = new Map(chunks.map(chunk => [chunk.hash, chunk.body]));
    const client = createWikiContentClient({ fetch: (async (url: string, init: RequestInit) => {
      requests.push({ url, cache: init.cache });
      const hash = decodeURIComponent(url.split("/").at(-1)!);
      if (hash === "tampered") return new Response("[]");
      if (hash === "corrupt") return new Response("", { status: 503 });
      const body = bodies.get(hash);
      return body ? new Response(body) : new Response("not found", { status: 404 });
    }) as unknown as typeof fetch });
    const { chunks: results, requests: count } = await client.fetchManifestChunks([chunks[0]!.hash, "unknown", "tampered", "corrupt"]);
    // 503: the server found its stored chunk corrupt; treated as a verification failure.
    expect(results.map(result => result.status)).toEqual(["ok", "missing", "mismatch", "mismatch"]);
    expect(results[0]).toEqual(expect.objectContaining({ body: chunks[0]!.body }));
    expect(count).toBe(4);
    expect(requests.every(request => request.url.startsWith("/api/wiki/manifest/chunk/") && request.cache === "default")).toBe(true);
  });

  test("more than eight chunks use the batch endpoint, 32 ids per request", async () => {
    const many = Array.from({ length: 40 }, (_, i) => chunkRun("pages", [[`k${i}`, "T", [], null, null, false, i]] as PageRow[])[0]!);
    const bodies = new Map(many.map(chunk => [chunk.hash, chunk.body]));
    const urls: string[] = [];
    const client = createWikiContentClient({ fetch: (async (url: string) => {
      urls.push(url);
      const ids = new URL(url, "http://x").searchParams.get("ids")!.split(",");
      // One body as a string, the rest as rows (both forms verify); one missing.
      const lines = ids.map((hash, index) => hash === many[3]!.hash ? { hash, missing: true }
        : { hash, section: "pages", body: index === 0 ? bodies.get(hash) : JSON.parse(bodies.get(hash)!) });
      return new Response(lines.map(line => JSON.stringify(line)).join("\n"));
    }) as unknown as typeof fetch });
    const result = await client.fetchManifestChunks(many.map(chunk => chunk.hash));
    expect(urls).toHaveLength(2);
    expect(urls.every(url => url.startsWith("/api/wiki/manifest/chunks?ids="))).toBe(true);
    expect(new URL(urls[0]!, "http://x").searchParams.get("ids")!.split(",")).toHaveLength(MANIFEST_CHUNK_BATCH);
    expect(result.chunks.filter(chunk => chunk.status === "ok")).toHaveLength(39);
    expect(result.chunks[3]).toEqual({ hash: many[3]!.hash, status: "missing" });
  });

  test("a failing chunk request throws (404 is missing, 503 is a mismatch)", async () => {
    const client = createWikiContentClient({ fetch: (async () => new Response("", { status: 500 })) as unknown as typeof fetch });
    await expect(client.fetchManifestChunks(["a"])).rejects.toThrow("500");
  });
});
