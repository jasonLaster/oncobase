// Only this reviewed, versioned namespace is served by the Diana reader.
// Keep legacy rows readable to the authenticated maintenance client until purge.
export const dicomStudies = [
  "02-20-ultrasound", "03-13-breast-biopsy", "03-20-ultrasound",
  "03-23-axilla-biopsy", "03-27-petct", "04-01-breast-mri",
  "04-10-axilla-biopsy", "05-10-petct", "06-26-breast-mri",
  "07-17-breast-mri", "07-27-ct-chest", "08-24-breast-mri", "09-04-right-axillary-fna",
];
const directories = new Set(dicomStudies.map(slug => `clean-v1/${slug}/dicoms`));
const legacy = new Map(dicomStudies.map(slug => [slug, slug]));
for (const [old, slug] of [
  ["3-13 - Biopsy", "03-13-breast-biopsy"],
  ["3-23 - US Axilla biopsy", "03-23-axilla-biopsy"],
  ["4-10 biopsy", "04-10-axilla-biopsy"],
]) {
  legacy.delete(slug);
  legacy.set(old, slug);
}

export function legacyStudy(path: string) {
  const [first, ...rest] = path.split("/");
  if (!rest.length || rest.some(part => !part || part === "." || part === "..") || /[\\%?#]/.test(path)) return;
  if (rest[0].startsWith("playwright-parity-")) return;
  if (legacy.get(first) === first && rest[0] !== "dicoms") return;
  return legacy.get(first);
}

export function legacyArchive(path: string) {
  return dicomStudies.some(slug => path === `diagnostics/viewer-upload/${slug}/source-files.zip`);
}

export function releasedDirectory(path: string) {
  return directories.has(path) ||
    /^clean-v1\/04-10-axilla-biopsy\/dicoms\/playwright-parity-[a-f0-9-]{36}$/.test(path);
}

export function releasedImage(path: string) {
  const slash = path.lastIndexOf("/");
  const dir = path.slice(0, slash);
  return releasedDirectory(dir) && (directories.has(dir)
    ? /^\d{6}\.dcm$/.test(path.slice(slash + 1))
    : path.slice(slash + 1) === "fixture.dcm");
}

// An alias under a new catalog path must never forward to a legacy Blob.
// The annotation integration test aliases one reviewed April image.
export function releasedBlob(path: string, url: string) {
  const match = /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/sites\/diana\/dicom\/(.+)$/.exec(url);
  if (!match || !releasedImage(path)) return false;
  return match[1] === (path.endsWith("/fixture.dcm")
    ? "clean-v1/04-10-axilla-biopsy/dicoms/000008.dcm" : path);
}
