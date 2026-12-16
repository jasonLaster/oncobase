// P11 for assets: PDF hashes travel in the manifest; image hashes travel with
// page bodies, and page asset versions in the manifest move a body's URL when
// only its images change. Both feed content-addressed `/api/file?...&v=<hash>`.
import { describe, expect, test } from "bun:test";
import { isGlobalManifestAsset, isListedManifestAsset, isManifestFileAssetPath, parseWikiPageBatch, readerContentVersion, type WikiManifest, type WikiManifestPage, type WikiPageBatch } from "./index";
import { pageImageCandidatePaths } from "./page-assets";
import {
  createManifestSnapshotCache,
  createWikiManifestResponse,
  createWikiPagesResponse,
  type PageAssetsRecord,
  type AssetVisibilityRecord,
  type WikiApiContext,
  type WikiSessionOverlayPage,
} from "./server";

const page = (slug: string, sensitive = false): WikiManifestPage => ({
  slug, title: slug, tags: [], description: null, contentHash: `${slug}-hash`, sensitive, size: 4,
});

type Row = AssetVisibilityRecord & { contentHash: string | null };

function fixture() {
  const pdfs: Row[] = [
    { path: "private/plan.pdf", ownerSlugs: ["private/plan"], sensitive: true, contentHash: "plan-pdf-1" },
    { path: "sources/one.pdf", ownerSlugs: [], sensitive: false, contentHash: "one-pdf-1" },
  ];
  const files: Row[] = [
    { path: "wiki/images/chart.png", ownerSlugs: [], sensitive: false, contentHash: "chart-1" },
    { path: "wiki/images/legacy.jpg", ownerSlugs: [], sensitive: false, contentHash: null },
    { path: "wiki/data/table.csv", ownerSlugs: [], sensitive: false, contentHash: "csv-1" },
    { path: "private/scan.png", ownerSlugs: ["private/plan"], sensitive: true, contentHash: "scan-1" },
    { path: "private/notes.txt", ownerSlugs: ["private/plan"], sensitive: true, contentHash: "notes-1" },
  ];
  const calls = { file: 0, pageAssets: 0 };
  const versions: Array<{ slug: string; version: string }> = [];
  const visible = (rows: Row[], includeSensitive?: boolean) =>
    ({ page: rows.filter(row => includeSensitive || !row.sensitive).map(row => ({ ...row })), isDone: true, continueCursor: null });
  const context: WikiApiContext = {
    siteSlug: "diana",
    getSessionUser: async (request) => request.headers.get("x-user") ? { _id: "reader" } : null,
    documents: {
      listManifestPage: async ({ includeSensitive }) =>
        ({ page: includeSensitive ? [page("index"), page("private/plan", true)] : [page("index")], isDone: true, continueCursor: null }),
      listPageWithContent: async () => ({ page: [], isDone: true, continueCursor: null }),
      listPdfAssetPathsPage: async () => ({ page: [], isDone: true, continueCursor: null }),
      listFileAssetPathsPage: async () => ({ page: [], isDone: true, continueCursor: null }),
      listPdfAssetVisibilityPage: async ({ includeSensitive }) => visible(pdfs, includeSensitive),
      listFileAssetVisibilityPage: async ({ includeSensitive }) => { calls.file++; return visible(files, includeSensitive); },
      listPageAssetVersionsPage: async () => ({ page: versions.map(row => ({ ...row })), isDone: true, continueCursor: null }),
      getBySlug: async () => null,
    },
  };
  const build = async () => (await (await createWikiManifestResponse(
    new Request("https://manifest.internal/api/wiki/manifest?scope=public"),
    { ...context, manifestAssetVersions: true },
  )).json()) as WikiManifest;
  return { context, pdfs, files, calls, versions, build };
}

const hashes = (manifest: WikiManifest) => Object.fromEntries(manifest.assets.map(asset => [`${asset.kind}:${asset.path}`, asset.contentHash]));

describe("asset hashes in the manifest", () => {
  test("the snapshot builder lists public PDFs with their stored hashes, and no images", async () => {
    const f = fixture();
    const manifest = await f.build();
    expect(hashes(manifest)).toEqual({ "pdf:sources/one.pdf": "one-pdf-1" });
    expect(f.calls.file).toBe(0);
    expect(manifest.assetVersions).toBeUndefined();
    const tree = JSON.stringify(manifest.compactTree);
    expect(tree).toContain("one");
    expect(tree).not.toContain("chart");
  });

  test("live manifests do not scan the file catalog", async () => {
    const f = fixture();
    const live = (await (await createWikiManifestResponse(new Request("https://test/api/wiki/manifest?scope=public"), f.context)).json()) as WikiManifest;
    expect(f.calls.file).toBe(0);
    expect(hashes(live)).toEqual({ "pdf:sources/one.pdf": "one-pdf-1" });
  });

  test("an image change alone leaves the manifest; a page asset version moves it", async () => {
    const f = fixture();
    const before = await f.build();
    f.files[0]!.contentHash = "chart-2";
    expect((await f.build()).manifestHash).toBe(before.manifestHash);
    // The writer stamps the image's owners; only listed pages are published.
    f.versions.push({ slug: "index", version: "v1" }, { slug: "private/plan", version: "v9" });
    const after = await f.build();
    expect(after.assetVersions).toEqual([["index", "v1"]]);
    expect(after.manifestHash).not.toBe(before.manifestHash);
  });

  test("a backend without hashes keeps assets listed with null hashes", async () => {
    const f = fixture();
    for (const row of [...f.pdfs, ...f.files]) delete (row as Partial<Row>).contentHash;
    const manifest = await f.build();
    expect(manifest.assets.every(asset => asset.contentHash === null)).toBe(true);
    expect(manifest.assets.map(asset => asset.path)).toContain("sources/one.pdf");
  });
});

describe("asset hashes in the signed-in overlay", () => {
  async function overlayFixture(options: { files: boolean; onOverlay?: WikiApiContext["onManifestOverlay"] }) {
    const f = fixture();
    f.versions.push({ slug: "index", version: "v1" });
    const snapshot = await f.build();
    const json = JSON.stringify(snapshot);
    const fence = { manifestRevision: 1, accessRevision: 1, policyVersion: 1, snapshotHash: snapshot.manifestHash, publishing: false };
    const requests: Array<Record<string, unknown>> = [];
    f.context.access = {
      canUserAccessSlug: async () => true,
      filterAccessibleSlugs: async (_user, slugs) => slugs.map(slug => ({ slug, allowed: true, hasDocument: true })),
      getAllowedSlugs: async () => ["private/plan"],
      getManifestState: async () => ({ ...fence }),
      listSessionManifestOverlay: async (_user, args) => {
        requests.push({ ...args });
        const result: WikiSessionOverlayPage = {
          fence: { ...fence },
          snapshot: args.includeSnapshot ? { hash: snapshot.manifestHash, read: async () => { requests.push({ read: "overlay" }); return json; } } : null,
          pages: args.pages === null ? [page("private/plan", true)] : [],
          pagesDone: true, pagesCursor: null,
          assets: args.assets === null ? f.pdfs.map(row => row.path) : [],
          assetHashes: args.assets === null ? f.pdfs.map(row => row.contentHash) : [],
          assetsDone: true, assetsCursor: null,
          scan: {
            pages: { read: 2, deleted: 0, denied: 1, kept: 1 },
            assets: { read: 3, deleted: 1, denied: 0, kept: 2, lookups: 2 },
            files: { read: 4, deleted: 2, denied: 1, kept: 1, lookups: 1 },
          },
        };
        if (options.files) {
          // Two pages of sensitive files, so the files cursor is followed.
          const sensitive = f.files.filter(row => row.sensitive);
          const firstPage = args.files === null;
          const rows = firstPage ? sensitive.slice(0, 1) : args.files === "more" ? sensitive.slice(1) : [];
          Object.assign(result, {
            files: rows.map(row => row.path), fileHashes: rows.map(row => row.contentHash),
            filesDone: !firstPage, filesCursor: firstPage ? "more" : null,
          });
        }
        return result;
      },
    };
    f.context.getManifestSnapshot = async () => ({ hash: snapshot.manifestHash, revision: 1, read: async () => { requests.push({ read: "current" }); return json; } });
    f.context.manifestSnapshotCache = createManifestSnapshotCache();
    f.context.onManifestOverlay = options.onOverlay;
    const response = await createWikiManifestResponse(
      new Request("https://test/api/wiki/manifest?scope=session", { headers: { "x-user": "reader" } }), f.context);
    expect(response.headers.get("X-Wiki-Manifest-Source")).toBe("snapshot-overlay");
    return { manifest: (await response.json()) as WikiManifest, requests };
  }

  test("PDF hashes and the user's sensitive images; public image versions come from the base", async () => {
    const { manifest, requests } = await overlayFixture({ files: true });
    expect(hashes(manifest)).toEqual({
      "pdf:private/plan.pdf": "plan-pdf-1",
      "pdf:sources/one.pdf": "one-pdf-1",
      "file:private/scan.png": "scan-1",
    });
    expect(manifest.assetVersions).toEqual([["index", "v1"]]);
    expect(requests.filter(args => !("read" in args)).map(args => args.files)).toEqual([null, "more"]);
  });

  test("the public base loads once, alongside the overlay calls rather than after them", async () => {
    const { requests } = await overlayFixture({ files: true });
    const reads = requests.flatMap((args, index) => "read" in args ? [index] : []);
    expect(reads).toHaveLength(1);
    // Started before the overlay's second call, not after the last one.
    expect(reads[0]).toBeLessThan(requests.findIndex(args => args.files === "more"));
  });

  test("the overlay's per-call scan counts are summed and reported once", async () => {
    const reports: unknown[] = [];
    await overlayFixture({ files: true, onOverlay: stats => reports.push(stats) });
    expect(reports).toEqual([{
      calls: 2,
      lookups: 6,
      pages: { read: 4, deleted: 0, denied: 2, kept: 2 },
      assets: { read: 6, deleted: 2, denied: 0, kept: 4 },
      files: { read: 8, deleted: 4, denied: 2, kept: 2 },
    }]);
  });

  test("a backend that predates the files list still serves PDFs (with hashes when given)", async () => {
    const { manifest } = await overlayFixture({ files: false });
    expect(hashes(manifest)).toEqual({ "pdf:private/plan.pdf": "plan-pdf-1", "pdf:sources/one.pdf": "one-pdf-1" });
  });
});

test("only PDFs are browsable or in the global manifest; images are versioned file assets", () => {
  expect(isListedManifestAsset({ kind: "pdf", path: "a.pdf" })).toBe(true);
  expect(isListedManifestAsset({ kind: "file", path: "a.png" })).toBe(false);
  expect(isGlobalManifestAsset({ kind: "pdf", path: "a.pdf" })).toBe(true);
  expect(isGlobalManifestAsset({ kind: "file", path: "a.png" })).toBe(false);
  for (const path of ["a.png", "b/c.JPG", "d.jpeg", "e.webp", "f.svg", "g.gif", "h.avif"]) expect(isManifestFileAssetPath(path)).toBe(true);
  for (const path of ["a.csv", "b.json", "c.txt", "d.pdf", "png"]) expect(isManifestFileAssetPath(path)).toBe(false);
});

describe("image hashes in page bodies", () => {
  const body = (slug: string, content: string, sensitive = false) => ({ slug, title: slug, content, tags: [], contentHash: `${slug}-hash`, sensitive });
  function pagesFixture(lookup?: (pages: Array<{ slug: string; paths: string[] }>) => Promise<PageAssetsRecord[]>) {
    const requests: Array<Array<{ slug: string; paths: string[] }>> = [];
    const docs = new Map([
      ["wiki/a", body("wiki/a", "![chart](images/chart.png) and ![x](https://example.test/x.png) [pdf](one.pdf)")],
      ["private/plan", body("private/plan", "![scan](scan.png)", true)],
    ]);
    const context: WikiApiContext = {
      siteSlug: "diana",
      getSessionUser: async () => ({ _id: "reader" }),
      access: {
        canUserAccessSlug: async () => true,
        filterAccessibleSlugs: async (_user, slugs) => slugs.map(slug => ({ slug, allowed: true, hasDocument: true })),
        getAllowedSlugs: async () => ["private/plan"],
      },
      documents: {
        listManifestPage: async () => ({ page: [], isDone: true, continueCursor: null }),
        listPageWithContent: async () => ({ page: [...docs.values()], isDone: true, continueCursor: null }),
        listPdfAssetPathsPage: async () => ({ page: [], isDone: true, continueCursor: null }),
        listFileAssetPathsPage: async () => ({ page: [], isDone: true, continueCursor: null }),
        listPdfAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
        listFileAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
        getBySlug: async ({ slug }) => docs.get(slug) ?? null,
        getPageAssets: async ({ pages }) => {
          requests.push(pages);
          if (lookup) return lookup(pages);
          return pages.map(page => ({ slug: page.slug, version: "s1", hashes: page.paths.includes("wiki/images/chart.png") ? [["wiki/images/chart.png", "chart-1"]] : [] }));
        },
      },
    };
    const fetch = async (query: string) => {
      const response = await createWikiPagesResponse(new Request(`https://test/api/wiki/pages?scope=session&${query}`), context);
      return { response, batch: parseWikiPageBatch(await response.json()) as WikiPageBatch };
    };
    return { context, requests, fetch };
  }

  test("public bodies carry their images' hashes and asset version; restricted bodies carry neither", async () => {
    const f = pagesFixture();
    const { batch } = await f.fetch("slugs=wiki/a,private/plan");
    const [publicPage, restricted] = batch.pages;
    expect(publicPage!.assetHashes).toEqual({ "wiki/images/chart.png": "chart-1" });
    expect(publicPage!.assetsVersion).toBe("s1");
    expect(restricted!.assetHashes).toBeUndefined();
    expect(restricted!.assetsVersion).toBeUndefined();
    // Only the public page is looked up, with only its local image candidates.
    expect(f.requests).toEqual([[{ slug: "wiki/a", paths: ["images/chart.png", "wiki/images/chart.png"] }]]);
  });

  test("the long cache needs the body's full reader version", async () => {
    const f = pagesFixture();
    const plain = await f.fetch("slugs=wiki/a&v=wiki/a-hash");
    expect(plain.response.headers.get("X-Wiki-Version")).toBe("mismatch");
    const full = await f.fetch(`slugs=wiki/a&v=${readerContentVersion("wiki/a-hash", "s1")}`);
    expect(full.response.headers.get("X-Wiki-Version")).toBe("match");
    expect(full.response.headers.get("Cache-Control")).toContain("immutable");
  });

  test("the validator moves when only an image hash moves", async () => {
    let hash = "chart-1";
    const f = pagesFixture(async pages => pages.map(page => ({ slug: page.slug, version: null, hashes: [["wiki/images/chart.png", hash]] })));
    const first = (await f.fetch("slugs=wiki/a")).response.headers.get("ETag");
    hash = "chart-2";
    expect((await f.fetch("slugs=wiki/a")).response.headers.get("ETag")).not.toBe(first);
  });

  test("a failed lookup serves bodies without image hashes", async () => {
    const f = pagesFixture(async () => { throw new Error("Could not find public function"); });
    const { response, batch } = await f.fetch("slugs=wiki/a");
    expect(response.status).toBe(200);
    expect(batch.pages[0]!.assetHashes).toBeUndefined();
    expect(batch.pages[0]!.content).toContain("chart");
  });
});

test("image candidates resolve the way the reader resolves image sources", () => {
  expect(pageImageCandidatePaths("notes/topic/index", [
    "![a](../img/a.png)", "![b](/root/b.JPG)", "<img src=\"c.svg\">", "![[d.webp]]",
    "![e](/api/file?path=x%2Fe.png)", "![f](data:image/png;base64,AA)", "[doc](g.pdf)", "![h](h.png?raw=1#frag)",
    "<img data-theme-pair src=\"t-light.png\">",
  ].join("\n"))).toEqual([
    "c.svg", "d.webp", "h.png", "img/a.png", "notes/img/a.png", "notes/topic/c.svg", "notes/topic/d.webp", "notes/topic/h.png",
    "notes/topic/t-dark.png", "notes/topic/t-light.png", "root/b.JPG", "t-dark.png", "t-light.png", "x/e.png",
  ]);
});
