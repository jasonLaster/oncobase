import { createRequire } from "node:module";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { assertPrivate, createFixtureSite, gatedContext, requireLocalStack, signedInContext, SITE_SLUG } from "./helpers";

// P11 for assets: PDF links use the manifest's stored hash; images use the
// hashes their page body carries (W2: images left the global manifest), so
// rendered markdown requests `/api/file?...&v=<hash>`. A matching `v` caches
// for a year; republishing an image moves its owning page's asset version,
// so the page body (and its `?v=` URL) changes and readers get the new hash.
requireLocalStack();

const require = createRequire(import.meta.url);
const { api } = require("../../convex/_generated/api.js") as typeof import("../../convex/_generated/api");
const { createBackendClient } = require("../../server/backend-client.ts") as typeof import("../../server/backend-client");

const CARE = { email: "care@local.test", password: "local-care-password" };
const YEAR = "private, max-age=31536000, immutable";
// A real seeded image (the fixture's `![[treatment-timeline.png]]` embed resolves elsewhere and 404s).
const SEEDED_IMAGE = "wiki/images/treatment-timeline.png";
const PUBLIC_PDF = "wiki/logistics/insurance-card.pdf";

const convex = createBackendClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
const fixtures = createFixtureSite();
const { nonce } = fixtures;
// A per-run image that reuses the seeded image's bytes, so republishing it
// with a new hash never touches seeded rows.
const IMAGE = `wiki/images/contract-${nonce}.png`;
// Nested like the other contract fixtures: root-level pages would show in other
// specs' navigation slices, whose slug list is cached past this run's teardown.
const PAGE = `sources/contract-${nonce}/assets`;
const LANDING = `sources/contract-${nonce}/assets-landing`;
let blobUrl = "";

// The publisher records which pages reference an image (ownerSlugs).
async function publishImage(contentHash: string) {
  await convex.mutation(api.documents.upsertFileAsset, {
    siteSlug: SITE_SLUG, path: IMAGE, blobUrl, sizeBytes: 1, contentHash, ownerSlugs: [PAGE], sensitive: false, sensitiveInclude: [],
  });
}

type Manifest = { assets: Array<{ kind: string; path: string; contentHash: string | null }>; compactTree: unknown[]; assetVersions?: Array<[string, string]> };
async function manifest(context: APIRequestContext, scope: "public" | "session" = "public") {
  const response = await context.get(`/api/wiki/manifest?scope=${scope}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as Manifest;
}
const hashOf = (body: Manifest, path: string) => body.assets.find(asset => asset.path === path)?.contentHash ?? null;
const versionOf = (body: Manifest) => body.assetVersions?.find(([slug]) => slug === PAGE)?.[1] ?? null;
type Body = { contentHash: string; assetsVersion?: string; assetHashes?: Record<string, string> };
async function pageBody(context: APIRequestContext, v?: string) {
  const response = await context.get(`/api/wiki/pages?slugs=${encodeURIComponent(PAGE)}${v ? `&v=${encodeURIComponent(v)}` : ""}`);
  expect(response.ok(), await response.text()).toBeTruthy();
  return { response, page: ((await response.json()) as { pages: Body[] }).pages[0]! };
}
const token = (page: Body) => page.assetsVersion ? `${page.contentHash}.${page.assetsVersion}` : page.contentHash;
const fileUrl = (path: string, v?: string) => `/api/file?path=${encodeURIComponent(path)}${v ? `&v=${encodeURIComponent(v)}` : ""}`;

test.beforeAll(async () => {
  const seeded = await convex.query(api.documents.getFileAssetByPath, { siteSlug: SITE_SLUG, path: SEEDED_IMAGE, includeSensitive: true });
  expect(seeded?.blobUrl, "seeded image row").toBeTruthy();
  blobUrl = seeded!.blobUrl;
  await publishImage(`${nonce}-a`);
  await fixtures.document({ slug: PAGE, title: `Contract assets ${nonce}`,
    content: `# Contract assets\n\n![chart](/${IMAGE})\n\n[[${PUBLIC_PDF}]]\n` });
  await fixtures.document({ slug: LANDING, title: `Contract assets landing ${nonce}`,
    content: `# Landing\n\n[Open the chart page](/${PAGE})\n` });
});
test.afterAll(async () => {
  await convex.mutation(api.documents.deleteFileAssetByPath, { siteSlug: SITE_SLUG, path: IMAGE }).catch(() => undefined);
  await fixtures.dispose();
});

test.setTimeout(90_000);

test("images: hashes in page bodies, not the manifest; republishing moves the page's version", async ({ baseURL }) => {
  const gated = await gatedContext(baseURL!);
  const care = await signedInContext(baseURL!, CARE);
  try {
    // The manifest lists PDFs with their stored hashes, and no images.
    await expect.poll(async () => hashOf(await manifest(gated), PUBLIC_PDF), { message: "PDF hash", timeout: 30_000 }).toBeTruthy();
    const listed = await manifest(gated);
    expect(listed.assets.every(asset => asset.kind === "pdf"), "only PDFs are listed").toBe(true);
    expect(JSON.stringify(listed.compactTree)).not.toContain("treatment-timeline");
    // Versioned file URLs themselves are unchanged.
    const seededHash = (await convex.query(api.documents.getFileAssetByPath, { siteSlug: SITE_SLUG, path: SEEDED_IMAGE, includeSensitive: false }))?.contentHash;
    const seeded = await gated.get(fileUrl(SEEDED_IMAGE, seededHash!));
    expect(seeded.status()).toBe(200);
    expect(seeded.headers()["content-type"]).toBe("image/png");
    expect(seeded.headers()["cache-control"]).toBe(YEAR);
    expect(seeded.headers()["x-wiki-version"]).toBe("match");

    // The page body carries its image's hash and its asset version.
    const first = `${nonce}-a`;
    const before = (await pageBody(gated)).page;
    expect(before.assetHashes).toEqual({ [IMAGE]: first });
    expect(before.assetsVersion, "the image upload stamped its owner").toBeTruthy();
    await expect.poll(async () => versionOf(await manifest(gated)), { message: "manifest lists the page's asset version", timeout: 30_000 }).toBe(before.assetsVersion);
    // The body's long cache needs the full version; the content hash alone is stale.
    const matched = await pageBody(gated, token(before));
    expect(matched.response.headers()["x-wiki-version"]).toBe("match");
    expect(matched.response.headers()["cache-control"]).toBe(YEAR);
    expect((await pageBody(gated, before.contentHash)).response.headers()["x-wiki-version"]).toBe("mismatch");
    const versioned = await gated.get(fileUrl(IMAGE, first));
    expect(versioned.status()).toBe(200);
    expect(versioned.headers()["cache-control"]).toBe(YEAR);
    expect(versioned.headers().etag).toBe(`"${first}"`);
    expect(versioned.headers().vary).not.toContain("Cookie");

    // Republish the image alone: same page content, new asset version and hash.
    const second = `${nonce}-b`;
    await publishImage(second);
    const after = (await pageBody(gated)).page;
    expect(after.contentHash).toBe(before.contentHash);
    expect(after.assetHashes).toEqual({ [IMAGE]: second });
    expect(after.assetsVersion).not.toBe(before.assetsVersion);
    await expect.poll(async () => versionOf(await manifest(gated)), { message: "public manifest moves the page", timeout: 30_000 }).toBe(after.assetsVersion);
    // Signed-in manifests take public pages' versions from the same snapshot.
    await expect.poll(async () => versionOf(await manifest(care, "session")), { message: "session manifest moves the page", timeout: 30_000 }).toBe(after.assetsVersion);
    expect((await pageBody(gated, token(before))).response.headers()["x-wiki-version"]).toBe("mismatch");
    const fresh = await gated.get(fileUrl(IMAGE, second));
    expect(fresh.headers()["cache-control"]).toBe(YEAR);
    expect(fresh.headers()["x-wiki-version"]).toBe("match");

    // The old URL is answered as unversioned: no year-long cache.
    const stale = await gated.get(fileUrl(IMAGE, first));
    expect(stale.status()).toBe(200);
    assertPrivate(stale, "stale image v");
    expect(stale.headers()["x-wiki-version"]).toBe("mismatch");
    expect(stale.headers().etag).toBe(`"${second}"`);
    assertPrivate(await gated.get(fileUrl(IMAGE)), "unversioned image");

    for (const response of [seeded, versioned, fresh]) expect(response.headers()["cache-control"]).not.toContain("public");
  } finally {
    await Promise.all([gated.dispose(), care.dispose()]);
  }
});

test("rendered markdown images and PDF links use the versioned URL", async ({ page }) => {
  const login = await page.request.post("/api/login", { data: { password: "diana" } });
  expect(login.ok()).toBeTruthy();
  const imageHash = `${nonce}-b`;
  await publishImage(imageHash);
  const published = (await pageBody(page.request)).page;
  expect(published.assetHashes?.[IMAGE]).toBe(imageHash);
  await expect.poll(async () => versionOf(await manifest(page.request)), { timeout: 30_000 }).toBe(published.assetsVersion);
  const pdfHash = hashOf(await manifest(page.request), PUBLIC_PDF);
  const imageResponses: Array<{ url: string; cacheControl: string | undefined }> = [];
  page.on("response", response => {
    if (response.url().includes(encodeURIComponent(IMAGE))) imageResponses.push({ url: response.url(), cacheControl: response.headers()["cache-control"] });
  });

  // Arrive elsewhere, then navigate: the body fetch brings the image hash.
  await page.goto(`/${LANDING}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".prototype-shell")).toHaveAttribute("data-reader-store-ready", "true", { timeout: 30_000 });
  await page.locator(".wiki-markdown a", { hasText: "Open the chart page" }).click();
  await expect(page).toHaveURL(new RegExp(`/${PAGE}$`));

  const image = page.locator(".wiki-markdown img[alt='chart']");
  await expect(image).toHaveAttribute("src", `/api/file?path=${encodeURIComponent(IMAGE)}&v=${encodeURIComponent(imageHash)}`);
  await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(imageResponses.at(-1)?.cacheControl).toBe(YEAR);

  const pdfLink = page.locator(".wiki-markdown a[href*='insurance-card.pdf']").first();
  await expect(pdfLink).toHaveAttribute("href", new RegExp(`&v=${pdfHash}$`));
  // Opening it in the browser keeps v through the viewer redirect.
  const opened = await page.request.get((await pdfLink.getAttribute("href"))!, { headers: { Accept: "text/html" }, maxRedirects: 0 });
  expect(opened.status()).toBe(302);
  expect(opened.headers().location).toBe(`/tools/pdf-viewer?path=${encodeURIComponent(PUBLIC_PDF)}&v=${pdfHash}`);


  // A direct load paints the image versioned: its hash comes with the body.
  await page.goto(`/${PAGE}`, { waitUntil: "domcontentloaded" });
  await expect(page.locator(".wiki-markdown img[alt='chart']"))
    .toHaveAttribute("src", `/api/file?path=${encodeURIComponent(IMAGE)}&v=${encodeURIComponent(imageHash)}`);
});
