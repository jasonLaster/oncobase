import { afterEach, describe, expect, test } from "bun:test";
import { makeInMemoryAdapter } from "@livestore/adapter-web";
import { createStorePromise } from "@livestore/livestore";
import { events, schema, WIKI_CACHE_SCHEMA_VERSION } from "./schema";
import {
  assets$,
  fileTree$,
  pageContentBySlug$,
  pageIndex$,
  sidebarTree$,
  siteState$,
  stalePageContent$,
} from "./queries";

const stores: Array<{ shutdown: () => Promise<void> }> = [];

async function makeStore() {
  const store = await createStorePromise({
    schema,
    storeId: `test-${crypto.randomUUID()}`,
    adapter: makeInMemoryAdapter(),
    disableDevtools: true,
  });
  stores.push(store);
  return store;
}

afterEach(async () => {
  await Promise.all(stores.splice(0).map((store) => store.shutdown()));
});

test("cache eviction removes only selected bodies and preserves the manifest", async () => {
  const store = await makeStore();
  const body = { title: "Example", content: "body", tags: [], contentHash: "hash", sensitive: false, size: 4, fetchedAt: 1 };
  store.commit(events.pageContentFetched({ slug: "active", ...body }), events.pageContentFetched({ slug: "old", ...body }));
  const previousState = store.query(siteState$);
  store.commit(events.pageContentEvicted({ slugs: ["old"] }));
  expect(store.query(pageContentBySlug$("old"))).toBeNull();
  expect(store.query(pageContentBySlug$("active"))?.content).toBe("body");
  expect(store.query(siteState$)).toEqual(previousState);
});

describe("wiki vite LiveStore schema", () => {
  test("materializes manifests and page bodies", async () => {
    const store = await makeStore();
    store.commit(
      events.manifestApplied({
        siteSlug: "diana",
        scope: "public",
        manifestHash: "manifest-hash",
        generatedAt: "2026-05-09T12:00:00.000Z",
        receivedAt: 1,
        manifestSize: 100,
        compactTreeJson: JSON.stringify([["f", "index"]]),
        pagesJson: JSON.stringify([
          {
            slug: "index",
            title: "Index",
            tags: ["summary"],
            description: "Home",
            contentHash: "page-hash",
            sensitive: false,
            size: 12,
          },
        ]),
        assetsJson: JSON.stringify([]),
      }),
      events.pageContentFetched({
        slug: "index",
        title: "Index",
        content: "# Hello",
        tags: ["summary"],
        contentHash: "page-hash",
        sensitive: false,
        size: 7,
        fetchedAt: 2,
      }),
    );

    expect(store.query(siteState$)?.manifestHash).toBe("manifest-hash");
    expect(store.query(siteState$)?.lastValidatedAt).toBe(1);
    expect(store.query(siteState$)?.schemaVersion).toBe(WIKI_CACHE_SCHEMA_VERSION);
    expect(store.query(fileTree$)?.treeJson).toContain("index");
    // These queries share SQL but deliberately map to different result types.
    expect(Array.isArray(store.query(sidebarTree$))).toBe(true);
    expect(store.query(sidebarTree$)).toContainEqual(expect.objectContaining({ slug: "index", type: "file" }));
    expect(store.query(fileTree$)?.treeJson).toContain("index");
    expect(store.query(pageIndex$)).toHaveLength(1);
    expect(store.query(pageContentBySlug$("index"))?.content).toBe("# Hello");
    expect(store.query(pageContentBySlug$("index"))?.contentStatus).toBe("fresh");
  });

  test("records successful validation without rebuilding the persisted snapshot", async () => {
    const store = await makeStore();
    store.commit(
      events.manifestApplied({
        siteSlug: "diana",
        scope: "public",
        manifestHash: "manifest-hash",
        generatedAt: "2026-05-09T12:00:00.000Z",
        receivedAt: 1,
        manifestSize: 100,
        compactTreeJson: JSON.stringify([["f", "index"]]),
        pagesJson: JSON.stringify([
          {
            slug: "index",
            title: "Index",
            tags: [],
            description: null,
            contentHash: "page-hash",
            sensitive: false,
            size: 12,
          },
        ]),
        assetsJson: JSON.stringify([]),
      }),
      events.manifestValidated({
        manifestHash: "manifest-hash",
        validatedAt: 10,
      }),
    );

    expect(store.query(siteState$)).toEqual(
      expect.objectContaining({
        lastSyncAt: 1,
        lastValidatedAt: 10,
        manifestHash: "manifest-hash",
      }),
    );
    expect(store.query(fileTree$)?.updatedAt).toBe(1);
    expect(store.query(pageIndex$)).toHaveLength(1);
  });

  test("marks a first-boot partial manifest as provisional", async () => {
    const store = await makeStore();
    store.commit(
      events.manifestApplied({
        siteSlug: "diana",
        scope: "public",
        manifestHash: "partial-hash",
        generatedAt: "2026-05-09T12:00:00.000Z",
        receivedAt: 5,
        manifestSize: 20,
        compactTreeJson: JSON.stringify([["f", "index"]]),
        pagesJson: JSON.stringify([]),
        assetsJson: JSON.stringify([]),
      }),
      events.manifestMarkedProvisional({
        manifestHash: "partial-hash",
      }),
    );

    expect(store.query(siteState$)).toEqual(
      expect.objectContaining({
        manifestHash: "partial-hash",
        lastSyncAt: 5,
        lastValidatedAt: 0,
      }),
    );
  });

  test("marks stale and deleted page bodies during manifest reconciliation", async () => {
    const store = await makeStore();
    const manifest = (pages: Array<{ slug: string; title: string; hash: string }>) =>
      events.manifestApplied({
        siteSlug: "diana",
        scope: "public",
        manifestHash: crypto.randomUUID(),
        generatedAt: "2026-05-09T12:00:00.000Z",
        receivedAt: Date.now(),
        manifestSize: 100,
        compactTreeJson: JSON.stringify(pages.map((page) => ["f", page.slug])),
        pagesJson: JSON.stringify(
          pages.map((page) => ({
            slug: page.slug,
            title: page.title,
            tags: [],
            description: null,
            contentHash: page.hash,
            sensitive: false,
            size: 12,
          })),
        ),
        assetsJson: JSON.stringify([]),
      });

    store.commit(
      manifest([
        { slug: "index", title: "Index", hash: "hash-1" },
        { slug: "old", title: "Old", hash: "old-1" },
      ]),
      events.pageContentFetched({
        slug: "index",
        title: "Index",
        content: "# Hello",
        tags: [],
        contentHash: "hash-1",
        sensitive: false,
        size: 7,
        fetchedAt: 2,
      }),
      events.pageContentFetched({
        slug: "old",
        title: "Old",
        content: "# Old",
        tags: [],
        contentHash: "old-1",
        sensitive: false,
        size: 5,
        fetchedAt: 2,
      }),
      manifest([{ slug: "index", title: "Index", hash: "hash-2" }]),
    );

    expect(store.query(pageContentBySlug$("index"))?.contentStatus).toBe("stale");
    expect(store.query(pageContentBySlug$("index"))?.expectedContentHash).toBe("hash-2");
    expect(store.query(pageContentBySlug$("old"))?.contentStatus).toBe("deleted");
    expect(store.query(stalePageContent$).map((page) => page.slug)).toEqual([
      "index",
      "old",
    ]);
  });

  test("reconciliation refreshes current bodies and keeps missing ones missing, with the manifest's metadata", async () => {
    const store = await makeStore();
    const manifest = (pages: Array<{ slug: string; title: string; hash: string; tags?: string[]; sensitive?: boolean }>) =>
      events.manifestApplied({
        siteSlug: "diana", scope: "public", manifestHash: crypto.randomUUID(), generatedAt: "2026-05-09T12:00:00.000Z",
        receivedAt: 50, manifestSize: 100, compactTreeJson: "[]", assetsJson: "[]",
        pagesJson: JSON.stringify(pages.map(page => ({ slug: page.slug, title: page.title, tags: page.tags ?? [], description: null,
          contentHash: page.hash, sensitive: page.sensitive ?? false, size: 40 }))),
      });
    store.commit(
      manifest([{ slug: "index", title: "Index", hash: "hash-1" }, { slug: "gone", title: "Gone", hash: "g-1" }]),
      events.pageContentFetched({ slug: "index", title: "Old title", content: "# Hello", tags: [], contentHash: "hash-1", sensitive: false, size: 7, fetchedAt: 2 }),
      events.pageContentMissing({ slug: "gone", contentHash: "g-1", missingAt: 3 }),
      manifest([
        { slug: "index", title: "New title", hash: "hash-1", tags: ["care"], sensitive: true },
        { slug: "gone", title: "Gone again", hash: "g-2" },
      ]),
    );
    const index = store.query(pageContentBySlug$("index"))!;
    expect(index).toEqual(expect.objectContaining({ contentStatus: "fresh", title: "New title", tagsJson: '["care"]', sensitive: true,
      expectedContentHash: "hash-1", staleAt: null, deletedAt: null, missingAt: null, content: "# Hello" }));
    const gone = store.query(pageContentBySlug$("gone"))!;
    expect(gone).toEqual(expect.objectContaining({ contentStatus: "missing", title: "Gone again", expectedContentHash: "g-2", size: 40, missingAt: 3 }));
  });

  test("reconciliation keeps restricted and missing pages unavailable when this scope's manifest leaves them out", async () => {
    const store = await makeStore();
    // A password-only reader asks for a sensitive page before the public
    // manifest arrives; that manifest never lists it, which isn't a deletion.
    store.commit(
      events.pageContentUnavailable({ slug: "private/notes", title: "Notes", tags: [], contentHash: "n-1", sensitive: true, size: 10, unavailableAt: 3 }),
      events.pageContentMissing({ slug: "wiki/missing", contentHash: null, missingAt: 3 }),
      events.manifestApplied({
        siteSlug: "diana", scope: "public", manifestHash: crypto.randomUUID(), generatedAt: "2026-05-09T12:00:00.000Z",
        receivedAt: 50, manifestSize: 100, compactTreeJson: "[]", assetsJson: "[]",
        pagesJson: JSON.stringify([{ slug: "index", title: "Index", tags: [], description: null, contentHash: "h", sensitive: false, size: 1 }]),
      }),
    );
    expect(store.query(pageContentBySlug$("private/notes"))).toEqual(
      expect.objectContaining({ contentStatus: "sensitive-unavailable", missingAt: 3, deletedAt: null }));
    expect(store.query(pageContentBySlug$("wiki/missing"))).toEqual(
      expect.objectContaining({ contentStatus: "missing", missingAt: 3, deletedAt: null }));
  });

  test("separates missing pages and cache resets", async () => {
    const store = await makeStore();
    store.commit(
      events.pageContentMissing({
        slug: "wiki/missing",
        contentHash: null,
        missingAt: 3,
      }),
    );
    expect(store.query(pageContentBySlug$("wiki/missing"))?.missingAt).toBe(3);

    store.commit(events.cacheResetRequested({ requestedAt: 4 }));
    expect(store.query(pageContentBySlug$("wiki/missing"))).toBeNull();
  });
});


test("bulk manifest import preserves a full site's metadata and replacement semantics", async () => {
  const store = await makeStore();
  const pages = Array.from({ length: 6600 }, (_, i) => ({
    slug: `wiki/page-${i}`, title: `Page ${i}: quotes '\" and Unicode café`,
    tags: ["one", "two\nlines", "& <literal>"], description: i % 2 ? null : "Description",
    contentHash: i % 2 ? null : `hash-${i}`, sensitive: i % 2 === 1, size: 100 + i,
  }));
  const assets = [{ kind: "file" as const, path: "a'\" café.png", contentHash: null, size: null }, { kind: "pdf" as const, path: "report.pdf", contentHash: "pdf-hash", size: 300 }];
  const manifest = (replacement: typeof pages, files = assets) => events.manifestApplied({
    siteSlug: "diana", scope: "public", manifestHash: "bulk-" + replacement.length, generatedAt: "2026-09-07", receivedAt: 1,
    manifestSize: 1, compactTreeJson: "[]", pagesJson: JSON.stringify(replacement), assetsJson: JSON.stringify(files),
  });
  store.commit(manifest(pages));
  const rows = store.query(pageIndex$);
  expect(rows).toHaveLength(6600);
  for (const i of [0, 1, 6599]) {
    const { tags, ...expected } = pages[i]!;
    expect(rows.find(row => row.slug === expected.slug)).toEqual({ ...expected, tagsJson: JSON.stringify(tags) });
  }
  expect(store.query(assets$)).toEqual(assets);
  store.commit(manifest(pages.slice(0, 1), []));
  expect(store.query(pageIndex$)).toHaveLength(1);
  expect(store.query(assets$)).toEqual([]);
  expect(store.query(siteState$)?.manifestHash).toBe("bulk-1");
}, 30_000); // 6,600 pages: ~0.3s locally, but 5-7s on a loaded CI runner during the parallel unit run.

describe("page asset versions (W2)", () => {
  const manifest = (contentHash: string) => ({
    siteSlug: "diana", scope: "public" as const, manifestHash: `m-${contentHash}`, generatedAt: "now", receivedAt: 1, manifestSize: 1,
    compactTreeJson: "[]", assetsJson: "[]",
    pagesJson: JSON.stringify([{ slug: "a", title: "A", tags: [], description: null, contentHash, sensitive: false, size: 1 }]),
  });
  const body = (contentHash: string, assetHashes?: Record<string, string>) => events.pageContentFetched({
    slug: "a", title: "A", content: "![x](x.png)", tags: [], contentHash, sensitive: false, size: 1, fetchedAt: 2, ...(assetHashes ? { assetHashes } : {}),
  });

  test("a body stores its image hashes; an image-only change marks it stale", async () => {
    const store = await makeStore();
    store.commit(events.manifestApplied(manifest("c.v1")), body("c.v1", { "x.png": "x1" }));
    expect(store.query(pageContentBySlug$("a"))).toMatchObject({ contentStatus: "fresh", assetHashesJson: JSON.stringify({ "x.png": "x1" }) });
    store.commit(events.manifestApplied(manifest("c.v2")));
    expect(store.query(pageContentBySlug$("a"))?.contentStatus).toBe("stale");
    store.commit(body("c.v2", { "x.png": "x2" }));
    expect(store.query(pageContentBySlug$("a"))).toMatchObject({ contentStatus: "fresh", contentHash: "c.v2" });
  });

  test("a body answers its index row's version when the content matches, so versions never loop", async () => {
    const store = await makeStore();
    // An index without an asset version (older or live-built manifest), a body with one.
    store.commit(events.manifestApplied(manifest("c")), body("c.v1"));
    expect(store.query(pageContentBySlug$("a"))).toMatchObject({ contentHash: "c", expectedContentHash: "c", contentStatus: "fresh" });
    // A body newer than its index answers the index's version; the next manifest refreshes it once.
    store.commit(events.manifestApplied(manifest("c.v1")), body("c.v2"));
    expect(store.query(pageContentBySlug$("a"))?.contentHash).toBe("c.v1");
    // Different content never adopts.
    store.commit(body("d.v2"));
    expect(store.query(pageContentBySlug$("a"))?.contentHash).toBe("d.v2");
    store.commit(events.manifestApplied(manifest("c.v1")));
    expect(store.query(pageContentBySlug$("a"))?.contentStatus).toBe("stale");
  });

  test("events committed before W2 (no image hashes) still materialize", async () => {
    const store = await makeStore();
    store.commit(body("c"));
    expect(store.query(pageContentBySlug$("a"))?.assetHashesJson).toBeNull();
  });
});

test("manifest asset versions and body asset versions key rows the same way", async () => {
  const { manifestToEvent, pageToEvent } = await import("./wiki-events");
  const page = { slug: "a", title: "A", tags: [], description: null, contentHash: "c", sensitive: false, size: 1 };
  const event = manifestToEvent({ schemaVersion: 1, siteSlug: "diana", scope: "public", manifestHash: "m", generatedAt: "now", compactTree: [],
    pages: [page, { ...page, slug: "b" }], assets: [], assetVersions: [["a", "v1"]] }, 1);
  expect(JSON.parse(event.args.pagesJson).map((row: { contentHash: string }) => row.contentHash)).toEqual(["c.v1", "c"]);
  expect(pageToEvent({ ...page, content: "x", assetsVersion: "v1", assetHashes: { "x.png": "h" } }).args)
    .toMatchObject({ contentHash: "c.v1", assetHashes: { "x.png": "h" } });
});
