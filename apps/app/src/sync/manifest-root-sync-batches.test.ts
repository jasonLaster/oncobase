import { describe, expect, test } from "bun:test";
import { readerContentVersion, type FetchManifestChunksResult, type WikiManifestRoot, type WikiManifestRootValidation, type WikiManifestValidation } from "@oncobase/wiki-content";
import { sortRows, type PageRow } from "@oncobase/wiki-content/manifest-chunks";
import { events, schema } from "../livestore/schema";
import { assets$, compactTree$, manifestChunks$, pageContentBySlug$, pageIndex$, siteState$ } from "../livestore/queries";
import { manifestToEvent } from "../livestore/wiki-events";
import { batchPieces, heldAfter, planChunkSync, POISONED_HASH, type Entries } from "./manifest-root-sync";
import { createSyncController, type SyncEnvironment } from "./sync-controller";
import { fetcher, legacyManifest, makeStore, mutate, page, random, randomSite, serve, snapshot, stores, sync, type Served, type Site } from "./manifest-root-sync.fixtures";

describe("chunked sync batches", () => {
  test("cold batches stay provisional until the last one, and a cut sync resumes", async () => {
    const site = randomSite(random(9), 900);
    const served = serve(site);
    const store = await makeStore();
    const seen: Array<{ final: boolean; hash: string; validatedAt: number }> = [];
    let commits = 0;
    const result = await sync(store, served, { batchSize: 2, currentSlug: [...site.pages.keys()][0]!,
      mayCommit: async () => ++commits <= 2, onBatch: ({ final }) => {
        const state = store.query(siteState$)!;
        seen.push({ final, hash: state.manifestHash, validatedAt: state.lastValidatedAt });
      } });
    expect(result.status).toBe("cancelled");
    expect(seen).toEqual([{ final: false, hash: "", validatedAt: 0 }, { final: false, hash: "", validatedAt: 0 }]);
    // The dirs came first: the tree is there while the index fills in.
    expect(store.query(compactTree$)?.length).toBeGreaterThan(0);
    expect(store.query(manifestChunks$).some(row => row.hash === POISONED_HASH)).toBe(true);

    seen.length = 0;
    expect((await sync(store, served, { batchSize: 2, onBatch: ({ final }) => {
      const state = store.query(siteState$)!;
      seen.push({ final, hash: state.manifestHash, validatedAt: state.lastValidatedAt });
    } })).status).toBe("applied");
    expect(seen.slice(0, -1).every(batch => !batch.final && batch.hash === "" && batch.validatedAt === 0)).toBe(true);
    expect(seen.at(-1)).toEqual({ final: true, hash: served.root.manifestHash, validatedAt: 1 });
    const cold = await makeStore();
    await sync(cold, served);
    expect(snapshot(store)).toEqual(snapshot(cold));
  }, 20_000);

  test("a provisional batch never marks cached bodies deleted", async () => {
    const site = randomSite(random(10), 900);
    const served = serve(site);
    const store = await makeStore();
    const far = sortRows("pages", site.pages.values()).at(-1)![0];
    store.commit(events.pageContentFetched({ slug: far, title: "t", content: "body", tags: [], contentHash: "x", sensitive: false, size: 4, fetchedAt: 1 }));
    let commits = 0;
    await sync(store, served, { batchSize: 1, mayCommit: async () => ++commits <= 1 });
    expect(store.query(pageContentBySlug$(far))?.contentStatus).not.toBe("deleted");
  });

  test("a legacy manifest after a chunk sync replaces everything and clears the chunk tables", async () => {
    const site = randomSite(random(11));
    const store = await makeStore();
    await sync(store, serve(site));
    const next = mutate(random(12), site, 0);
    store.commit(manifestToEvent(legacyManifest(next), 2));
    expect(store.query(manifestChunks$)).toEqual([]);
    const reference = await makeStore();
    reference.commit(manifestToEvent(legacyManifest(next), 2));
    expect(store.query(pageIndex$)).toEqual(reference.query(pageIndex$));
    expect(store.query(compactTree$)).toEqual(reference.query(compactTree$));
    // And a later root starts cold, replacing the legacy rows.
    expect((await sync(store, serve(next))).status).toBe("applied");
    const cold = await makeStore();
    await sync(cold, serve(next));
    expect(snapshot(store).pages).toEqual(snapshot(cold).pages);
  });
});
