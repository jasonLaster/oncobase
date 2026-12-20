/* eslint-disable no-restricted-syntax */
import { legacyStudy, releasedBlob, releasedImage } from "../shared/dicom-release";
import { v } from "convex/values";

import { mutation, query, type MutationCtx, type QueryCtx } from "./lib/serviceFunctions";
import { requireSite, rowBelongsToSite, type SiteCtx } from "./lib/site";

type AnyCtx = QueryCtx | MutationCtx;

async function findSeriesByKey(ctx: AnyCtx, site: SiteCtx, seriesKey: string) {
  if (site.siteId) {
    const scoped = await ctx.db
      .query("dicomSeries")
      .withIndex("by_site_series_key", (q) =>
        q.eq("siteId", site.siteId!).eq("seriesKey", seriesKey),
      )
      .first();
    if (scoped) return scoped;
  }

  const legacy = await ctx.db
    .query("dicomSeries")
    .withIndex("by_series_key", (q) => q.eq("seriesKey", seriesKey))
    .first();
  if (legacy && rowBelongsToSite(legacy, site)) return legacy;
  return null;
}

async function findImageByPath(ctx: AnyCtx, site: SiteCtx, path: string) {
  if (site.siteId) {
    const scoped = await ctx.db
      .query("dicomImages")
      .withIndex("by_site_path", (q) => q.eq("siteId", site.siteId!).eq("path", path))
      .first();
    if (scoped) return scoped;
  }

  const legacy = await ctx.db
    .query("dicomImages")
    .withIndex("by_path", (q) => q.eq("path", path))
    .first();
  if (legacy && rowBelongsToSite(legacy, site)) return legacy;
  return null;
}

const optionalString = v.optional(v.string());
const optionalNumber = v.optional(v.number());

export const listSeries = query({
  args: {
    siteSlug: v.optional(v.string()),
    relativeDirectoryIncludes: v.optional(v.string()),
    includeImages: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    { siteSlug, relativeDirectoryIncludes, includeImages = true },
  ) => {
    const site = await requireSite(ctx, siteSlug);
    if (!site.siteId) return [];

    const seriesRows = await ctx.db
      .query("dicomSeries")
      .withIndex("by_site_updated", (q) => q.eq("siteId", site.siteId!))
      .collect();

    const directoryNeedle = relativeDirectoryIncludes?.trim().toLowerCase();
    const activeSeries = seriesRows
      .filter((row) => rowBelongsToSite(row, site) && !row.deletedAt)
      .filter(
        (row) =>
          !directoryNeedle ||
          row.relativeDirectory.toLowerCase().includes(directoryNeedle),
      )
      .sort(
        (a, b) =>
          (b.studyDate ?? "").localeCompare(a.studyDate ?? "") ||
          (a.seriesNumber ?? Number.MAX_SAFE_INTEGER) -
            (b.seriesNumber ?? Number.MAX_SAFE_INTEGER) ||
          a.relativeDirectory.localeCompare(b.relativeDirectory),
      );

    if (!includeImages) {
      return activeSeries.map((row) => ({ ...row, images: [] }));
    }

    return Promise.all(activeSeries.map(async (row) => {
      const images = await ctx.db
        .query("dicomImages")
        .withIndex("by_site_series", (q) =>
          q.eq("siteId", site.siteId!).eq("seriesKey", row.seriesKey),
        )
        .collect();

      return {
        ...row,
        images: images
          .filter((image) => rowBelongsToSite(image, site) && !image.deletedAt)
          .sort(
            (a, b) =>
              (a.imagePosition ?? a.instanceNumber ?? Number.MAX_SAFE_INTEGER) -
                (b.imagePosition ?? b.instanceNumber ?? Number.MAX_SAFE_INTEGER) ||
              a.path.localeCompare(b.path, undefined, { numeric: true }),
          ),
      };
    }));
  },
});

export const listSeriesImages = query({
  args: {
    siteSlug: v.optional(v.string()),
    seriesKey: v.string(),
  },
  handler: async (ctx, { siteSlug, seriesKey }) => {
    const site = await requireSite(ctx, siteSlug);
    const series = await findSeriesByKey(ctx, site, seriesKey);
    if (!series || series.deletedAt) return [];

    const images = await ctx.db
      .query("dicomImages")
      .withIndex("by_site_series", (q) =>
        q.eq("siteId", site.siteId!).eq("seriesKey", seriesKey),
      )
      .collect();

    return images
      .filter((image) => rowBelongsToSite(image, site) && !image.deletedAt)
      .sort(
        (a, b) =>
          (a.imagePosition ?? a.instanceNumber ?? Number.MAX_SAFE_INTEGER) -
            (b.imagePosition ?? b.instanceNumber ?? Number.MAX_SAFE_INTEGER) ||
          a.path.localeCompare(b.path, undefined, { numeric: true }),
      );
  },
});

export const getImageByPath = query({
  args: {
    siteSlug: v.optional(v.string()),
    path: v.string(),
  },
  handler: async (ctx, { siteSlug, path }) => {
    const site = await requireSite(ctx, siteSlug);
    if (site.siteSlug === "diana" && !releasedImage(path)) return null;
    const image = await findImageByPath(ctx, site, path);
    if (!image || image.deletedAt) return null;
    if (site.siteSlug === "diana") {
      if (!releasedBlob(path, image.blobUrl)) return null;
      const parent = await findSeriesByKey(ctx, site, image.seriesKey);
      if (!parent || parent.deletedAt || parent.relativeDirectory !== path.slice(0, path.lastIndexOf("/"))) return null;
    }
    return image;
  },
});

export const upsertSeriesWithImages = mutation({
  args: {
    siteSlug: v.optional(v.string()),
    series: v.object({
      seriesKey: v.string(),
      label: v.string(),
      relativeDirectory: v.string(),
      modality: optionalString,
      studyDescription: optionalString,
      seriesDescription: optionalString,
      studyDate: optionalString,
      seriesNumber: optionalNumber,
    }),
    images: v.array(
      v.object({
        path: v.string(),
        fileName: v.string(),
        blobUrl: v.string(),
        sizeBytes: v.number(),
        contentHash: optionalString,
        instanceNumber: optionalNumber,
        imagePosition: optionalNumber,
        rows: optionalNumber,
        columns: optionalNumber,
        pixelSpacing: v.optional(v.array(v.number())),
      }),
    ),
  },
  handler: async (ctx, { siteSlug, series, images }) => {
    const site = await requireSite(ctx, siteSlug);
    if (!site.siteId) {
      throw new Error(`site ${site.siteSlug} not found`);
    }

    const now = Date.now();
    const existingSeries = await findSeriesByKey(ctx, site, series.seriesKey);
    if (existingSeries) {
      await ctx.db.patch(existingSeries._id, {
        ...series,
        siteId: site.siteId,
        imageCount: images.length,
        updatedAt: now,
        deletedAt: undefined,
      });
    } else {
      await ctx.db.insert("dicomSeries", {
        ...series,
        siteId: site.siteId,
        imageCount: images.length,
        uploadedAt: now,
        updatedAt: now,
      });
    }

    let upsertedImages = 0;
    for (const image of images) {
      const existingImage = await findImageByPath(ctx, site, image.path);
      if (existingImage) {
        await ctx.db.patch(existingImage._id, {
          ...image,
          siteId: site.siteId,
          seriesKey: series.seriesKey,
          uploadedAt: now,
          deletedAt: undefined,
        });
      } else {
        await ctx.db.insert("dicomImages", {
          ...image,
          siteId: site.siteId,
          seriesKey: series.seriesKey,
          uploadedAt: now,
        });
      }
      upsertedImages += 1;
    }

    return { upsertedImages };
  },
});

// Service-only, bounded inventory includes tombstones and images without a
// parent series. Browser-facing listSeries intentionally omits both.
export const retiredImages = query({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }) => {
    const { siteId } = await requireSite(ctx, "diana");
    if (!siteId) throw new Error("Site missing");
    const result = await ctx.db.query("dicomImages")
      .withIndex("by_site_path", q => q.eq("siteId", siteId))
      .paginate({ cursor, numItems: 250 });
    return { ...result, page: result.page.filter(row => legacyStudy(row.path)) };
  },
});

export const retiredSeries = query({
  args: {},
  handler: async ctx => {
    const { siteId } = await requireSite(ctx, "diana");
    if (!siteId) throw new Error("Site missing");
    return (await ctx.db.query("dicomSeries").withIndex("by_site_updated", q => q.eq("siteId", siteId)).collect())
      .filter(row => legacyStudy(row.relativeDirectory));
  },
});

// Recheck tenant, namespace and row identity at deletion time. The operator
// script also verifies every replacement byte and all archives before entry.
export const purgeRetired = mutation({
  args: {
    images: v.array(v.object({ id: v.id("dicomImages"), url: v.string(), uploadedAt: v.number() })),
    series: v.array(v.object({ id: v.id("dicomSeries"), updatedAt: v.number() })),
    replacementKey: v.string(),
  },
  handler: async (ctx, { images, series, replacementKey }) => {
    const site = await requireSite(ctx, "diana");
    if (!site.siteId || images.length + series.length > 200) throw new Error("Invalid purge batch");
    const replacement = await findSeriesByKey(ctx, site, replacementKey);
    if (!replacement || replacement.deletedAt || !replacement.imageCount) throw new Error("Replacement missing");
    function check(path: string) {
      const slug = legacyStudy(path);
      if (!slug || replacement?.relativeDirectory !== `clean-v1/${slug}/dicoms`) throw new Error("Outside purge scope");
    }
    for (const entry of images) {
      const row = await ctx.db.get(entry.id);
      if (!row || !rowBelongsToSite(row, site) || row.uploadedAt !== entry.uploadedAt || row.blobUrl !== entry.url) {
        throw new Error("Retired image changed");
      }
      check(row.path);
      await ctx.db.delete(row._id);
    }
    for (const entry of series) {
      const row = await ctx.db.get(entry.id);
      if (!row || !rowBelongsToSite(row, site) || row.updatedAt !== entry.updatedAt) throw new Error("Retired series changed");
      check(row.relativeDirectory);
      const remaining = await ctx.db.query("dicomImages").withIndex("by_site_series", q =>
        q.eq("siteId", site.siteId!).eq("seriesKey", row.seriesKey)).first();
      if (remaining) throw new Error("Series still owns images");
      await ctx.db.delete(row._id);
    }
  },
});
