import crypto from "node:crypto";
import { expect, test } from "bun:test";
import { getFunctionName } from "convex/server";
import { handlePublishRequest } from "./publish-api";

function fixture() {
  const mutations: Array<{ name: string; args: any; options?: any }> = [];
  const queries: string[] = [];
  let status: any = { revision: 1, snapshot: null };
  const visibleAssets = new Map<string, any>();
  const client = {
    async query(ref: any, args: any) {
      const name = getFunctionName(ref);
      queries.push(name);
      if (name === "sites:getBySlug") return { publishTokenHash: `sha256:${crypto.createHash("sha256").update("fixture").digest("hex")}`, config: {} };
      if (name === "sites:publisherStatus") return status;
      if (name === "documents:publisherAssetReadiness") return args.assets.map((asset: any) => {
        const visible = visibleAssets.get(asset.path);
        return visible ? { contentHash: visible.contentHash ?? null, hasBlob: Boolean(visible.blobUrl) } : null;
      });
      if (name !== "documents:publisherState") throw new Error("Unexpected unscoped inventory read");
      return { version: 1,
        documents: args.slugs.map((slug: string) => ({ slug, exists: true, contentHash: "same", observedHash: slug === "corrupt" ? "corrupted" : "same", hashFunctionVersion: 1, sensitive: false })),
        assets: args.assets.map((asset: any) => ({ ...asset, exists: true, contentHash: asset.path === "unknown.png" ? null : "same", visibilityHash: "stale", observedVisibilityHash: "different", hasVisibility: true, hasBlob: true })),
      };
    },
    async mutation(ref: any, args: any, options?: any) {
      mutations.push({ name: getFunctionName(ref), args, options });
      if (getFunctionName(ref) === "documents:importVersions") return { found: true, inserted: args.versions.length, skipped: 0 };
    },
  };
  const request = (step: string, body: any, token = "fixture") => handlePublishRequest({ step, client: client as never,
    request: new Request(`http://localhost/api/publish/${step}`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Publisher-Version": "1" }, body: JSON.stringify({ siteSlug: "alpha", ...body }) }),
  });
  return { mutations, queries, request, visibleAssets, setStatus: (value: any) => { status = value; } };
}

test("scoped dry-run reads only selected rows, detects corrupt content/visibility, and never locks or tombstones", async () => {
  const f = fixture();
  const res = await f.request("scoped/begin", { dryRun: true, manifest: {
    documents: [{ slug: "valid", hash: "same" }, { slug: "corrupt", hash: "same" }],
    assets: [{ path: "shared.png", kind: "file", hash: "same", visibilityHash: "stale" }, { path: "unknown.png", kind: "file", hash: "same", visibilityHash: "stale" }],
  } });
  expect(res.status).toBe(200);
  const plan = await res.json();
  expect(plan.scoped).toBe(true);
  expect(plan.missingDocumentSlugs).toEqual(["corrupt"]);
  expect(plan.assetChanges[0].reason).toBe("metadataMismatch");
  expect(plan.assetChanges[1].reason).toBe("unverifiedRemoteBytes");
  expect(plan.staleDocumentSlugs).toEqual([]);
  expect(plan.staleAssetPaths).toEqual([]);
  expect(f.mutations).toEqual([]);
  expect(f.queries).toEqual(["sites:getBySlug", "documents:publisherState"]);
});

test("state and scoped planning reject invalid input or tokens before any writes", async () => {
  const f = fixture();
  expect((await f.request("state", { slugs: [], assets: [] }, "wrong")).status).toBe(401);
  expect((await f.request("state", { slugs: Array(17).fill("doc"), assets: [] })).status).toBe(400);
  expect((await f.request("scoped/begin", { manifest: { documents: [{}], assets: [] } })).status).toBe(400);
  expect(f.queries.filter(q => q === "documents:publisherState")).toEqual([]);
  expect(f.mutations).toEqual([]);
});

test("asset registration forwards ownership and visibility metadata", async () => {
  const f = fixture();
  const visibility = { ownerSlugs: ["private"], sensitive: true, sensitiveInclude: ["team"], visibilityHash: "v1" };
  const res = await f.request("asset", { assetPath: "shared.png", kind: "file", contentHash: "same",
    blobUrl: "https://example.test/sites/alpha/files/shared.png", sizeBytes: 12, ...visibility });
  expect(res.status).toBe(200);
  expect(f.mutations[0].name).toBe("documents:upsertFileAsset");
  expect(f.mutations[0].args).toMatchObject(visibility);
  expect(f.mutations[0].options.skipQueue).toBe(false);
});

test("batched asset registration validates every entry before one scoped mutation", async () => {
  const f = fixture();
  const runId = "scoped:a55e7ba7-c400-4000-8000-000000000001";
  const hash = "0123456789abcdef";
  const entry = (path: string, kind = "file") => ({ assetPath: path, kind, contentHash: hash, sizeBytes: 12, ownerSlugs: ["home"], sensitive: false,
    blobUrl: `https://example.test/sites/alpha/${kind}s/${hash}/${path}` });
  expect((await f.request("assets", { runId: "legacy", assets: [entry("a.png")] })).status).toBe(400);
  expect((await f.request("assets", { runId, assets: [] })).status).toBe(400);
  expect((await f.request("assets", { runId, assets: Array(65).fill(entry("a.png")) })).status).toBe(400);
  const mismatched = await f.request("assets", { runId, assets: [entry("a.png"), { ...entry("b.png"), blobUrl: entry("other.png").blobUrl }] });
  expect(mismatched.status).toBe(400);
  expect(await mismatched.text()).toContain("b.png");
  expect(f.mutations).toEqual([]);
  const res = await f.request("assets", { runId, assets: [entry("a.png"), entry("b.pdf", "pdf")] });
  expect(res.status).toBe(200);
  const writes = f.mutations.filter(m => m.name === "documents:upsertAssets");
  expect(writes).toHaveLength(1);
  expect(writes[0].args.assets.map((a: any) => [a.kind, a.path])).toEqual([["file", "a.png"], ["pdf", "b.pdf"]]);
  expect(writes[0].options.skipQueue).toBe(true);
});

test("reader readiness checks actual snapshot bytes and refuses a public sensitive record", async () => {
  const f = fixture();
  const core = { schemaVersion: 1, siteSlug: "alpha", scope: "public", compactTree: [],
    pages: [{ slug: "public", title: "Public", tags: [], description: null, sensitive: false, size: 10, contentHash: "expected" }], assets: [] };
  const manifest = () => ({ ...core, manifestHash: crypto.createHash("sha256").update(JSON.stringify(core)).digest("hex").slice(0, 24), generatedAt: new Date().toISOString() });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json(manifest()) });
  const body = { minimumRevision: 2, documents: [{ slug: "public", hash: "expected", sensitive: false }, { slug: "private", hash: "private-hash", sensitive: true }], assets: [] };
  try {
    expect((await (await f.request("status", body)).json()).ready).toBe(false);
    f.setStatus({ revision: 2, snapshot: { url: `http://127.0.0.1:${server.port}/snapshot`, hash: manifest().manifestHash } });
    const ready = await f.request("status", body);
    expect(ready.status).toBe(200);
    expect((await ready.json()).ready).toBe(true);
    const stale = await f.request("status", { ...body, documents: [], retired: ["public.mdx"] });
    expect(await stale.json()).toMatchObject({ ready: false, documentMismatches: 1 });
    core.pages.push({ slug: "private", title: "Private", tags: [], description: null, sensitive: true, size: 10, contentHash: "private-hash" });
    f.setStatus({ revision: 2, snapshot: { url: `http://127.0.0.1:${server.port}/snapshot`, hash: manifest().manifestHash } });
    const leaked = await (await f.request("status", body)).json();
    expect(leaked.ready).toBe(false);
    expect(leaked.documentMismatches).toBe(1);
    expect(f.mutations).toEqual([]);
  } finally { server.stop(true); }
});

test("scoped asset registration requires the content-based path", async () => {
  const f = fixture();
  const body = { runId: "scoped:11111111-1111-1111-1111-111111111111", assetPath: "shared.png", kind: "file", contentHash: "a".repeat(16), sizeBytes: 12 };
  expect((await f.request("asset", { ...body, blobUrl: "https://example.test/sites/alpha/files/shared.png" })).status).toBe(400);
  expect(f.mutations).toEqual([]);
  expect((await f.request("asset", { ...body, blobUrl: `https://example.test/sites/alpha/files/${body.contentHash}/shared.png` })).status).toBe(200);
});

test("single-cell assets register like any other public-store asset", async () => {
  const f = fixture();
  const assetPath = "sources/diagnostics/single-cell/manifest.json";
  const body = { siteSlug: "diana", assetPath, contentHash: "same", sizeBytes: 12,
    ownerSlugs: ["sources/diagnostics/single-cell/index"], sensitive: false };
  const publicUrl = `https://store42.public.blob.vercel-storage.com/sites/diana/files/${assetPath}`;
  expect((await f.request("asset", { ...body, blobUrl: publicUrl })).status).toBe(200);
});

test("scoped document hashes are checked before writing", async () => {
  const f = fixture();
  const body = { runId: "scoped:11111111-1111-1111-1111-111111111111", slug: "doc", title: "Title", content: "Source", tags: [], sensitive: false, sensitiveInclude: [], hashFunctionVersion: 3 };
  const hash = crypto.createHash("sha256").update(JSON.stringify({ title: body.title, content: body.content, tags: body.tags, sensitive: body.sensitive, sensitiveInclude: body.sensitiveInclude })).digest("hex").slice(0, 16);
  expect((await f.request("document", { ...body, hash: "incorrect" })).status).toBe(400);
  expect(f.mutations).toEqual([]);
  expect((await f.request("document", { ...body, hash })).status).toBe(200);
  expect(f.mutations[0].args.runId).toBe(body.runId);
  expect(f.mutations[0].args.replaceRawContent).toBe(true);
  // Nothing to redact: the body is stored once and flagged as the raw source.
  expect(f.mutations[0].args.contentIsRaw).toBe(true);
  expect(f.mutations[0].args.rawContent).toBeUndefined();
  expect(f.mutations[0].options.skipQueue).toBe(true);
});


test("reader readiness verifies listed PDFs and images, their manifest hashes, and public asset access", async () => {
  const f = fixture();
  const snapshotWith = (assets: unknown[]) => {
    const core = { schemaVersion: 1, siteSlug: "alpha", scope: "public", compactTree: [], pages: [], assets };
    return { ...core, manifestHash: crypto.createHash("sha256").update(JSON.stringify(core)).digest("hex").slice(0, 24), generatedAt: new Date().toISOString() };
  };
  // A legacy PDF row without a hash, and an image listed with its hash (P11).
  const listed = [
    { kind: "pdf", path: "paper.pdf", contentHash: null, size: null },
    { kind: "file", path: "image.svg", contentHash: "image-hash", size: null },
  ];
  let snapshot = snapshotWith(listed);
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json(snapshot) });
  const publishSnapshot = (next: ReturnType<typeof snapshotWith>) => {
    snapshot = next;
    f.setStatus({ revision: 2, snapshot: { url: `http://127.0.0.1:${server.port}/snapshot`, hash: next.manifestHash } });
  };
  publishSnapshot(snapshot);
  const body = { minimumRevision: 2, documents: [], assets: [
    { path: "paper.pdf", kind: "pdf", hash: "pdf-hash", sensitive: false },
    { path: "image.svg", kind: "file", hash: "image-hash", sensitive: false },
    { path: "private.png", kind: "file", hash: "private-hash", sensitive: true },
    // Data files are not listed in reader manifests; access alone is checked.
    { path: "table.csv", kind: "file", hash: "csv-hash", sensitive: false },
  ] };
  f.visibleAssets.set("paper.pdf", { contentHash: "pdf-hash", blobUrl: "https://fixture/paper" });
  f.visibleAssets.set("image.svg", { contentHash: "image-hash", blobUrl: "https://fixture/image" });
  f.visibleAssets.set("table.csv", { contentHash: "csv-hash", blobUrl: "https://fixture/table" });
  try {
    expect((await (await f.request("status", body)).json()).ready).toBe(true);
    const stale = await f.request("status", { ...body, assets: [], retired: ["paper.pdf", "image.svg"] });
    expect(await stale.json()).toMatchObject({ ready: false, assetMismatches: 2 });
    // The manifest still names the previous image bytes: a versioned URL would cache them.
    publishSnapshot(snapshotWith([listed[0], { ...listed[1], contentHash: "old-image-hash" }]));
    expect((await (await f.request("status", body)).json()).assetMismatches).toBe(1);
    // A public image missing from the manifest is not ready either.
    publishSnapshot(snapshotWith([listed[0]]));
    expect((await (await f.request("status", body)).json()).assetMismatches).toBe(1);
    publishSnapshot(snapshotWith(listed));
    f.visibleAssets.set("private.png", { contentHash: "private-hash", blobUrl: "https://fixture/private" });
    expect((await (await f.request("status", body)).json()).assetMismatches).toBe(1);
    f.visibleAssets.delete("private.png");
    f.visibleAssets.get("image.svg").contentHash = "stale";
    expect((await (await f.request("status", body)).json()).ready).toBe(false);
    f.visibleAssets.delete("image.svg");
    expect((await (await f.request("status", body)).json()).ready).toBe(false);
    expect(f.mutations).toEqual([]);
  } finally { server.stop(true); }
});

test("combined completion verifies the entire owned scope and preserves committed-but-unconfirmed status", async () => {
  const runId = "scoped:11111111-1111-1111-1111-111111111111";
  const documents = Array.from({ length: 33 }, (_, i) => ({ slug: `doc-${i}`, hash: "hash", sensitive: false, sensitiveInclude: [] }));
  const assets = [{ path: "shared.pdf", kind: "pdf", hash: "bytes", sensitive: false, visibilityHash: "visibility", sizeBytes: 42 }];
  const calls: string[] = [];
  let corrupt = false, assetCorrupt = false, active = 0, maxActive = 0, readerFails = false;
  const client = {
    async query(ref: any, args: any): Promise<any> {
      const name = getFunctionName(ref); calls.push(name);
      if (name === "sites:getBySlug") return { publishTokenHash: `sha256:${crypto.createHash("sha256").update("fixture").digest("hex")}`,
        publishRunId: runId, publishLockUntil: Date.now() + 60_000, publishScope: { documents: documents.map(d => d.slug), assets: ["pdf:shared.pdf"] }, config: {} };
      if (name === "documents:publisherState") {
        active++; maxActive = Math.max(maxActive, active);
        await new Promise(resolve => setTimeout(resolve, 1)); active--;
        return { version: 1, documents: args.slugs.map((slug: string) => ({ slug, exists: true, contentHash: "hash", observedHash: corrupt ? "wrong" : "hash", readerContentConsistent: true, hashFunctionVersion: 3, sensitive: false, sensitiveInclude: [] })),
          assets: args.assets.map((asset: any) => ({ ...asset, exists: true, hasBlob: true, hasVisibility: true, contentHash: "bytes", visibilityHash: "visibility", observedVisibilityHash: assetCorrupt ? "wrong" : "visibility", sizeBytes: 42 })) };
      }
      if (name === "sites:publisherStatus") { if (readerFails) throw Error("Reader unavailable"); return { revision: 7, snapshot: null }; }
      throw Error(`Unexpected ${name}`);
    },
    async mutation(ref: any) { calls.push(getFunctionName(ref)); return { revision: 7 }; },
  };
  const body = { siteSlug: "alpha", runId, verification: "content", hashFunctionVersion: 3, documents, assets };
  const request = (overrides: Record<string, unknown> = {}) => handlePublishRequest({ step: "scoped/complete", client: client as never,
    request: new Request("http://localhost/api/publish/scoped/complete", { method: "POST", headers: { Authorization: "Bearer fixture", "X-Publisher-Version": "1" }, body: JSON.stringify({ ...body, ...overrides }) }) });
  expect((await request({ documents: documents.slice(1) })).status).toBe(409);
  expect((await request({ documents: [...documents.slice(1), documents[1]] })).status).toBe(409);
  expect((await request({ verification: "skip" })).status).toBe(400);
  expect((await request({ runId: "scoped:other" })).status).toBe(409);
  expect(calls).not.toContain("sites:finishPublish");
  corrupt = true;
  expect((await request()).status).toBe(500);
  expect(calls).not.toContain("sites:finishPublish");
  corrupt = false; assetCorrupt = true;
  expect((await request()).status).toBe(500);
  expect(calls).not.toContain("sites:finishPublish");
  assetCorrupt = false;
  const response = await request();
  expect(await response.json()).toEqual({ committed: true, revision: 7, ready: false });
  expect(maxActive).toBe(2);
  expect(calls.filter(c => c === "sites:finishPublish")).toHaveLength(1);
  readerFails = true;
  expect(await (await request()).json()).toEqual({ committed: true, revision: 7, ready: false });
  expect(calls).not.toContain("sites:failPublish");
});

test("malformed JSON and non-object bodies are 400s, not 500s", async () => {
  const f = fixture();
  const raw = (step: string, body: string) => handlePublishRequest({ step, client: {} as never,
    request: new Request(`http://localhost/api/publish/${step}`, { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer fixture", "X-Publisher-Version": "1" }, body }),
  });
  for (const step of ["begin", "finish", "asset", "asset-hashes", "document-hashes"]) {
    for (const body of ["{not json", "", "null", "[]", "42"]) {
      expect((await raw(step, body)).status).toBe(400);
    }
  }
  expect(f.mutations).toEqual([]);
});

test("finish rejects non-string deletion lists before any write", async () => {
  for (const body of [{ deletedDocSlugs: "doc" }, { deletedDocSlugs: ["doc", 1] }, { deletedAssetPaths: [{ path: "a.png" }] }]) {
    const f = fixture();
    const response = await f.request("finish", body);
    expect(response.status).toBe(400);
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("arrays of strings");
    expect(f.mutations).toEqual([]);
  }
  const valid = fixture();
  await valid.request("finish", { deletedDocSlugs: ["gone"], deletedAssetPaths: [] });
  expect(valid.mutations.map(m => m.name).slice(0, 2)).toEqual(["documents:deleteBySlug", "sites:finishPublish"]);
});

test("history import validates versions and forwards them to Convex", async () => {
  const f = fixture();
  const version = { title: "Page", content: "old body", tags: ["a"], sensitive: false, versionAt: 1_700_000_000_000, commitSha: "a".repeat(40), commitMessage: "edit" };
  for (const versions of [undefined, [{ ...version, versionAt: "yesterday" }], [{ ...version, commitSha: "not-a-sha" }], Array(201).fill(version)]) {
    expect((await f.request("versions", { slug: "page", versions })).status).toBe(400);
  }
  expect((await f.request("versions", { slug: "page", versions: [version] }, "wrong")).status).toBe(401);
  expect(f.mutations).toEqual([]);
  const imported = await f.request("versions", { slug: "page", versions: [{ ...version, extra: "dropped" }] });
  expect(await imported.json()).toEqual({ found: true, inserted: 1, skipped: 0 });
  expect(f.mutations).toEqual([{ name: "documents:importVersions", args: { siteSlug: "alpha", slug: "page", versions: [version] }, options: undefined }]);
});

test("begin advertises the Convex embedding queue unless rolled back; uploads without vectors only upsert", async () => {
  const manifest = { documents: [{ slug: "valid", hash: "same" }], assets: [] };
  const saved = process.env.PUBLISH_EMBEDDING_QUEUE;
  try {
    delete process.env.PUBLISH_EMBEDDING_QUEUE;
    const scoped = await (await fixture().request("scoped/begin", { dryRun: true, manifest })).json();
    expect(scoped.capabilities).toMatchObject({ complete: 1, embeddingQueue: 1 });
    process.env.PUBLISH_EMBEDDING_QUEUE = "0";
    const rolledBack = await (await fixture().request("scoped/begin", { dryRun: true, manifest })).json();
    expect(rolledBack.capabilities.embeddingQueue).toBeUndefined();
    expect(rolledBack.capabilities.complete).toBe(1);
  } finally {
    if (saved === undefined) delete process.env.PUBLISH_EMBEDDING_QUEUE; else process.env.PUBLISH_EMBEDDING_QUEUE = saved;
  }

  const f = fixture();
  const body = { slug: "doc", title: "Title", content: "Source", tags: [], sensitive: false, sensitiveInclude: [], hash: "legacy" };
  expect((await f.request("document", body)).status).toBe(200);
  expect(f.mutations.map(m => m.name)).toEqual(["documents:upsert"]);
  // A publisher that embedded locally still writes its vector (completing the queued job).
  expect((await f.request("document", { ...body, embedding: [0.1, 0.2] })).status).toBe(200);
  expect(f.mutations.map(m => m.name)).toEqual(["documents:upsert", "documents:upsert", "documents:upsertEmbedding"]);
  expect(f.mutations[2].args).toMatchObject({ slug: "doc", embeddingHash: "legacy" });
});

/** A completing run whose build installs after `pendingPolls` status reads. */
function completionFixture(runId: string, assetCount: number, { pendingPolls = 2, receipt = true } = {}) {
  const documents = [{ slug: "doc", hash: "doc-hash", sensitive: false, sensitiveInclude: [] }];
  const assets = Array.from({ length: assetCount }, (_, i) => ({ path: i % 2 ? `img-${i}.png` : `data-${i}.csv`, kind: "file", hash: `h-${i}`, sensitive: false, visibilityHash: "visibility", sizeBytes: 1 }));
  const calls: Array<{ name: string; args: any }> = [];
  const core = { schemaVersion: 1, siteSlug: "alpha", scope: "public", compactTree: [],
    pages: [{ slug: "doc", title: "Doc", tags: [], description: null, sensitive: false, size: 1, contentHash: "doc-hash" }],
    assets: assets.filter(a => a.path.endsWith(".png")).map(a => ({ kind: "file", path: a.path, contentHash: a.hash, size: null })) };
  const snapshot = { ...core, manifestHash: crypto.createHash("sha256").update(JSON.stringify(core)).digest("hex").slice(0, 24), generatedAt: "fixture" };
  let polls = 0;
  const client = {
    async query(ref: any, args: any): Promise<any> {
      const name = getFunctionName(ref); calls.push({ name, args });
      if (name === "sites:getBySlug") return { publishTokenHash: `sha256:${crypto.createHash("sha256").update("fixture").digest("hex")}`,
        publishRunId: runId, publishLockUntil: Date.now() + 60_000, publishScope: { documents: ["doc"], assets: assets.map(a => `file:${a.path}`) }, config: {} };
      if (name === "documents:publisherState") return { version: 1,
        documents: args.slugs.map((slug: string) => ({ slug, exists: true, contentHash: "doc-hash", observedHash: "doc-hash", readerContentConsistent: true, hashFunctionVersion: 3, sensitive: false, sensitiveInclude: [] })),
        assets: args.assets.map((asset: any) => ({ ...asset, exists: true, hasBlob: true, hasVisibility: true, contentHash: assets.find(a => a.path === asset.path)!.hash, visibilityHash: "visibility", observedVisibilityHash: "visibility", sizeBytes: 1 })) };
      if (name === "sites:publisherStatus") {
        if (polls++ < pendingPolls) return { revision: 4, snapshotRevision: 3, queuedAt: Date.now(), snapshot: null, receipt: null };
        return { revision: 4, snapshotRevision: 4, queuedAt: 0, snapshot: { url: "https://snapshot.invalid/manifest", hash: snapshot.manifestHash },
          receipt: receipt ? { revision: 4, hash: snapshot.manifestHash, documents: ["doc"], documentHashes: ["doc-hash"],
            assets: assets.map(a => `file:${a.path}`), assetHashes: assets.map(a => a.path.endsWith(".png") ? a.hash : null) } : null };
      }
      if (name === "documents:publisherAssetReadiness") return args.assets.map((asset: any) => ({ contentHash: assets.find(a => a.path === asset.path)!.hash, hasBlob: true }));
      throw Error(`Unexpected ${name}`);
    },
    async mutation(ref: any) { calls.push({ name: getFunctionName(ref), args: null }); return { revision: 4 }; },
  };
  const complete = () => handlePublishRequest({ step: "scoped/complete", client: client as never,
    request: new Request("http://localhost/api/publish/scoped/complete", { method: "POST", headers: { Authorization: "Bearer fixture", "X-Publisher-Version": "1" },
      body: JSON.stringify({ siteSlug: "alpha", runId, verification: "content", hashFunctionVersion: 3, documents, assets }) }) });
  return { calls, complete, snapshot };
}

test("scoped/complete waits for the build's receipt and answers ready without fetching the snapshot", async () => {
  const runId = "scoped:a4a4a4a4-0000-4000-8000-000000000001";
  const f = completionFixture(runId, 3);
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => { fetches++; throw Error("snapshot must not be fetched"); }) as unknown as typeof fetch;
  try {
    const response = await f.complete();
    expect(await response.json()).toEqual({ committed: true, revision: 4, ready: true, documentMismatches: 0, assetMismatches: 0, readiness: "receipt" });
  } finally { globalThis.fetch = realFetch; }
  expect(fetches).toBe(0);
  const statuses = f.calls.filter(c => c.name === "sites:publisherStatus");
  expect(statuses).toHaveLength(3);
  expect(statuses.every(c => c.args.runId === runId)).toBe(true);
});

test("scoped/complete falls back to the snapshot download when no receipt was written", async () => {
  const runId = "scoped:a4a4a4a4-0000-4000-8000-000000000002";
  const f = completionFixture(runId, 3, { pendingPolls: 0, receipt: false });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => Response.json(f.snapshot) });
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = ((url: string) => { fetches++; return realFetch(`http://127.0.0.1:${server.port}/snapshot`); }) as unknown as typeof fetch;
  try {
    expect(await (await f.complete()).json()).toEqual({ committed: true, revision: 4, ready: true, documentMismatches: 0, assetMismatches: 0, readiness: "download" });
  } finally { globalThis.fetch = realFetch; void server.stop(true); }
  expect(fetches).toBe(1);
});

test("a 1000-asset scope checks public asset access in at most 8 batched queries", async () => {
  const runId = "scoped:a4a4a4a4-0000-4000-8000-000000000003";
  const f = completionFixture(runId, 1000, { pendingPolls: 0 });
  expect(await (await f.complete()).json()).toMatchObject({ ready: true, readiness: "receipt", assetMismatches: 0 });
  const assetQueries = f.calls.filter(c => c.name === "documents:publisherAssetReadiness");
  expect(assetQueries.length).toBeLessThanOrEqual(8);
  expect(assetQueries.flatMap(c => c.args.assets)).toHaveLength(1000);
  expect(f.calls.some(c => c.name === "documents:getFileAssetByPath" || c.name === "documents:getPdfAssetByPath")).toBe(false);
});
