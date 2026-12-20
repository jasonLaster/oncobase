import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { api } from "../_generated/api";
import { SERVICE_ISSUER, SERVICE_SUBJECT } from "./serviceAuth";
import { legacyStudy, legacyArchive, releasedImage } from "../../shared/dicom-release";

test("path boundaries keep current, adjacent and QA namespaces out of purge", () => {
  expect(legacyStudy("3-13 - Biopsy/export/image.dcm")).toBe("03-13-breast-biopsy");
  for (const path of ["4-10 biopsy/archive/../image", "4-10 biopsy-extra/image", "03-27-petct/unrelated/image.dcm",
    "clean-v1/04-10-axilla-biopsy/dicoms/000001.dcm", "4-10 biopsy/playwright-parity-a"]) {
    expect(legacyStudy(path)).toBeUndefined();
  }
  expect(releasedImage("clean-v1/04-10-axilla-biopsy/dicoms/000001.dcm")).toBe(true);
  expect(releasedImage("clean-v1/unknown/dicoms/000001.dcm")).toBe(false);
  expect(legacyArchive("diagnostics/viewer-upload/clean-v1/05-10-petct/source-files.zip")).toBe(false);
  expect(legacyArchive("diagnostics/viewer-upload/05-10-petct/source-files.zip")).toBe(true);
});

test("retirement requires service identity, same-site replacement, unchanged rows and no children", async () => {
  const publicClient = convexTest(schema, {
    "../dicom.ts": () => import("../dicom"),
    "../_generated/server.js": () => import("../_generated/server"),
  });
  const t = publicClient.withIdentity({ issuer: SERVICE_ISSUER, subject: SERVICE_SUBJECT, role: "backend-service" });
  const cleanUrl = "https://fixture.public.blob.vercel-storage.com/sites/diana/dicom/clean-v1/02-20-ultrasound/dicoms/000001.dcm";
  const { old, other, fresh, orphan, parent } = await t.run(async ctx => {
    const site = (slug: string) => ctx.db.insert("sites", {
      slug, name: slug, ownerEmail: "example@example.test", status: "active", domains: [], publishTokenHash: "fixture",
      config: { enableChat: false, enableComments: false, enableDownloads: false, passwordGate: false, previewSeedSlugs: [] },
      quotas: { monthlyOpenAITokens: 0, blobBytes: 0 }, createdAt: 1, updatedAt: 1,
    });
    const siteId = await site("diana");
    const otherId = await site("another");
    const dir = "02-20-ultrasound/dicoms";
    const series = { siteId, label: "test", imageCount: 1, uploadedAt: 1, updatedAt: 1 };
    const parent = await ctx.db.insert("dicomSeries", { ...series, seriesKey: "old", relativeDirectory: dir });
    await ctx.db.insert("dicomSeries", { ...series, seriesKey: "fresh", relativeDirectory: `clean-v1/${dir}` });
    const image = { siteId, path: `${dir}/old.dcm`, seriesKey: "old", fileName: "old.dcm", sizeBytes: 1, uploadedAt: 1, blobUrl: "fixture" };
    return {
      parent,
      old: await ctx.db.insert("dicomImages", image),
      other: await ctx.db.insert("dicomImages", { ...image, siteId: otherId }),
      fresh: await ctx.db.insert("dicomImages", { ...image, path: `clean-v1/${dir}/000001.dcm`, seriesKey: "fresh", blobUrl: cleanUrl }),
      orphan: await ctx.db.insert("dicomImages", { ...image, seriesKey: "gone", path: `${dir}/orphan.dcm`, deletedAt: 1 }),
    };
  });
  const get = (path: string) => t.query(api.dicom.getImageByPath, { siteSlug: "diana", path });
  expect(await get("02-20-ultrasound/dicoms/old.dcm")).toBeNull();
  expect((await get("clean-v1/02-20-ultrasound/dicoms/000001.dcm"))?._id).toBe(fresh);
  await t.run(ctx => ctx.db.patch(fresh, { seriesKey: "orphan" }));
  expect(await get("clean-v1/02-20-ultrasound/dicoms/000001.dcm")).toBeNull();
  await t.run(ctx => ctx.db.patch(fresh, { seriesKey: "fresh" }));
  await t.run(ctx => ctx.db.patch(fresh, { blobUrl: cleanUrl.replace("clean-v1/", "") }));
  expect(await get("clean-v1/02-20-ultrasound/dicoms/000001.dcm")).toBeNull();
  await t.run(ctx => ctx.db.patch(fresh, { blobUrl: cleanUrl }));
  const { page } = await t.query(api.dicom.retiredImages, { cursor: null });
  expect(new Set(page.map(row => row._id))).toEqual(new Set([old, orphan]));
  const item = (id: typeof old) => ({ id, url: "fixture", uploadedAt: 1 });
  const batch = { replacementKey: "fresh", images: [item(old)], series: [] };
  await expect(publicClient.mutation(api.dicom.purgeRetired, batch)).rejects.toThrow();
  await expect(t.mutation(api.dicom.purgeRetired, { ...batch, replacementKey: "absent" })).rejects.toThrow();
  for (const invalid of [item(other), { ...item(fresh), url: cleanUrl }, { ...item(old), uploadedAt: 0 }]) {
    await expect(t.mutation(api.dicom.purgeRetired, { ...batch, images: [item(old), invalid] })).rejects.toThrow();
  }
  const series = [{ id: parent, updatedAt: 1 }];
  await expect(t.mutation(api.dicom.purgeRetired, { ...batch, images: [], series })).rejects.toThrow();
  await t.mutation(api.dicom.purgeRetired, { ...batch, images: [item(old), item(orphan)], series });
  expect((await t.query(api.dicom.retiredImages, { cursor: null })).page).toEqual([]);
  expect(await t.query(api.dicom.retiredSeries, {})).toEqual([]);
  expect(await t.run(ctx => ctx.db.get(fresh))).not.toBeNull();
  expect(await t.run(ctx => ctx.db.get(other))).not.toBeNull();
});
