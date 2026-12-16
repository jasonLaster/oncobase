import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import { api } from "../_generated/api";
import schema from "../schema";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { hashDocument } from "../../../../packages/oncobase/src/walk-vault";
import { drainScheduled } from "./drain-scheduled.testutil";

test("publisher state verifies actual raw content, preserves tenants/tombstones, and returns no bodies", async () => {
  const unauthed = convexTest(schema, {
    "../documents.ts": () => import("../documents"),
    "../_generated/server.js": () => import("../_generated/server"),
  });
  const t = unauthed.withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  const doc = { title: "fixture", content: "PRIVATE_RAW_BODY", tags: ["test"], sensitive: true, sensitiveInclude: ["team"] };
  const hash = hashDocument(doc);
  await t.run(async ctx => {
    const makeSite = (slug: string) => ctx.db.insert("sites", {
      slug, name: slug, ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
      config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false, piiPatterns: ["/PRIVATE_RAW_BODY/g=>REDACTED_BODY"] },
      quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
    });
    const a = await makeSite("alpha"), b = await makeSite("beta");
    const stored = { ...doc, rawContent: doc.content, content: "REDACTED_BODY", contentHash: hash, updatedAt: 1, siteId: a };
    await ctx.db.insert("documents", { ...stored, slug: "valid" });
    await ctx.db.insert("documents", { ...stored, slug: "corrupt", rawContent: "different" });
    await ctx.db.insert("documents", { ...stored, slug: "large", rawContent: undefined });
    await ctx.db.insert("documents", { ...stored, slug: "deleted", deletedAt: 1 });
    await ctx.db.insert("documents", { ...stored, slug: "other", siteId: b });
    await ctx.db.insert("fileAssets", { siteId: a, path: "shared.png", blobUrl: "https://example.test/file", sizeBytes: 12, uploadedAt: 1,
      contentHash: "asset-hash", ownerSlugs: ["valid"], sensitive: true, sensitiveInclude: ["team"], visibilityHash: "incorrect" });
  });
  const args = { siteSlug: "alpha", slugs: ["valid", "corrupt", "large", "deleted", "other", "missing"], assets: [{ path: "shared.png", kind: "file" as const }] };
  await expect(unauthed.query(api.documents.publisherState, args)).rejects.toThrow("Unauthorized");
  const state = await t.query(api.documents.publisherState, args);
  expect(state.documents[0].observedHash).toBe(hash);
  expect(state.documents[0].readerContentConsistent).toBe(true);
  expect(state.documents[1].readerContentConsistent).toBe(false);
  expect(state.documents[1].observedHash).not.toBe(hash);
  expect(state.documents[2].observedHash).toBeNull();
  expect(state.documents.slice(3).every(doc => !doc.exists)).toBe(true);
  expect(state.assets[0].observedVisibilityHash).not.toBe("incorrect");
  expect(state.assets[0].hasVisibility).toBe(true);
  expect(JSON.stringify(state)).not.toContain("PRIVATE_RAW_BODY");
  expect(JSON.stringify(state)).not.toContain("REDACTED_BODY");
  expect(JSON.stringify(state)).not.toContain("https://");
  await expect(t.query(api.documents.publisherState, { ...args, slugs: Array(17).fill("valid") })).rejects.toThrow("exceeds limit");
});

test("an unredacted body is stored once and still passes content verification", async () => {
  const t = convexTest(schema, {
    "../documents.ts": () => import("../documents"),
    "../_generated/server.js": () => import("../_generated/server"),
  }).withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  await t.run(ctx => ctx.db.insert("sites", {
    slug: "alpha", name: "alpha", ownerEmail: "fixture@example.test", status: "active", domains: [], publishTokenHash: "fixture",
    config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false, piiPatterns: ["/SECRET/g=>[redacted]"] },
    quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
  }));
  // 801 KB: twice this would exceed the 950 KB raw-copy cap.
  const doc = { title: "large", content: "x".repeat(801_000), tags: [], sensitive: false, sensitiveInclude: [] };
  const hash = hashDocument(doc);
  const upsert = (extra: Record<string, unknown>) => t.mutation(api.documents.upsert, {
    siteSlug: "alpha", slug: "large", title: doc.title, content: doc.content, tags: doc.tags, sensitive: false,
    sensitiveInclude: [], contentHash: hash, hashFunctionVersion: 3, replaceRawContent: true, ...extra,
  });
  const verify = () => t.query(api.documents.publisherState, { siteSlug: "alpha", slugs: ["large"], assets: [] });

  await upsert({ contentIsRaw: true });
  // eslint-disable-next-line no-restricted-syntax -- Test oracle reads the single fixture site's rows.
  const row = await t.run(ctx => ctx.db.query("documents").first());
  expect(row?.rawContent).toBeUndefined();
  expect(row?.contentIsRaw).toBe(true);
  // eslint-disable-next-line no-restricted-syntax -- Test oracle reads the single fixture site's rows.
  const meta = await t.run(ctx => ctx.db.query("documentMeta").first());
  expect(meta?.hasRawContent).toBe(true);
  const [state] = (await verify()).documents;
  expect(state.exists && state.observedHash).toBe(hash);
  expect(state.exists && state.readerContentConsistent).toBe(true);
  // Same input again is a no-op.
  expect(await upsert({ contentIsRaw: true })).toEqual({ skipped: true });

  // A publisher that no longer flags the body drops the claim, so verification can't pass on stale data.
  await upsert({});
  expect((await verify()).documents[0]).toMatchObject({ observedHash: null });
  await drainScheduled(t);
});
