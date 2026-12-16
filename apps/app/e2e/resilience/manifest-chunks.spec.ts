import { expect, test, type Page } from "@playwright/test";
import { isGlobalManifestAsset } from "@oncobase/wiki-content";
import { chunkRun, dirRowsFor, entryOf, pageRowsFromManifest, rootOf, sortRows, toAssetRow } from "@oncobase/wiki-content/manifest-chunks";
import { gotoWiki, installWikiApiMocks, waitForPageTitle } from "../fixtures";

// W1 chunked manifest, against mocked routes: the server answers `root=1` with
// a root, and serves chunks by hash (one per URL, or NDJSON in batches).
// Synthetic pages only (public repository).

const insurance = "/wiki/logistics/insurance";
const status = (page: Page) => page.getByTestId("wiki-sidebar").getByTestId("navigation-status");

// Enough pages for several page chunks (128 rows mean), so one change is visibly local.
const extraPages = Object.fromEntries(Array.from({ length: 700 }, (_, i) => [`notes/batch-${String(i).padStart(4, "0")}`, {
  title: `Batch note ${i}`, tags: ["batch"], content: `# Batch note ${i}\n\nSynthetic filler page ${i}.`,
}]));

async function installChunkedManifest(page: Page) {
  const mocks = await installWikiApiMocks(page, { pageOverrides: extraPages });
  const requests = { roots: [] as string[], chunks: [] as string[] };
  const bodies = new Map<string, string>();
  const currentRoot = () => {
    const manifest = mocks.currentManifest("public");
    const pages = pageRowsFromManifest(manifest);
    const assets = sortRows("assets", manifest.assets.filter(isGlobalManifestAsset).map(toAssetRow));
    const dirs = dirRowsFor(pages.map(row => row[0]), assets.map(row => row[1]));
    const sections = { pages: chunkRun("pages", pages), assets: chunkRun("assets", assets), dirs: chunkRun("dirs", dirs) };
    for (const chunk of [...sections.pages, ...sections.assets, ...sections.dirs]) bodies.set(chunk.hash, chunk.body);
    const root = rootOf({ schemaVersion: 1, siteSlug: manifest.siteSlug, sections: {
      pages: sections.pages.map(entryOf), assets: sections.assets.map(entryOf), dirs: sections.dirs.map(entryOf) } });
    return { manifest, root, pageChunks: sections.pages.length };
  };
  await page.route("**/api/wiki/manifest**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith("/api/wiki/manifest/chunk/")) {
      const hash = decodeURIComponent(url.pathname.split("/").at(-1)!);
      requests.chunks.push(hash);
      const body = bodies.get(hash);
      await route.fulfill(body ? { status: 200, contentType: "application/json", body, headers: { "Cache-Control": "private, max-age=31536000, immutable" } }
        : { status: 404, body: "" });
      return;
    }
    if (url.pathname === "/api/wiki/manifest/chunks") {
      const ids = (url.searchParams.get("ids") ?? "").split(",").filter(Boolean);
      requests.chunks.push(...ids);
      await route.fulfill({ status: 200, contentType: "application/x-ndjson", headers: { "Cache-Control": "private, no-store" },
        body: ids.map(hash => JSON.stringify(bodies.has(hash) ? { hash, section: "pages", body: bodies.get(hash) } : { hash, missing: true })).join("\n") });
      return;
    }
    if (url.searchParams.get("root") !== "1") return route.fallback();
    requests.roots.push(url.toString());
    const { manifest, root } = currentRoot();
    if (url.searchParams.get("have") === root.rootHash) {
      await route.fulfill({ status: 204, headers: { ETag: `W/"${root.rootHash}"` } });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", headers: { ETag: `W/"${root.rootHash}"`, "Cache-Control": "no-cache" },
      body: JSON.stringify({ wireFormat: "root-v1", schemaVersion: 1, siteSlug: manifest.siteSlug, scope: "public", manifestHash: root.rootHash,
        generatedAt: manifest.generatedAt, rootVersion: 1, ruleId: 1, sections: root.sections }) });
  });
  return { mocks, requests, currentRoot };
}

/** The reader may issue more than one manifest request per cold load: wait until requests settle. */
async function settle(page: Page, count: () => number) {
  let last = -1;
  while (last !== count()) {
    last = count();
    await page.waitForTimeout(600);
  }
}

test("an open reader picks up a one-page change with the root and at most two chunks", async ({ page }) => {
  const { mocks, requests, currentRoot } = await installChunkedManifest(page);
  await gotoWiki(page, insurance);
  await waitForPageTitle(page, "Insurance");
  await expect(status(page)).toHaveAttribute("data-freshness", "current");
  await settle(page, () => requests.roots.length + requests.chunks.length);
  // The cold sync asked for roots and chunks, never the legacy manifest.
  expect(requests.roots.length).toBeGreaterThan(0);
  expect(new Set(requests.chunks).size).toBeGreaterThan(currentRoot().pageChunks);
  expect(currentRoot().pageChunks).toBeGreaterThan(2);
  const legacy = mocks.manifest.filter(url => new URL(url).searchParams.get("root") !== "1"
    && !new URL(url).pathname.startsWith("/api/wiki/manifest/chunk"));
  expect(legacy).toEqual([]);

  const roots = requests.roots.length;
  const chunks = requests.chunks.length;
  mocks.setPageOverride("wiki/logistics/insurance", { title: "Insurance and Coverage", content: "# Insurance and Coverage\n\nRenamed upstream." });
  await page.evaluate(() => window.dispatchEvent(new Event("wiki-vite:refresh-manifest")));
  await waitForPageTitle(page, "Insurance and Coverage");
  await settle(page, () => requests.roots.length + requests.chunks.length);

  expect(requests.roots.length - roots).toBeGreaterThanOrEqual(1);
  expect(requests.roots.slice(roots).every(url => new URL(url).searchParams.get("have"))).toBe(true);
  expect(requests.chunks.length - chunks).toBeGreaterThanOrEqual(1);
  expect(requests.chunks.length - chunks).toBeLessThanOrEqual(2);
});

test("a server that answers root=1 with the legacy manifest still works", async ({ page }) => {
  const mocks = await installWikiApiMocks(page);
  await gotoWiki(page, insurance);
  await waitForPageTitle(page, "Insurance");
  await expect(status(page)).toHaveAttribute("data-freshness", "current");
  expect(mocks.manifest.some(url => new URL(url).searchParams.get("root") === "1")).toBe(true);
  mocks.setPageOverride("wiki/logistics/insurance", { title: "Insurance Renamed", content: "# Insurance Renamed\n\nLegacy path." });
  await page.evaluate(() => window.dispatchEvent(new Event("wiki-vite:refresh-manifest")));
  await waitForPageTitle(page, "Insurance Renamed");
});
