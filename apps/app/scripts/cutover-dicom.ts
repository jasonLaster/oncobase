// No destructive default. Plan and purge both verify the entire live release.
import "./load-env";
import { api } from "../convex/_generated/api";
import type { Doc } from "../convex/_generated/dataModel";
import { createBackendClient } from "../server/backend-client";
import { deleteSiteBlobs, listSiteBlobs, siteBlobKey } from "../server/blob";
import { legacyArchive, legacyStudy, releasedBlob } from "../shared/dicom-release";
import { hashStream, releaseHash, studyDates, verifiedRelease } from "./dicom-release";
import { diagnosticStudiesSeed } from "./fixtures/diagnostic-studies-seed";
import { DIAGNOSTIC_STUDIES_META_KEY } from "@oncobase/diagnostics/studies";

const siteSlug = "diana";
const root = process.env.ONCOBASE_DICOM_ROOT;
const [mode, confirmation, ...other] = process.argv.slice(2);
if (!root || !["--dry-run", "--activate", "--purge"].includes(mode) || other.length ||
    (mode === "--purge" ? confirmation !== releaseHash : confirmation !== undefined)) {
  throw new Error("Set ONCOBASE_DICOM_ROOT and use --dry-run, --activate, or --purge <reviewed digest>");
}
const { studies, images: expected } = await verifiedRelease(root);
const convex = createBackendClient();
const prefix = siteBlobKey(siteSlug, "");
const blobs = new Map<string, string>();
for (const folder of ["dicom/", "files/diagnostics/viewer-upload/"]) {
  for await (const blob of listSiteBlobs(siteSlug, folder)) {
    blobs.set(blob.pathname.slice(prefix.length), blob.url);
  }
}
const retired = new Map([...blobs].filter(([key]) =>
  (key.startsWith("dicom/") && legacyStudy(key.slice(6)) && /\.(dcm|dicom|ima)$/i.test(key)) ||
  (key.startsWith("files/") && legacyArchive(key.slice(6)))));

async function verifyBlob(key: string, url: string, hash: string) {
  if (blobs.get(key) !== url || retired.has(key)) throw new Error("Wrong store or unexpected replacement path");
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(600_000) });
  if (res.status !== 200 || !res.body || await hashStream(res.body) !== hash) {
    throw new Error(`Remote content mismatch for ${key}`);
  }
}

const catalog = await convex.query(api.dicom.listSeries, { siteSlug, includeImages: false });
const replacements = new Map<string, string>();
for (const study of studies) {
  const dir = `clean-v1/${study.slug}`;
  const studyDate = studyDates.get(`${dir}/dicoms`);
  const series = catalog.filter(row => row.relativeDirectory === `${dir}/dicoms`);
  if (!studyDate || series.some(row => row.studyDate !== studyDate)) throw new Error(`Viewer date mismatch: ${dir}`);
  if (!series.length || series.length !== study.series) throw new Error(`Missing series for ${dir}`);
  replacements.set(study.slug, series[0].seriesKey);
  for (const row of series) {
    const images = await convex.query(api.dicom.listSeriesImages, { siteSlug, seriesKey: row.seriesKey });
    if (!images.length || row.imageCount !== images.length) throw new Error("Incomplete remote series");
    for (let i = 0; i < images.length; i += 8) {
      await Promise.all(images.slice(i, i + 8).map(async image => {
        const hash = expected.get(image.path);
        if (!hash || hash !== image.contentHash || !releasedBlob(image.path, image.blobUrl) || !image.path.startsWith(`${dir}/dicoms/`)) {
          throw new Error("Unverified image in replacement catalog");
        }
        expected.delete(image.path);
        await verifyBlob(`dicom/${image.path}`, image.blobUrl, hash);
      }));
    }
  }
  const path = `diagnostics/viewer-upload/${dir}/source-files.zip`;
  const zip = await convex.query(api.documents.getFileAssetByPath, { siteSlug, path });
  if (zip?.contentHash !== study.zipSha256 || zip.sizeBytes !== study.zipBytes) throw new Error("Archive mismatch");
  await verifyBlob(`files/${path}`, zip.blobUrl, study.zipSha256);
  console.log("Verified live files and ZIP", study.slug, study.files);
}
if (expected.size) throw new Error("Missing remote images");

// Change only viewer locations. Preserve current text, report links, ordering,
// and all other metadata. Refuse drift in the study set.
const key = DIAGNOSTIC_STUDIES_META_KEY;
const value = await convex.query(api.documents.getMeta, { siteSlug, key });
const live = JSON.parse(value ?? "null");
const rows = Array.isArray(live) ? live : live?.studies;
if (!Array.isArray(rows) || rows.length !== studies.length) throw new Error("Study metadata drift");
const before = JSON.stringify(live);
for (const seed of diagnosticStudiesSeed.studies) {
  const matches = rows.filter(row => row.id === seed.id);
  if (matches.length !== 1 || matches[0].isoDate !== seed.isoDate) throw new Error("Missing, duplicated or misdated study metadata");
  Object.assign(matches[0], { directoryIncludes: seed.directoryIncludes, downloadHref: seed.downloadHref });
}
const after = JSON.stringify(live);
if (mode === "--activate") {
  if (before !== after) {
    if (await convex.query(api.documents.getMeta, { siteSlug, key }) !== value) throw new Error("Metadata changed");
    await convex.mutation(api.documents.setMeta, { siteSlug, key, value: after });
    if (await convex.query(api.documents.getMeta, { siteSlug, key }) !== after) throw new Error("Activation failed");
  }
  console.log("Metadata active. No deletion.");
  process.exit(0);
}
if (mode === "--purge" && before !== after) throw new Error("Activate the verified release first");

async function oldImages() {
  const images: Doc<"dicomImages">[] = [];
  let cursor: string | null = null;
  for (;;) {
    const result: { page: Doc<"dicomImages">[]; isDone: boolean; continueCursor: string } = await convex.query(api.dicom.retiredImages, { cursor });
    images.push(...result.page);
    if (result.isDone) return images;
    cursor = result.continueCursor;
  }
}
const images = await oldImages();
const series = await convex.query(api.dicom.retiredSeries, {});
const archives: string[] = [];
function checkRetired(key: string, url: string) {
  if (retired.get(key) !== url) throw new Error("Legacy Blob outside scoped inventory. Review store and paths before proceeding.");
}
for (const image of images) checkRetired(`dicom/${image.path}`, image.blobUrl);
for (const { slug } of studies) {
  const path = `diagnostics/viewer-upload/${slug}/source-files.zip`;
  const row = await convex.query(api.documents.getFileAssetByPath, { siteSlug, path, includeSensitive: true });
  if (!row) continue;
  checkRetired(`files/${path}`, row.blobUrl);
  archives.push(path);
}
console.log({ active: before === after, oldSeries: series.length, oldImages: images.length,
  oldArchives: archives.length, retiredBlobsIncludingOrphans: retired.size });
if (mode === "--dry-run") process.exit(0);

// Run deletion batches in order so a failed guard stops further removals.
// Remove lookup rows first. A rerun after an interruption still finds every
// remaining object by listing scoped Blob prefixes independently of Convex.
for (const [slug, replacementKey] of replacements) {
  const batch = images.filter(row => legacyStudy(row.path) === slug);
  for (let i = 0; i < batch.length; i += 200) {
    await convex.mutation(api.dicom.purgeRetired, { replacementKey, series: [],
      images: batch.slice(i, i + 200).map(row => ({ id: row._id, url: row.blobUrl, uploadedAt: row.uploadedAt })) });
  }
  const old = series.filter(row => legacyStudy(row.relativeDirectory) === slug);
  if (old.length) await convex.mutation(api.dicom.purgeRetired, { replacementKey, images: [],
    series: old.map(row => ({ id: row._id, updatedAt: row.updatedAt })) });
}
for (const path of archives) {
  await convex.mutation(api.documents.deleteFileAssetByPath, { siteSlug, path });
  if (await convex.query(api.documents.getFileAssetByPath, { siteSlug, path, includeSensitive: true })) {
    throw new Error("Legacy archive still registered");
  }
}
if ((await oldImages()).length || (await convex.query(api.dicom.retiredSeries, {})).length) {
  throw new Error("Legacy rows remain");
}
const keys = [...retired.keys()];
for (let i = 0; i < keys.length; i += 100) await deleteSiteBlobs(siteSlug, keys.slice(i, i + 100));
let liveUrls = 0;
const urls = [...retired.values()];
for (let i = 0; i < urls.length; i += 8) {
  await Promise.all(urls.slice(i, i + 8).map(async url => {
    const res = await fetch(url, { method: "HEAD", redirect: "error", signal: AbortSignal.timeout(30000) });
    if (![404, 410].includes(res.status)) liveUrls++;
  }));
}
if (liveUrls) throw new Error(`${liveUrls} retired URLs have not returned 404/410. Check CDN propagation.`);
console.log("Retired rows removed and Blob URLs unavailable.");
