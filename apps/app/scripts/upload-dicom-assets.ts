import { createBackendClient } from "../server/backend-client";
import { createHash } from "crypto";
import { promises as fs } from "fs";
import "./load-env";
import { hashStream, studyDates, verifiedRelease } from "./dicom-release";

import { api } from "../convex/_generated/api";
import { siteHead, sitePut } from "../server/blob";
import { resolveServerConvexUrl } from "@oncobase/wiki-content/convex-url";
import { getDicomCatalog, resolveDicomPath } from "@oncobase/diagnostics/dicom/local";
import {
  DIAGNOSTIC_STUDIES_META_KEY,
  normalizeDiagnosticStudiesPayload,
} from "@oncobase/diagnostics/studies";

const SITE_SLUG = process.env.DICOM_SITE_SLUG ?? "diana";
const DRY_RUN = process.argv.includes("--dry-run");
const STUDIES_FILE = argValue("--studies-file");
const INCLUDE_PREFIX = normalizePrefix(argValue("--include-prefix"));
const ALLOW_OVERWRITE = process.argv.includes("--allow-overwrite");
const RESUME = process.argv.includes("--resume");
const REGISTER_ONLY = process.argv.includes("--register-only");
const UPLOAD_CONCURRENCY = positiveInteger(
  process.env.DICOM_UPLOAD_CONCURRENCY,
  8,
);

const convexUrl = resolveServerConvexUrl();
if (!convexUrl) {
  throw new Error("NEXT_PUBLIC_CONVEX_URL or CONVEX_URL is required.");
}

const convex = createBackendClient(convexUrl);

async function main() {
  const diana = SITE_SLUG === "diana";
  if (diana && (!process.env.ONCOBASE_DICOM_ROOT || INCLUDE_PREFIX !== "clean-v1" ||
      REGISTER_ONLY || RESUME || STUDIES_FILE)) {
    throw new Error("Use the reviewed release root and --include-prefix clean-v1. Registration, size-only resume and metadata writes are disabled.");
  }
  if (diana && DRY_RUN === process.argv.includes("--upload")) {
    throw new Error("Choose exactly one of --dry-run and --upload");
  }
  const release = diana ? await verifiedRelease(process.env.ONCOBASE_DICOM_ROOT!) : null;
  const catalog = await getDicomCatalog();
  if (!catalog.root) {
    throw new Error(`No diagnostics root found. Tried: ${catalog.rootsTried.join(", ")}`);
  }

  let uploaded = 0;
  let skipped = 0;

  let selectedSeries = INCLUDE_PREFIX
    ? catalog.series.filter(
        (series) =>
          series.relativeDirectory === INCLUDE_PREFIX ||
          series.relativeDirectory.startsWith(`${INCLUDE_PREFIX}/`),
      )
    : catalog.series;

  if (INCLUDE_PREFIX && !selectedSeries.length) {
    throw new Error(`No DICOM series matched --include-prefix ${INCLUDE_PREFIX}`);
  }

  if (release) {
    for (const study of release.studies) {
      const directory = `clean-v1/${study.slug}/dicoms`;
      const studyDate = studyDates.get(directory);
      const group = selectedSeries.filter(series => series.relativeDirectory === directory);
      if (!studyDate || group.length !== study.series || group.some(series =>
        series.studyDate !== studyDate || !series.seriesKey.startsWith("2.25.") ||
        series.images.some(image => !image.relativePath.startsWith(directory + "/") || !image.rows || !image.columns))) {
        throw new Error(`Unexpected date, series or image metadata for ${directory}`);
      }
    }
    const paths = selectedSeries.flatMap(series => series.images.map(image => image.relativePath));
    if (selectedSeries.length !== release.studies.reduce((n, study) => n + study.series, 0) ||
        paths.length !== release.images.size || new Set(paths).size !== paths.length ||
        paths.some(path => !release.images.has(path))) throw new Error("Catalog differs from reviewed release");
  }
  let resumedSeries = 0;
  if (RESUME) {
    const existingSeries = await convex.query(api.dicom.listSeries, {
      siteSlug: SITE_SLUG,
      ...(INCLUDE_PREFIX
        ? { relativeDirectoryIncludes: INCLUDE_PREFIX }
        : {}),
    });
    const existingByKey = new Map(
      existingSeries.map((series) => [series.seriesKey, series]),
    );

    selectedSeries = selectedSeries.filter((series) => {
      const existing = existingByKey.get(series.seriesKey);
      if (!existing || existing.images.length !== series.images.length) {
        return true;
      }

      const existingImages = new Map(
        existing.images.map((image) => [image.path, image]),
      );
      const isComplete = series.images.every((image) => {
        const existingImage = existingImages.get(image.relativePath);
        return (
          existingImage &&
          existingImage.sizeBytes === image.byteLength &&
          !existingImage.deletedAt
        );
      });
      if (!isComplete) return true;

      resumedSeries += 1;
      console.log(
        `Resume: skipping ${series.images.length} registered images for ${series.relativeDirectory}`,
      );
      return false;
    });
  }

  // Apply the upload concurrency limit across the entire run, even for cine files.
  for (const series of selectedSeries) {
    const uploadedImages = await mapWithConcurrency(
      series.images,
      UPLOAD_CONCURRENCY,
      async (image) => {
        const resolved = await resolveDicomPath(image.relativePath);
        if (!resolved) {
          if (release) throw new Error("Missing verified path");
          skipped += 1;
          return null;
        }

        const body = await fs.readFile(resolved.absolutePath);
        const contentHash = createHash("sha256").update(body).digest("hex");
        if (release && release.images.get(image.relativePath) !== contentHash) {
          throw new Error(`Changed DICOM: ${image.relativePath}`);
        }
        const blobKey = `dicom/${image.relativePath}`;

        let blobUrl = `dry-run://${blobKey}`;
        if (!DRY_RUN) {
          if (REGISTER_ONLY) {
            const blob = await siteHead(SITE_SLUG, blobKey);
            if (blob.size !== body.byteLength) {
              throw new Error(
                `Registered Blob size mismatch for ${image.relativePath}: local=${body.byteLength}, remote=${blob.size}`,
              );
            }
            blobUrl = blob.url;
          } else {
            const blob = await sitePut(SITE_SLUG, blobKey, body, {
              addRandomSuffix: false,
              allowOverwrite: ALLOW_OVERWRITE,
              contentType: "application/dicom",
              multipart: body.length >= 8 * 1024 * 1024,
            });
            blobUrl = blob.url;
          }
        }

        uploaded += 1;
        return {
          path: image.relativePath,
          fileName: image.fileName,
          blobUrl,
          sizeBytes: image.byteLength,
          contentHash,
          instanceNumber: image.instanceNumber ?? undefined,
          imagePosition: image.imagePosition ?? undefined,
          rows: image.rows ?? undefined,
          columns: image.columns ?? undefined,
          pixelSpacing: image.pixelSpacing ?? undefined,
        };
      },
    );
    const images = uploadedImages.filter(
      (image): image is NonNullable<typeof image> => image !== null,
    );

    if (!images.length) continue;

    if (!DRY_RUN) {
      await convex.mutation(api.dicom.upsertSeriesWithImages, {
        siteSlug: SITE_SLUG,
        series: {
          seriesKey: series.seriesKey,
          label: series.label,
          relativeDirectory: series.relativeDirectory,
          modality: series.modality ?? undefined,
          studyDescription: series.studyDescription ?? undefined,
          seriesDescription: series.seriesDescription ?? undefined,
          studyDate: series.studyDate ?? undefined,
          seriesNumber: series.seriesNumber ?? undefined,
        },
        images,
      });
    }

    console.log(
      `${DRY_RUN ? "Would upload" : "Uploaded"} ${images.length} images for ${series.relativeDirectory}`,
    );
  }

  for (const study of release?.studies ?? []) {
    const relative = `clean-v1/${study.slug}/source-files.zip`;
    const path = `diagnostics/viewer-upload/${relative}`;
    if (!DRY_RUN) {
      const source = Bun.file(`${catalog.root}/${relative}`);
      // Uploading the image catalog can take hours. Recheck the archive
      // immediately before publishing it under the reviewed download key.
      if (await hashStream(source.stream()) !== study.zipSha256) throw new Error("Archive changed during upload");
      const blob = await sitePut(SITE_SLUG, `files/${path}`, source, {
        addRandomSuffix: false, allowOverwrite: ALLOW_OVERWRITE, multipart: true, contentType: "application/zip",
      });
      await convex.mutation(api.documents.upsertFileAsset, {
        siteSlug: SITE_SLUG, path, blobUrl: blob.url, contentHash: study.zipSha256, sizeBytes: study.zipBytes,
        sensitive: false, ownerSlugs: [],
      });
    }
    console.log(`${DRY_RUN ? "Would upload" : "Uploaded"} verified ZIP for ${study.slug}`);
  }

  if (STUDIES_FILE) {
    const source = JSON.parse(await fs.readFile(STUDIES_FILE, "utf8"));
    const payload = normalizeDiagnosticStudiesPayload(source);
    if (!DRY_RUN) {
      await convex.mutation(api.documents.setMeta, {
        key: DIAGNOSTIC_STUDIES_META_KEY,
        siteSlug: SITE_SLUG,
        value: JSON.stringify(payload),
      });
    }
    console.log(
      `${DRY_RUN ? "Would seed" : "Seeded"} ${payload.studies.length} diagnostic study metadata rows from ${STUDIES_FILE}`,
    );
  }

  console.log(
    `${DRY_RUN ? "Dry run complete" : "Done"}: ${uploaded} image(s), ${skipped} skipped, ${resumedSeries} resumed series, registerOnly=${REGISTER_ONLY}, root=${catalog.root}, prefix=${INCLUDE_PREFIX ?? "all"}`,
  );
}

function argValue(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function normalizePrefix(value: string | undefined) {
  const normalized = value?.replace(/^\/+|\/+$/g, "");
  return normalized || undefined;
}

function positiveInteger(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

async function mapWithConcurrency<Input, Output>(
  values: Input[],
  concurrency: number,
  worker: (value: Input) => Promise<Output>,
) {
  const results = new Array<Output>(values.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= values.length) return;
        results[index] = await worker(values[index]);
      }
    }),
  );
  return results;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
