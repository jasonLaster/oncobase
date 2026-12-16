import { describe, expect, test } from "bun:test";
import { readerContentVersion, type FetchManifestChunksResult, type WikiManifestRoot, type WikiManifestRootValidation, type WikiManifestValidation } from "@oncobase/wiki-content";
import { sortRows, type PageRow } from "@oncobase/wiki-content/manifest-chunks";
import { events, schema } from "../livestore/schema";
import { assets$, compactTree$, manifestChunks$, pageContentBySlug$, pageIndex$, siteState$ } from "../livestore/queries";
import { manifestToEvent } from "../livestore/wiki-events";
import { batchPieces, heldAfter, planChunkSync, POISONED_HASH, type Entries } from "./manifest-root-sync";
import { createSyncController, type SyncEnvironment } from "./sync-controller";
import { fetcher, legacyManifest, makeStore, mutate, page, random, randomSite, serve, snapshot, stores, sync, type Served, type Site } from "./manifest-root-sync.fixtures";

describe("sync controller on roots", () => {
  async function controllerHarness(script: { roots: Array<WikiManifestRootValidation>; legacy?: WikiManifestValidation; fetch: (attempt: number) => (hashes: string[]) => Promise<FetchManifestChunksResult> }) {
    const store = await makeStore();
    const calls = { roots: [] as Array<string | undefined>, legacy: 0, fetches: 0 };
    const recorded: unknown[] = [];
    const env: SyncEnvironment = {
      store, scope: "public", onMetrics: () => {},
      client: {
        validateManifestRoot: async (hash: string | undefined) => { calls.roots.push(hash); return script.roots.shift() ?? { status: "unchanged", partial: false }; },
        validateManifest: async () => { calls.legacy++; return script.legacy!; },
        fetchManifestChunks: (hashes: readonly string[]) => script.fetch(calls.fetches++)([...hashes]),
        fetchPages: async () => ({ siteSlug: "site", generatedAt: "", scope: "public", pages: [], isDone: true, continueCursor: null }),
      } as unknown as SyncEnvironment["client"],
      hasBootstrappedPage: () => false, seededFromStartupCache: false, online: () => true, visibility: () => "visible",
      foregroundFetch: () => {}, setPageTransfer: () => {}, setManifestReceivedBytes: () => {},
      storageSnapshot: async () => ({ usage: 0, quota: 0, pressure: "ok" as never }), clearStartupSnapshot: () => {},
      setTimeout: (callback, ms) => (ms === 0 ? setTimeout(callback, 0) : 0) as unknown as number, clearTimeout: () => {},
      now: () => 1, elapsed: () => 0, loadRootSync: () => import("./manifest-root-sync"),
      recordRootSync: sync => { recorded.push(sync); },
    };
    const controller = createSyncController(env, "index");
    controller.start();
    for (let i = 0; i < 40; i++) await new Promise(resolve => setTimeout(resolve, 1));
    return { store, calls, recorded, controller };
  }

  const missingOnce = (served: Served) => (attempt: number) => fetcher(served, [], () => attempt === 0 ? "missing" : null);

  test("a 404 mid-sync restarts from the root once, then applies", async () => {
    const served = serve(randomSite(random(30)));
    const { store, calls, recorded } = await controllerHarness({
      roots: [{ status: "root", root: served.root, partial: false, bytes: 10 }, { status: "root", root: served.root, partial: false, bytes: 10 }],
      fetch: missingOnce(served),
    });
    expect(calls.roots).toEqual([undefined, undefined]);
    expect(calls.legacy).toBe(0);
    expect(store.query(siteState$)?.manifestHash).toBe(served.root.manifestHash);
    expect(recorded).toEqual([expect.objectContaining({ cold: true, failures: 1, fallback: null })]);
  });

  test("a second mismatch falls back to the legacy manifest, and stays there", async () => {
    const site = randomSite(random(31));
    const served = serve(site);
    const legacy = { ...legacyManifest(site), manifestHash: "legacy-hash" };
    const { store, calls, recorded, controller } = await controllerHarness({
      roots: [{ status: "root", root: served.root, partial: false, bytes: 10 }, { status: "root", root: served.root, partial: false, bytes: 10 }],
      legacy: { status: "modified", manifest: legacy, partial: false },
      fetch: () => fetcher(served, [], () => "mismatch"),
    });
    expect(calls.roots).toHaveLength(2);
    expect(calls.legacy).toBe(1);
    expect(store.query(siteState$)?.manifestHash).toBe("legacy-hash");
    expect(store.query(manifestChunks$)).toEqual([]);
    expect(store.query(pageIndex$)).toHaveLength(site.pages.size);
    expect(recorded).toEqual([expect.objectContaining({ failures: 2, fallback: "mismatch" })]);
    controller.refreshManifest();
    for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve, 1));
    expect(calls.roots).toHaveLength(2);
    expect(calls.legacy).toBe(2);
  });

  test("a legacy answer to root=1 imports as before", async () => {
    const site = randomSite(random(32));
    const { store, calls } = await controllerHarness({
      roots: [{ status: "modified", manifest: { ...legacyManifest(site), manifestHash: "old-server" }, partial: false }],
      fetch: () => fetcher(serve(site)),
    });
    expect(calls.fetches).toBe(0);
    expect(store.query(siteState$)?.manifestHash).toBe("old-server");
    expect(store.query(pageIndex$)).toHaveLength(site.pages.size);
    expect(store.query(compactTree$)).toEqual(legacyManifest(site).compactTree);
  });
});

