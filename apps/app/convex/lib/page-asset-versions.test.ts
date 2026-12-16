import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { drainScheduled } from "./drain-scheduled.testutil";
import { changedImageOwners } from "./pageAssetVersions";

function setup() {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../documents"),
    "../sites.ts": () => import("../sites"),
    "../_generated/server.js": () => import("../_generated/server"),
  }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  return t;
}

async function site(t: ReturnType<typeof setup>) {
  return t.run(ctx => ctx.db.insert("sites", {
    slug: "fixture", name: "fixture", ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1, manifestRevision: 10,
  }));
}

const image = (path: string, contentHash: string, ownerSlugs: string[], sensitive = false) =>
  ({ kind: "file" as const, path, blobUrl: `https://example.test/${contentHash}`, sizeBytes: 1, contentHash, ownerSlugs, sensitive });

test("an image write stamps and journals exactly the public pages whose bodies change", async () => {
  const t = setup();
  const siteId = await site(t);
  const runId = "scoped:44444444-4444-4444-4444-444444444444";
  const many = Array.from({ length: 65 }, (_, i) => `hub-${i}`);
  const assets = ["file:img/a.png", "file:data.csv", "file:secret.png", "file:hub.png"];
  // eslint-disable-next-line no-restricted-syntax -- Test oracle reads the single fixture site's journal.
  const journal = async () => (await t.run(ctx => ctx.db.query("publishChanges").collect())).map(entry => `${entry.kind}:${entry.key}`).sort();
  const versions = async () => Object.fromEntries((await t.query(internal.documents.internal_listPageAssetVersionsPage, { siteSlug: "fixture", cursor: null, numItems: 100 }))
    .page.map(row => [row.slug, row.version]));
  let changed: boolean | undefined;
  const run = async (write: () => Promise<unknown>) => {
    await t.mutation(api.sites.beginPublish, { slug: "fixture", runId, scope: { documents: [], assets } });
    await write();
    const entries = await journal();
    changed = (await t.run(ctx => ctx.db.get(siteId)))!.publishRunChanged;
    await t.mutation(api.sites.finishPublish, { slug: "fixture", runId });
    await t.mutation(internal.sites.cleanupPublishChanges, { siteId, runId });
    return entries;
  };
  const upsert = (...rows: ReturnType<typeof image>[]) => () => t.mutation(api.documents.upsertAssets, { siteSlug: "fixture", runId, assets: rows });

  // First upload: both owners' bodies gain the hash. No asset key: images are not manifest assets.
  expect(await run(upsert(image("img/a.png", "h1", ["a", "b"])))).toEqual(["document:a", "document:b"]);
  const first = await versions();
  expect(Object.keys(first)).toEqual(["a", "b"]);
  // Re-uploading identical bytes, a data file or an image too shared to version: nothing.
  expect(await run(upsert(image("img/a.png", "h1", ["a", "b"]), image("data.csv", "c1", ["a"]), image("hub.png", "x", many)))).toEqual([]);
  expect(changed).toBe(false);
  // A new hash with one owner dropped: both bodies change; versions move.
  expect(await run(upsert(image("img/a.png", "h2", ["a"])))).toEqual(["document:a", "document:b"]);
  const second = await versions();
  expect(second.a).not.toBe(first.a);
  expect(second.b).not.toBe(first.b);
  // A restricted image shows in no public body, but the signed-in overlay lists it.
  expect(await run(upsert(image("secret.png", "s1", ["a"], true)))).toEqual(["asset:file:secret.png"]);
  expect(await versions()).toEqual(second);
  await drainScheduled(t);
});

test("owners of a too-shared image are never stamped; crossing the limit stamps the side still versioned", () => {
  const many = Array.from({ length: 65 }, (_, i) => `p${i}`);
  expect(changedImageOwners("x.png", { contentHash: "1", ownerSlugs: many, sensitive: false }, { contentHash: "2", ownerSlugs: many, sensitive: false })).toEqual([]);
  expect(changedImageOwners("x.png", { contentHash: "1", ownerSlugs: ["p0"], sensitive: false }, { contentHash: "1", ownerSlugs: many, sensitive: false })).toEqual(["p0"]);
  expect(changedImageOwners("x.csv", null, { contentHash: "1", ownerSlugs: ["p0"], sensitive: false })).toEqual([]);
});

test("page bodies get only their own public images' hashes, and only for public pages", async () => {
  const t = setup();
  const siteId = await site(t);
  const row = { siteId, blobUrl: "https://example.test/x", sizeBytes: 1, uploadedAt: 1 };
  await t.run(async ctx => {
    await ctx.db.insert("documents", { siteId, slug: "wiki/a", title: "a", content: "x", tags: [], sensitive: false, updatedAt: 1 });
    await ctx.db.insert("documents", { siteId, slug: "private/p", title: "p", content: "x", tags: [], sensitive: true, updatedAt: 1 });
    await ctx.db.insert("fileAssets", { ...row, path: "wiki/img/a.png", contentHash: "a1", ownerSlugs: ["wiki/a"], sensitive: false });
    await ctx.db.insert("fileAssets", { ...row, path: "wiki/img/other.png", contentHash: "o1", ownerSlugs: ["wiki/other"], sensitive: false });
    await ctx.db.insert("fileAssets", { ...row, path: "wiki/img/secret.png", contentHash: "s1", ownerSlugs: ["wiki/a"], sensitive: true });
    await ctx.db.insert("fileAssets", { ...row, path: "wiki/img/legacy.png", contentHash: "l1" });
    await ctx.db.insert("fileAssets", { ...row, path: "private/p.png", contentHash: "p1", ownerSlugs: ["private/p"], sensitive: false });
    await ctx.db.insert("pageAssetVersions", { siteId, slug: "wiki/a", version: "va", updatedAt: 1 });
    await ctx.db.insert("pageAssetVersions", { siteId, slug: "private/p", version: "vp", updatedAt: 1 });
  });
  const paths = ["wiki/img/a.png", "wiki/img/other.png", "wiki/img/secret.png", "wiki/img/legacy.png", "wiki/img/missing.png", "wiki/notes.pdf"];
  expect(await t.query(api.documents.pageAssets, { siteSlug: "fixture", pages: [
    { slug: "wiki/a", paths }, { slug: "private/p", paths: ["private/p.png"] }, { slug: "missing", paths },
  ] })).toEqual([
    { slug: "wiki/a", version: "va", hashes: [["wiki/img/a.png", "a1"]] },
    { slug: "private/p", version: null, hashes: [] },
    { slug: "missing", version: null, hashes: [] },
  ]);
  await expect(t.query(api.documents.pageAssets, { siteSlug: "fixture", pages: Array.from({ length: 33 }, (_, i) => ({ slug: `p${i}`, paths: [] })) })).rejects.toThrow("limit");
  // The delta reads the same version with the page entry.
  expect(await t.query(internal.documents.internal_publisherManifestPages, { siteSlug: "fixture", slugs: ["wiki/a", "private/p"] }))
    .toEqual([expect.objectContaining({ slug: "wiki/a", assetsVersion: "va" }), null]);
  await drainScheduled(t);
});
