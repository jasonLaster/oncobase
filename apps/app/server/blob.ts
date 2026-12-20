import { createMultipartUploader, del, head, list, put } from "@vercel/blob";

// Phase 2 multi-tenant invariant: every blob key starts with
// `sites/<siteSlug>/`. This helper is the single write path; ESLint
// bans direct @vercel/blob imports outside this file (and the
// publish/ingest scripts). See plans/multi-tenant-wiki/02-site-records.md.

const SITE_SLUG_RE = /^[a-z0-9-]{1,32}$/;

export function siteBlobKey(siteSlug: string, key: string) {
  if (!SITE_SLUG_RE.test(siteSlug)) {
    throw new Error(`bad siteSlug: ${siteSlug}`);
  }
  const normalizedKey = key.replace(/^\/+/, "");
  return `sites/${siteSlug}/${normalizedKey}`;
}

export async function sitePut(
  siteSlug: string,
  key: string,
  body: Blob | Buffer | ReadableStream<Uint8Array>,
  options: Omit<Parameters<typeof put>[2], "access"> = {},
) {
  return await put(siteBlobKey(siteSlug, key), body, {
    ...options,
    access: "public",
  });
}

export async function siteHead(siteSlug: string, key: string) {
  return await head(siteBlobKey(siteSlug, key));
}

export async function siteCreateMultipartUploader(
  siteSlug: string,
  key: string,
  options: Omit<
    Parameters<typeof createMultipartUploader>[1],
    "access"
  > = {},
) {
  return await createMultipartUploader(siteBlobKey(siteSlug, key), {
    ...options,
    access: "public",
  });
}

export async function* listSiteBlobs(siteSlug: string, key: string) {
  const prefix = siteBlobKey(siteSlug, key);
  let cursor: string | undefined;
  do {
    const page = await list({ prefix, cursor, limit: 1000 });
    for (const blob of page.blobs) {
      if (!blob.pathname.startsWith(prefix)) throw new Error("Unexpected Blob prefix");
      yield blob;
    }
    cursor = page.cursor;
    if (page.hasMore && !cursor) throw new Error("Incomplete Blob inventory");
  } while (cursor);
}

export async function deleteSiteBlobs(siteSlug: string, keys: string[]) {
  if (!keys.length || keys.some(key => /[\\%?#]/.test(key) ||
    key.split("/").some(part => !part || part === "." || part === ".."))) throw new Error("Unsafe Blob keys");
  await del(keys.map(key => siteBlobKey(siteSlug, key)));
}
