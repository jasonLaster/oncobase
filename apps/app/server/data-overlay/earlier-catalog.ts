import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { LEGACY_PUBLIC_INPUTS, safeSegments } from "./paths";

const REGION = "us-east-1";
const RAW_BUCKET = "diana-omics-raw-inputs-172630973301-us-east-1";
const RESULTS_ORIGIN = "https://diana-omics-results-172630973301-us-east-1.s3.us-east-1.amazonaws.com";
const RAW_ORIGIN = `https://${RAW_BUCKET}.s3.${REGION}.amazonaws.com`;
const ARCHIVE_INDEX = "https://diana-omics-open-data.vercel.app/glacier-index.json";
const INBOX = "diana/inbox/";
const ARCHIVE = "cache/phase3_wgs/";

export type EarlierFile = {
  path: string;
  url: string | null;
  bytes: number;
  modified: string;
};

export type EarlierSource = {
  id: string;
  name: string;
  files: EarlierFile[];
  unavailable: boolean;
};

type InventoryObject = { key: string; bytes: number; modified: string };

function inventoryFile(object: InventoryObject, prefix: string, origin: string | null): EarlierFile | null {
  if (!object.key.startsWith(prefix)) return null;
  const path = object.key.slice(prefix.length);
  const segments = safeSegments(path);
  if (!segments || segments.length > 50 || !Number.isSafeInteger(object.bytes) || object.bytes < 0) return null;
  const modified = new Date(object.modified);
  if (!Number.isFinite(modified.getTime())) return null;
  return {
    path,
    url: origin ? `${origin}/${object.key.split("/").map(encodeURIComponent).join("/")}` : null,
    bytes: object.bytes,
    modified: modified.toISOString(),
  };
}

async function indexedFiles(url: string, prefix: string, origin: string | null) {
  const response = await fetch(url, { signal: AbortSignal.timeout(3000) });
  if (!response.ok) throw new Error("Public index unavailable");
  const { objects } = await response.json() as { objects?: unknown };
  if (!Array.isArray(objects)) throw new Error("Invalid public index");
  return objects.flatMap(entry => {
    if (!entry || typeof entry.key !== "string" || typeof entry.size !== "number" || typeof entry.last_modified !== "string") return [];
    const file = inventoryFile({ key: entry.key, bytes: entry.size, modified: entry.last_modified }, prefix, origin);
    return file ? [file] : [];
  });
}

// The catalog uses the same anonymous access as the earlier browser UI.
// Stub credentials satisfy the SDK's config resolver. The signer sends no credentials.
const anonymousS3 = new S3Client({
  region: REGION,
  credentials: { accessKeyId: "unused", secretAccessKey: "unused" },
  signer: { sign: async request => request },
  maxAttempts: 1,
});

async function rawInputFiles(path: string, name: string, recordsOnly = false) {
  const prefix = `${INBOX}${path}/`;
  const signal = AbortSignal.timeout(3000);
  const files: EarlierFile[] = [];
  let continuationToken: string | undefined;
  do {
    const result = await anonymousS3.send(new ListObjectsV2Command({
      Bucket: RAW_BUCKET, Prefix: prefix, ContinuationToken: continuationToken,
    }), { abortSignal: signal });
    for (const object of result.Contents ?? []) {
      if (!object.Key || object.Size == null || !object.LastModified) continue;
      const file = inventoryFile({ key: object.Key, bytes: object.Size, modified: object.LastModified.toISOString() }, prefix, RAW_ORIGIN);
      if (!file || (recordsOnly && file.path !== "manifest.csv" && file.path !== "checksums.sha256")) continue;
      files.push({ ...file, path: `${name}/${file.path}` });
    }
    continuationToken = result.NextContinuationToken;
  } while (continuationToken);
  return files;
}

async function rawInputs(): Promise<EarlierSource> {
  const deliveries = await Promise.allSettled([
    ...Array.from(LEGACY_PUBLIC_INPUTS, ([path, name]) => rawInputFiles(path, name.replace(" / ", " and "))),
    rawInputFiles("2026-07-14-echo-personalis", "Personalis delivery records", true),
  ]);
  return {
    id: "inputs", name: "Raw data",
    files: deliveries.flatMap(delivery => delivery.status === "fulfilled" ? delivery.value : []),
    unavailable: deliveries.some(delivery => delivery.status === "rejected"),
  };
}

async function indexedSource(id: string, name: string, load: () => Promise<EarlierFile[]>): Promise<EarlierSource> {
  try {
    return { id, name, files: await load(), unavailable: false };
  } catch {
    return { id, name, files: [], unavailable: true };
  }
}

let cached: { expires: number; sources: Promise<EarlierSource[]> } | undefined;

export function loadEarlierCatalog() {
  const now = Date.now();
  if (cached && cached.expires > now) return cached.sources;
  const sources = Promise.all([
    rawInputs(),
    indexedSource("analysis", "Analysis results", () => indexedFiles(`${RESULTS_ORIGIN}/public-index/objects.json`, "runs/", RESULTS_ORIGIN)),
    indexedSource("glacier", "Glacier archive", () => indexedFiles(ARCHIVE_INDEX, ARCHIVE, null)),
  ]);
  cached = { expires: now + 60_000, sources };
  return sources;
}
