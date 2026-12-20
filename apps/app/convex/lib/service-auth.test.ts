import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api, internal } from "../_generated/api";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { conversationGateVersion } from "./conversationAuth";
import * as conversations from "../conversations";
import * as documents from "../documents";
import * as sites from "../sites";
import * as users from "../users";
import * as access from "../access";
import * as dicom from "../dicom";
import * as imageAnnotations from "../imageAnnotations";
import * as commentRooms from "../commentRooms";
import * as guestNames from "../guestNames";
import * as migrations from "../migrations";
import * as manifestChunks from "../manifestChunks";
import * as pathology from "../pathology";
import * as manifestCache from "../manifestCache";
import * as prefetch from "../prefetch";
import * as pageShares from "../pageShares";
import * as adminStats from "../adminStats";
import * as wikiEdits from "../wikiEdits";

export const serviceIdentity = { issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" };
const modules = { "../conversations.ts": () => import("../conversations"), "../documents.ts": () => import("../documents"), "../sites.ts": () => import("../sites"), "../users.ts": () => import("../users"),
  "../_generated/server.js": () => import("../_generated/server") };

test("every server-only public handler denies before reading or mutating data", async () => {
  let checked = 0;
  for (const module of [documents, sites, users, access, dicom, imageAnnotations, commentRooms, guestNames, migrations, conversations, manifestCache, manifestChunks, pathology, prefetch, pageShares, adminStats, wikiEdits]) {
    for (const exported of Object.values(module)) {
      const fn = exported as { isPublic?: boolean; _handler?: (ctx: unknown, args: unknown) => unknown };
      if (!fn.isPublic || !fn._handler) continue;
      for (const identity of [null, { ...serviceIdentity, issuer: "https://untrusted.test" }, { ...serviceIdentity, subject: "browser" }, { ...serviceIdentity, role: "reader" }]) {
        let reads = 0;
        const ctx = { auth: { getUserIdentity: async () => identity }, get db() { reads++; throw new Error("Data accessed before authorization"); } };
        await expect(Promise.resolve().then(() => fn._handler!(ctx, {}))).rejects.toThrow("Unauthorized");
        expect(reads).toBe(0);
      }
      checked++;
    }
  }
  // +3: sites.gate, manifestCache.knownState, access.sessionManifestOverlay; -8: retired epicFhir; +11: wikiEdits;
  // +3: documents.listVersions, getVersion, importVersions (page history).
  // +1: users.signInWithGoogle.
  // +3: dicom.retiredImages, retiredSeries, purgeRetired.
  // 129 existing service endpoints plus three chunk, five slide, and three DICOM retirement endpoints.
  expect(checked).toBe(140);
});

test("document reads, legacy bulk reads, sensitive flag and hash lookups require a verified service identity", async () => {
  const t = convexTest(schema, modules);
  await t.run(async ctx => {
    const siteId = await ctx.db.insert("sites", { slug: "alpha", name: "Alpha", domains: ["alpha.test"], ownerEmail: "fixture@test.invalid", status: "active", publishTokenHash: "not-a-real-token",
      config: { passwordGate: true, passwordHash: "not-a-real-password-hash", enableChat: false, enableComments: false, enableDownloads: false }, quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1 });
    for (const sensitive of [false, true]) await ctx.db.insert("documents", { siteId, slug: sensitive ? "restricted" : "index", title: "Fixture", content: sensitive ? "RESTRICTED_FIXTURE" : "PUBLIC_FIXTURE", rawContent: "RAW_FIXTURE", contentHash: "fixture-hash", tags: [], sensitive, updatedAt: 1 });
  });
  await expect(t.query(api.documents.getBySlug, { siteSlug: "alpha", slug: "restricted", includeSensitive: true, rawContentSessionTokenHash: "forged" })).rejects.toThrow("Unauthorized");
  await expect(t.query(api.documents.listPageWithContent, { siteSlug: "alpha", cursor: null, numItems: 10, includeSensitive: true })).rejects.toThrow("Unauthorized");
  await expect(t.query(api.documents.listSearchPages, { siteSlug: "alpha", partition: 1, from: null, to: null, cursor: null })).rejects.toThrow("Unauthorized");
  await expect(t.query(api.sites.getBySlug, { slug: "alpha" })).rejects.toThrow("Unauthorized");
  await expect(t.query(api.sites.getByHost, { host: "alpha.test" })).rejects.toThrow("Unauthorized");
  await expect(t.query(api.users.getByEmailForAuth, { siteSlug: "alpha", email: "fixture@test.invalid" })).rejects.toThrow("Unauthorized");
  const service = t.withIdentity(serviceIdentity);
  expect((await service.query(api.documents.getBySlug, { siteSlug: "alpha", slug: "index" }))?.content).toBe("PUBLIC_FIXTURE");
  expect(await service.query(api.documents.getBySlug, { siteSlug: "alpha", slug: "restricted" })).toBeNull();
  expect((await service.query(api.documents.getBySlug, { siteSlug: "alpha", slug: "index" }))?.content).not.toBe("RAW_FIXTURE");
  const site = await service.query(api.sites.getBySlug, { slug: "alpha" });
  const browserIdentity = { issuer: SERVICE_ISSUER, subject: "wiki-browser:alpha", role: "wiki-conversations", siteSlug: "alpha", gateVersion: conversationGateVersion(site!) };
  const browser = t.withIdentity(browserIdentity);
  expect(await browser.query(api.conversations.list, { siteSlug: "alpha" })).toEqual([]);
  await expect(browser.query(api.documents.getBySlug, { siteSlug: "alpha", slug: "index" })).rejects.toThrow("Unauthorized");
  await expect(browser.query(api.sites.getBySlug, { slug: "alpha" })).rejects.toThrow("Unauthorized");
  await expect(browser.query(api.conversations.list, { siteSlug: "beta" })).rejects.toThrow("Unauthorized");
  await t.run(ctx => ctx.db.patch(site!._id, { config: { ...site!.config, passwordHash: "rotated-fixture" } }));
  await expect(browser.query(api.conversations.list, { siteSlug: "alpha" })).rejects.toThrow("Unauthorized");
  const manifest = await t.query(internal.documents.internal_listManifestPage, { siteSlug: "alpha", cursor: null, numItems: 10 });
  expect(manifest.page.map(p => p.slug)).toEqual(["index"]);
});

test("snapshot and prefetch functions take the service JWT, or for one deploy the legacy secret", async () => {
  const saved = process.env.WIKI_PREFETCH_SECRET;
  const secret = "synthetic-legacy-prefetch-secret-000000000000";
  process.env.WIKI_PREFETCH_SECRET = secret;
  try {
    const t = convexTest(schema, { ...modules, "../manifestCache.ts": () => import("../manifestCache"), "../prefetch.ts": () => import("../prefetch") });
    await t.run(ctx => ctx.db.insert("sites", { slug: "alpha", name: "Alpha", domains: [], ownerEmail: "fixture@test.invalid", status: "active", publishTokenHash: "fixture",
      config: { passwordGate: false, enableChat: false, enableComments: false, enableDownloads: false }, quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1 }));
    await expect(t.query(api.manifestCache.current, { siteSlug: "alpha" })).rejects.toThrow("Unauthorized");
    await expect(t.query(api.prefetch.priorities, { siteSlug: "alpha", serverSecret: secret.slice(0, -1) })).rejects.toThrow("Unauthorized");
    await expect(t.mutation(api.manifestCache.requestBuild, { siteSlug: "alpha", serverSecret: "short" })).rejects.toThrow("Unauthorized");
    expect(await t.query(api.manifestCache.current, { siteSlug: "alpha", serverSecret: secret })).toBeNull();
    const service = t.withIdentity(serviceIdentity);
    expect(await service.query(api.manifestCache.current, { siteSlug: "alpha" })).toBeNull();
    expect(await service.query(api.prefetch.priorities, { siteSlug: "alpha" })).toEqual([]);
    await service.mutation(api.prefetch.recordVisit, { siteSlug: "alpha", slug: "missing" });
    const browser = t.withIdentity({ ...serviceIdentity, subject: "wiki-browser:alpha", role: "wiki-conversations" });
    await expect(browser.query(api.manifestCache.current, { siteSlug: "alpha" })).rejects.toThrow("Unauthorized");
  } finally {
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
    else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});
