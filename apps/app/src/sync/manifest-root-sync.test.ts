import { describe, expect, test } from "bun:test";
import { readerContentVersion, type FetchManifestChunksResult, type WikiManifestRoot, type WikiManifestRootValidation, type WikiManifestValidation } from "@oncobase/wiki-content";
import { sortRows, type PageRow } from "@oncobase/wiki-content/manifest-chunks";
import { events, schema } from "../livestore/schema";
import { assets$, compactTree$, manifestChunks$, pageContentBySlug$, pageIndex$, siteState$ } from "../livestore/queries";
import { manifestToEvent } from "../livestore/wiki-events";
import { batchPieces, heldAfter, planChunkSync, POISONED_HASH, type Entries } from "./manifest-root-sync";
import { createSyncController, type SyncEnvironment } from "./sync-controller";
import { fetcher, legacyManifest, makeStore, mutate, page, random, randomSite, serve, snapshot, stores, sync, type Served, type Site } from "./manifest-root-sync.fixtures";

describe("v2.ManifestChunksApplied", () => {
  test("the materializer is deterministic and reads nothing", () => {
    const materializers = (schema.state as unknown as { materializers: Map<string, (args: unknown, context: unknown) => unknown> }).materializers;
    const materialize = materializers.get("v2.ManifestChunksApplied")!;
    const args = {
      siteSlug: "site", scope: "session", manifestHash: "m", generatedAt: "g", receivedAt: 5, manifestSize: 10, overlayHash: "o",
      entriesJson: JSON.stringify([["pages", "a", "h1", 1, 10]]),
      ranges: [{ section: "pages", from: null, to: "m", rowsJson: JSON.stringify([page("a", 1)]) }, { section: "dirs", from: null, to: null, rowsJson: "[]" }],
      overlay: { pagesJson: "[]", assetsJson: "[]" },
    };
    // A context that throws on any read: the statements depend only on the event.
    const context = new Proxy({}, { get: (_, key) => { throw new Error(`materializer read context.${String(key)}`); } });
    const first = JSON.stringify(materialize(args, context), (_, value) => value instanceof Set ? [...value] : value);
    const second = JSON.stringify(materialize(structuredClone(args), context), (_, value) => value instanceof Set ? [...value] : value);
    expect(second).toBe(first);
  });

  test("a chunk sync matches the legacy import of the same site (rows, asset versions, tree)", async () => {
    const site = randomSite(random(1));
    const chunked = await makeStore();
    expect((await sync(chunked, serve(site))).status).toBe("applied");
    const legacy = await makeStore();
    legacy.commit(manifestToEvent(legacyManifest(site), 1));
    expect(chunked.query(pageIndex$)).toEqual(legacy.query(pageIndex$));
    expect(chunked.query(assets$)).toEqual(legacy.query(assets$));
    expect(chunked.query(compactTree$)).toEqual(legacy.query(compactTree$));
    // W2's image version is part of the reader's body version either way.
    const versioned = [...site.pages.values()].find(row => row[7])!;
    expect(chunked.query(pageIndex$).find(row => row.slug === versioned[0])?.contentHash).toBe(readerContentVersion(versioned[4], versioned[7]));
  });

  test("range apply equals replace-all on random diffs", async () => {
    const warm = await makeStore();
    const cold = await makeStore();
    for (const seed of [2, 3, 4]) {
      const rand = random(seed);
      let site = randomSite(rand);
      warm.commit(events.cacheResetRequested({ requestedAt: 0 }));
      expect((await sync(warm, serve(site))).status).toBe("applied");
      for (let round = 0; round < 4; round++) {
        site = mutate(rand, site, round);
        const served = serve(site);
        const fetched: string[] = [];
        expect((await sync(warm, served, { fetchChunks: fetcher(served, fetched) })).status).toBe("applied");
        // Replace-all: an emptied store synced cold from the same root.
        cold.commit(events.cacheResetRequested({ requestedAt: 0 }));
        expect((await sync(cold, served)).status).toBe("applied");
        expect(snapshot(warm)).toEqual(snapshot(cold));
        // Warm fetches only what changed, never the whole site.
        expect(fetched.length).toBeLessThan(served.bodies.size);
      }
    }
  }, 30_000);

  test("one changed page fetches one page chunk", async () => {
    const site = randomSite(random(7));
    const store = await makeStore();
    await sync(store, serve(site));
    const slug = [...site.pages.keys()][17]!;
    const next: Site = { ...site, pages: new Map(site.pages).set(slug, page(slug, 12345)) };
    const served = serve(next);
    const fetched: string[] = [];
    await sync(store, served, { fetchChunks: fetcher(served, fetched) });
    expect(fetched).toHaveLength(1);
    expect(store.query(pageIndex$).find(row => row.slug === slug)?.title).toBe("Title 12345");
  });

  test("overlay rows survive base replacement; a key leaving the overlay gets its base row back", async () => {
    const site = randomSite(random(8));
    const shadowed = [...site.pages.keys()][3]!;
    const store = await makeStore();
    const overlayPage: PageRow = ["secret/plan", "Private plan", [], null, "s1", true, 5];
    // The overlay also carries a row with a base row's key; overlay rows win a collision.
    const overlay = { hash: "o1", pages: [overlayPage, [shadowed, "Overlay copy", [], null, "s2", true, 5] as PageRow], assets: [["file", "secret/x.png", "i1", null]] as WikiManifestRoot["overlay"] extends infer O ? O extends { assets: infer A } ? A : never : never };
    expect((await sync(store, serve(site, overlay))).status).toBe("applied");
    expect(store.query(pageIndex$).find(row => row.slug === "secret/plan")?.origin).toBe("overlay");
    expect(store.query(pageIndex$).find(row => row.slug === shadowed)?.title).toBe("Overlay copy");
    expect(JSON.stringify(store.query(compactTree$))).toContain("secret");

    // The base changes everywhere; the overlay is unchanged (elided).
    const changed: Site = { pages: new Map([...site.pages].map(([slug, row]) => [slug, [...row.slice(0, 1), `${row[1]}!`, ...row.slice(2)] as PageRow])), assets: site.assets };
    expect((await sync(store, serve(changed, { hash: "o1", unchanged: true }))).status).toBe("applied");
    expect(store.query(pageIndex$).find(row => row.slug === "secret/plan")).toEqual(expect.objectContaining({ title: "Private plan", origin: "overlay" }));
    expect(store.query(pageIndex$).find(row => row.slug === shadowed)?.title).toBe("Overlay copy");
    expect(store.query(assets$).find(row => row.path === "secret/x.png")?.origin).toBe("overlay");
    expect(store.query(siteState$)?.overlayHash).toBe("o1");

    // The shadowing row leaves the overlay; the base did not change, yet its row returns.
    const served = serve(changed, { hash: "o2", pages: [overlayPage], assets: [] });
    const fetched: string[] = [];
    expect((await sync(store, served, { fetchChunks: fetcher(served, fetched) })).status).toBe("applied");
    expect(fetched).toHaveLength(1);
    expect(store.query(pageIndex$).find(row => row.slug === shadowed)).toEqual(expect.objectContaining({ title: `${site.pages.get(shadowed)![1]}!`, origin: "base" }));
    expect(store.query(assets$).find(row => row.path === "secret/x.png")).toBeUndefined();
  });

});

describe("chunk sync planning", () => {
  test("applying every piece holds exactly the next entries", () => {
    const rand = random(20);
    const a = serve(randomSite(rand)).root;
    const b = serve(mutate(rand, randomSite(random(20)), 1)).root;
    const entries = (root: WikiManifestRoot): Entries => ({ pages: root.sections.pages.entries, assets: root.sections.assets.entries, dirs: root.sections.dirs.entries });
    for (const [held, next] of [[entries(a), entries(b)], [{ pages: [], assets: [], dirs: [] }, entries(b)]] as Array<[Entries, Entries]>) {
      const plan = planChunkSync(held, next);
      const all = new Set(batchPieces(plan, "x", 1).flat());
      expect(heldAfter(plan, all)).toEqual(next);
    }
  });

  test("the current page's ancestors' dirs come first, then its page chunk", () => {
    const next: Entries = {
      dirs: [["", "d0", 1, 1], ["m", "d1", 1, 1]],
      pages: [["a", "p0", 1, 1], ["k", "p1", 1, 1], ["t", "p2", 1, 1]],
      assets: [["a.pdf", "a0", 1, 1]],
    };
    const batches = batchPieces(planChunkSync({ pages: [], assets: [], dirs: [] }, next), "m/n/leaf", 2);
    expect(batches.map(batch => batch.map(piece => piece.entry?.[1]))).toEqual([["d0", "d1"], ["p1", "p0"], ["p2", "a0"]]);
  });
});

