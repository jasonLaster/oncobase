import { createHash } from "node:crypto";
import { test, expect } from "bun:test";
import { createWikiManifestResponse, type WikiApiDocumentsGateway } from "@oncobase/wiki-content/server";
import { patchManifestPages } from "./manifestDelta";

test("incremental public page metadata matches a complete rebuild; unsafe dependencies fall back", async () => {
  const page = (slug: string) => ({ slug, title: slug, tags: [], description: null, contentHash: "old", sensitive: false, size: 1 });
  const pages = [page("home"), page("folder/other")];
  const documents: WikiApiDocumentsGateway = {
    listManifestPage: async () => ({ page: pages, isDone: true, continueCursor: null }),
    listPdfAssetVisibilityPage: async () => ({ page: [{ path: "file.pdf", ownerSlugs: ["home"], sensitive: false }], isDone: true, continueCursor: null }),
    listFileAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listPageWithContent: async () => { throw Error("unexpected fallback"); },
    listPdfAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    listFileAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    getBySlug: async () => null,
  };
  const build = async () => (await createWikiManifestResponse(new Request("https://fixture.test/api/wiki/manifest?scope=public"), { siteSlug: "alpha", documents, getSessionUser: async () => null })).json();
  const base = await build();
  pages[0] = { ...pages[0], title: "New title", contentHash: "new", size: 20 };
  const patched = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, [pages[0]]))!);
  const full = await build();
  expect({ ...patched, generatedAt: "" }).toEqual({ ...full, generatedAt: "" });
  expect(patched.pages.find((page: any) => page.slug === "folder/other")).toEqual(base.pages.find((page: any) => page.slug === "folder/other"));
  expect(patched.assets).toEqual(base.assets);
  expect(await patchManifestPages(base, "beta", base.manifestHash, [pages[0]])).toBeNull();
  expect(await patchManifestPages(base, "alpha", "wrong", [pages[0]])).toBeNull();
  const additions = ["new/deep/page", "home/child", "file", ".hidden/page", "z-last", "a-first"].map(page);
  pages.push(...additions);
  const extended = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, [pages[0], ...additions]))!);
  const rebuilt = await build();
  expect({ ...extended, generatedAt: "" }).toEqual({ ...rebuilt, generatedAt: "" });
  expect(await patchManifestPages(base, "alpha", base.manifestHash, [{ ...pages[0], sensitive: true }])).toBeNull();
  expect(await patchManifestPages(base, "alpha", base.manifestHash, [pages[0], pages[0]])).toBeNull();
  expect(await patchManifestPages({ ...base, pages: [] }, "alpha", base.manifestHash, [pages[0]])).toBeNull();
});

test("pages that became sensitive or were deleted are removed exactly like a complete rebuild", async () => {
  const page = (slug: string) => ({ slug, title: slug, tags: [], description: null, contentHash: "h", sensitive: false, size: 1 });
  let pages = [page("home"), page("folder/other"), page("folder/third"), page("solo/only")];
  const documents: WikiApiDocumentsGateway = {
    listManifestPage: async () => ({ page: pages, isDone: true, continueCursor: null }),
    listPdfAssetVisibilityPage: async () => ({ page: [{ path: "folder/file.pdf", ownerSlugs: ["folder/other"], sensitive: false }], isDone: true, continueCursor: null }),
    listFileAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listPageWithContent: async () => { throw Error("unexpected fallback"); },
    listPdfAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    listFileAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    getBySlug: async () => null,
  };
  const build = async () => (await createWikiManifestResponse(new Request("https://fixture.test/api/wiki/manifest?scope=public"), { siteSlug: "alpha", documents, getSessionUser: async () => null })).json();
  const strip = (manifest: any) => ({ ...manifest, generatedAt: "" });
  const base = await build();

  // One page leaves, another changes, and a whole folder empties out.
  const home = { ...page("home"), title: "Home v2", contentHash: "h2" };
  pages = [home, page("folder/third")];
  const patched = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, [home], [], ["folder/other", "solo/only"]))!);
  expect(strip(patched)).toEqual(strip(await build()));
  expect(patched.compactTree).not.toEqual(base.compactTree);

  // Removing a page the public manifest never listed (a new sensitive page) is a no-op.
  const unchanged = JSON.parse((await patchManifestPages(patched, "alpha", patched.manifestHash, [], [], ["never-public"]))!);
  expect(strip(unchanged)).toEqual(strip(patched));

  // A page that comes back public is an addition.
  pages = [home, page("folder/other"), page("folder/third")];
  const restored = JSON.parse((await patchManifestPages(patched, "alpha", patched.manifestHash, [page("folder/other")]))!);
  expect(strip(restored)).toEqual(strip(await build()));

  // A slug cannot be both updated and removed.
  expect(await patchManifestPages(base, "alpha", base.manifestHash, [home], [], ["home"])).toBeNull();
});

test("stored Convex key order is preserved while validating and patching the manifest", async () => {
  const pages = [{ contentHash: "old", description: null, sensitive: false, size: 1, slug: "home", tags: [], title: "Home" }];
  const core = { schemaVersion: 1, siteSlug: "alpha", scope: "public", compactTree: [["f", "home"]], pages, assets: [] };
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
  const base = { ...core, manifestHash: hash(core), generatedAt: "fixture" };
  const changed = { slug: "home", title: "Updated", tags: [], description: null, contentHash: "new", sensitive: false, size: 2 };
  const patched = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, [changed]))!);
  expect(patched.manifestHash).toBe(hash({ ...core, pages: [{ ...pages[0], ...changed }] }));
});


test("additions with Convex wire key ordering and an empty base match a full rebuild", async () => {
  const pages: any[] = [];
  const documents: WikiApiDocumentsGateway = {
    listManifestPage: async () => ({ page: pages, isDone: true, continueCursor: null }),
    listPdfAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listFileAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listPageWithContent: async () => { throw Error("unexpected fallback"); },
    listPdfAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    listFileAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    getBySlug: async () => null,
  };
  const build = async () => (await createWikiManifestResponse(new Request("https://fixture.test/api/wiki/manifest?scope=public"), { siteSlug: "alpha", documents, getSessionUser: async () => null })).json();
  const base = await build();
  pages.push({ contentHash: "new", description: null, sensitive: false, size: 1, slug: "new", tags: [], title: "New" });
  const patched = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, pages))!);
  expect({ ...patched, generatedAt: "" }).toEqual({ ...await build(), generatedAt: "" });
});

test("asset upserts match a complete rebuild: hashes, additions, unlisted files and newly sensitive assets", async () => {
  const pages = [{ slug: "home", title: "home", tags: [], description: null, contentHash: "h", sensitive: false, size: 1 }];
  type Row = { path: string; ownerSlugs: string[]; sensitive: boolean; contentHash: string | null };
  const pdfs: Row[] = [{ path: "b.pdf", ownerSlugs: ["home"], sensitive: false, contentHash: "p1" }, { path: "secret.pdf", ownerSlugs: [], sensitive: true, contentHash: "s" }];
  const files: Row[] = [{ path: "img/b.png", ownerSlugs: ["home"], sensitive: false, contentHash: "f1" }];
  const sorted = (rows: Row[]) => [...rows].sort((a, b) => a.path < b.path ? -1 : 1);
  const documents: WikiApiDocumentsGateway = {
    listManifestPage: async () => ({ page: pages, isDone: true, continueCursor: null }),
    // The public builder skips sensitive rows before listing them, as Convex does.
    listPdfAssetVisibilityPage: async () => ({ page: sorted(pdfs).filter(row => !row.sensitive), isDone: true, continueCursor: null }),
    listFileAssetVisibilityPage: async () => ({ page: sorted(files).filter(row => !row.sensitive), isDone: true, continueCursor: null }),
    listPageWithContent: async () => { throw Error("unexpected fallback"); },
    listPdfAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    listFileAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    getBySlug: async () => null,
  };
  const build = async () => (await createWikiManifestResponse(new Request("https://fixture.test/api/wiki/manifest?scope=public"),
    { siteSlug: "alpha", documents, manifestAssetVersions: true, getSessionUser: async () => null })).json();
  const base = await build();
  expect(base.assets.map((asset: { path: string }) => asset.path)).toEqual(["b.pdf"]);
  const upsert = (kind: "pdf" | "file", row: Row) => {
    const rows = kind === "pdf" ? pdfs : files;
    const index = rows.findIndex(existing => existing.path === row.path);
    if (index >= 0) rows[index] = row; else rows.push(row);
    return { kind, path: row.path, listed: !row.sensitive, contentHash: row.contentHash };
  };
  const updates = [
    upsert("pdf", { path: "b.pdf", ownerSlugs: ["home"], sensitive: false, contentHash: "p2" }), // hash change
    upsert("pdf", { path: "a.pdf", ownerSlugs: ["home"], sensitive: false, contentHash: "pa" }), // new, sorts first
    upsert("pdf", { path: "c.pdf", ownerSlugs: ["home"], sensitive: false, contentHash: "pc" }), // new, last PDF
    upsert("file", { path: "img/a.png", ownerSlugs: ["home"], sensitive: false, contentHash: "fa" }), // images are never listed (W2)
    upsert("file", { path: "data.csv", ownerSlugs: ["home"], sensitive: false, contentHash: "csv" }), // never listed
    upsert("file", { path: "img/b.png", ownerSlugs: [], sensitive: true, contentHash: "f2" }),
    upsert("pdf", { path: "secret.pdf", ownerSlugs: [], sensitive: true, contentHash: "s2" }), // stays hidden
  ];
  const patched = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, [], updates))!);
  const full = await build();
  expect({ ...patched, generatedAt: "" }).toEqual({ ...full, generatedAt: "" });
  expect(patched.compactTree).not.toEqual(base.compactTree);
  // A PDF hash change alone keeps the tree.
  const rehashed = JSON.parse((await patchManifestPages(full, "alpha", full.manifestHash, [], [upsert("pdf", { path: "a.pdf", ownerSlugs: ["home"], sensitive: false, contentHash: "pa2" })]))!);
  expect({ ...rehashed, generatedAt: "" }).toEqual({ ...await build(), generatedAt: "" });
  expect(rehashed.compactTree).toEqual(full.compactTree);
  // A PDF that becomes sensitive leaves the tree.
  const hidden = JSON.parse((await patchManifestPages(rehashed, "alpha", rehashed.manifestHash, [], [upsert("pdf", { path: "c.pdf", ownerSlugs: [], sensitive: true, contentHash: "pc" })]))!);
  expect({ ...hidden, generatedAt: "" }).toEqual({ ...await build(), generatedAt: "" });
});

test("page asset versions: an image-only change patches exactly like a complete rebuild", async () => {
  const page = (slug: string) => ({ slug, title: slug, tags: [], description: null, contentHash: "h", sensitive: false, size: 1 });
  const pages = [page("a"), page("b"), page("c")];
  const versions: Array<{ slug: string; version: string }> = [];
  const documents: WikiApiDocumentsGateway = {
    listManifestPage: async () => ({ page: pages, isDone: true, continueCursor: null }),
    listPdfAssetVisibilityPage: async () => ({ page: [], isDone: true, continueCursor: null }),
    listFileAssetVisibilityPage: async () => { throw Error("the builder no longer lists files"); },
    listPageAssetVersionsPage: async () => ({ page: [...versions].sort((x, y) => x.slug < y.slug ? -1 : 1), isDone: true, continueCursor: null }),
    listPageWithContent: async () => { throw Error("unexpected fallback"); },
    listPdfAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    listFileAssetPathsPage: async () => { throw Error("unexpected fallback"); },
    getBySlug: async () => null,
  };
  const build = async () => (await createWikiManifestResponse(new Request("https://fixture.test/api/wiki/manifest?scope=public"),
    { siteSlug: "alpha", documents, manifestAssetVersions: true, getSessionUser: async () => null })).json();
  const strip = (manifest: any) => ({ ...manifest, generatedAt: "" });
  const base = await build();
  expect(base.assetVersions).toBeUndefined();

  // An image owned by b and c changes: both are journaled with their new versions.
  versions.push({ slug: "c", version: "c1" }, { slug: "b", version: "b1" });
  const stamped = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, [{ ...page("b"), assetsVersion: "b1" }, { ...page("c"), assetsVersion: "c1" }]))!);
  expect(strip(stamped)).toEqual(strip(await build()));
  expect(stamped.assetVersions).toEqual([["b", "b1"], ["c", "c1"]]);
  expect(stamped.pages).toEqual(base.pages);

  // A later change to b only; c keeps its version from the base.
  versions[1] = { slug: "b", version: "b2" };
  const again = JSON.parse((await patchManifestPages(stamped, "alpha", stamped.manifestHash, [{ ...page("b"), assetsVersion: "b2" }]))!);
  expect(strip(again)).toEqual(strip(await build()));

  // A page that leaves the public manifest takes its version with it.
  pages.splice(2, 1);
  const removed = JSON.parse((await patchManifestPages(again, "alpha", again.manifestHash, [], [], ["c"]))!);
  expect(strip(removed)).toEqual(strip(await build()));
  expect(removed.assetVersions).toEqual([["b", "b2"]]);
});

test("a pre-W2 base listing images patches into the PDF-only shape of a complete rebuild", async () => {
  const pages = [{ slug: "home", title: "home", tags: [], description: null, contentHash: "h", sensitive: false, size: 1 }];
  const core = { schemaVersion: 1, siteSlug: "alpha", scope: "public", compactTree: [["f", "home"]], pages,
    assets: [{ kind: "pdf", path: "a.pdf", contentHash: "p", size: null }, { kind: "file", path: "img/a.png", contentHash: "i", size: null }] };
  const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);
  const base = { ...core, manifestHash: hash(core), generatedAt: "fixture" };
  const patched = JSON.parse((await patchManifestPages(base, "alpha", base.manifestHash, [{ ...pages[0]!, contentHash: "h2" }]))!);
  expect(patched.assets).toEqual([{ kind: "pdf", path: "a.pdf", contentHash: "p", size: null }]);
  expect(patched.manifestHash).toBe(hash({ ...core, pages: [{ ...pages[0], contentHash: "h2" }], assets: patched.assets }));
});
