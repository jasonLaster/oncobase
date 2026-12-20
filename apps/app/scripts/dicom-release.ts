import { createHash } from "node:crypto";
import path from "node:path";
import { dicomStudies, releasedImage } from "../shared/dicom-release";
import { diagnosticStudiesSeed } from "./fixtures/diagnostic-studies-seed";

export const studyDates = new Map(diagnosticStudiesSeed.studies.map(row => [row.directoryIncludes, row.isoDate]));

export const releaseHash = "dd5362bf247f3bc663fd46d6ed593788424a631eaf5d54da144cbb71b3edcf2a";
export type Study = {
  slug: string;
  files: number;
  series: number;
  zipSha256: string;
  zipBytes: number;
  images: Record<string, string>;
};

export async function hashStream(stream: ReadableStream<Uint8Array>) {
  const hash = createHash("sha256");
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return hash.digest("hex");
      hash.update(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function verifiedRelease(root: string) {
  const manifest = await Bun.file(path.join(root, "verified.json")).arrayBuffer();
  if (createHash("sha256").update(new Uint8Array(manifest)).digest("hex") !== releaseHash) {
    throw new Error("This release has not been reviewed");
  }
  const studies = JSON.parse(new TextDecoder().decode(manifest)) as Study[];
  if (studies.length !== dicomStudies.length || dicomStudies.some(slug => !studies.some(s => s.slug === slug))) {
    throw new Error("Incomplete release");
  }
  const images = new Map<string, string>();
  for (const study of studies) {
    const dir = `clean-v1/${study.slug}`;
    for (const [file, digest] of Object.entries(study.images)) {
      const key = `${dir}/${file}`;
      if (!releasedImage(key) || images.has(key)) throw new Error("Unexpected path");
      images.set(key, digest);
    }
    // Keep only one multi-gigabyte archive stream open at a time.
    const archive = Bun.file(path.join(root, dir, "source-files.zip"));
    if (archive.size !== study.zipBytes || await hashStream(archive.stream()) !== study.zipSha256) {
      throw new Error(`ZIP mismatch: ${study.slug}`);
    }
  }
  return { studies, images };
}
