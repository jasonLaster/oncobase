import { afterEach } from "bun:test";
import { makeInMemoryAdapter } from "@livestore/adapter-web";
import { createStorePromise, type Store } from "@livestore/livestore";
import {
  readerContentVersion,
  type FetchManifestChunksResult,
  type WikiManifest,
  type WikiManifestRoot,
  type WikiManifestRootValidation,
  type WikiManifestValidation,
} from "@oncobase/wiki-content";
import {
  chunkRun,
  dirRowsFor,
  entryOf,
  rootOf,
  sortRows,
  type AssetRow,
  type ChunkEntry,
  type PageRow,
} from "@oncobase/wiki-content/manifest-chunks";
// The server's builders' tree (manifest-tree.ts), which compactTreeFromDirs reproduces.
import { buildCompactTreeFromManifest } from "@oncobase/wiki-content/manifest-tree";
import { events, schema } from "../livestore/schema";
import { assets$, compactTree$, manifestChunks$, pageContentBySlug$, pageIndex$, siteState$ } from "../livestore/queries";
import { manifestToEvent } from "../livestore/wiki-events";
import { batchPieces, heldAfter, planChunkSync, POISONED_HASH, syncManifestRoot, type Entries, type RootSyncOptions } from "./manifest-root-sync";
import { createSyncController, type SyncEnvironment } from "./sync-controller";

// Shared fixtures for the W1 chunk-sync suites. Synthetic sites only (public
// repository). The Node SQLite adapter has one fixed heap per process that
// store shutdown does not return (~13 stores of this schema fit), so each
// suite runs in its own process (scripts/test-unit.ts) and uses few stores.

export const stores: Store[] = [];
export async function makeStore() {
  const store = await createStorePromise({ schema, storeId: `test-${crypto.randomUUID()}`, adapter: makeInMemoryAdapter(), disableDevtools: true });
  stores.push(store as unknown as Store);
  return store as unknown as Store;
}
afterEach(async () => { await Promise.all(stores.splice(0).map(store => store.shutdown())); });

export function random(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Site = { pages: Map<string, PageRow>; assets: Map<string, AssetRow> };

export function page(slug: string, n: number, assetsVersion?: string): PageRow {
  const row: PageRow = [slug, `Title ${n}`, n % 3 ? ["t"] : [], n % 2 ? null : `About ${n}`, `h${n}`, false, 100 + n];
  return assetsVersion ? [...row, assetsVersion] : row;
}

export function randomSite(rand: () => number, pages = 260): Site {
  const site: Site = { pages: new Map(), assets: new Map() };
  for (let i = 0; i < pages; i++) {
    const slug = `d${Math.floor(rand() * 6)}/s${Math.floor(rand() * 5)}/p-${i}`;
    site.pages.set(slug, page(slug, i, rand() < 0.1 ? `v${i}` : undefined));
  }
  for (let i = 0; i < 30; i++) {
    const path = `d${Math.floor(rand() * 6)}/doc-${i}.pdf`;
    site.assets.set(path, ["pdf", path, `a${i}`, 1000 + i]);
  }
  return site;
}

export function mutate(rand: () => number, site: Site, round: number): Site {
  const next: Site = { pages: new Map(site.pages), assets: new Map(site.assets) };
  const slugs = [...next.pages.keys()];
  for (let i = 0; i < 1 + Math.floor(rand() * 6); i++) {
    const action = rand();
    const slug = slugs[Math.floor(rand() * slugs.length)]!;
    if (action < 0.4) next.pages.set(slug, page(slug, 5000 + round * 100 + i, rand() < 0.5 ? `v${round}` : undefined));
    else if (action < 0.6) next.pages.delete(slug);
    else if (action < 0.85) {
      const added = `d${Math.floor(rand() * 8)}/new-${round}-${i}`;
      next.pages.set(added, page(added, 9000 + i));
    } else {
      const path = `d${Math.floor(rand() * 3)}/added-${round}-${i}.pdf`;
      next.assets.set(path, ["pdf", path, `b${i}`, 7]);
    }
  }
  return next;
}

export type Served = { root: WikiManifestRoot; bodies: Map<string, string> };

export function serve(site: Site, overlay: WikiManifestRoot["overlay"] = null): Served {
  const pages = sortRows("pages", site.pages.values());
  const assets = sortRows("assets", site.assets.values());
  const dirs = dirRowsFor(pages.map(row => row[0]), assets.map(row => row[1]));
  const chunks = [...chunkRun("pages", pages), ...chunkRun("assets", assets), ...chunkRun("dirs", dirs)];
  const root = rootOf({ schemaVersion: 1, siteSlug: "site", sections: {
    pages: chunkRun("pages", pages).map(entryOf), assets: chunkRun("assets", assets).map(entryOf), dirs: chunkRun("dirs", dirs).map(entryOf) } });
  return {
    bodies: new Map(chunks.map(chunk => [chunk.hash, chunk.body])),
    root: { wireFormat: "root-v1", schemaVersion: 1, siteSlug: "site", scope: overlay ? "session" : "public",
      manifestHash: overlay ? `${root.rootHash}+${overlay.hash}` : root.rootHash, generatedAt: "fixture", rootVersion: 1, ruleId: 1,
      sections: root.sections as WikiManifestRoot["sections"], overlay },
  };
}

export function fetcher(served: Served, log: string[] = [], tamper: (hash: string) => "missing" | "mismatch" | null = () => null) {
  return async (hashes: string[]): Promise<FetchManifestChunksResult> => {
    log.push(...hashes);
    return {
      requests: hashes.length, bytes: 0,
      chunks: hashes.map(hash => {
        const verdict = tamper(hash);
        const body = served.bodies.get(hash);
        if (verdict === "mismatch") return { hash, status: "mismatch" as const };
        return verdict === "missing" || body === undefined ? { hash, status: "missing" as const } : { hash, status: "ok" as const, body, bytes: body.length };
      }),
    };
  };
}

export function sync(store: Store, served: Served, extra: Partial<RootSyncOptions> = {}) {
  return syncManifestRoot({
    store: store as never, root: served.root, scope: served.root.scope, currentSlug: "index", fetchChunks: fetcher(served),
    receivedAt: () => 1, elapsed: () => 0, mayCommit: async () => true, ...extra,
  });
}

export function snapshot(store: Store) {
  return {
    pages: store.query(pageIndex$),
    assets: store.query(assets$),
    tree: store.query(compactTree$),
    chunks: store.query(manifestChunks$),
    state: store.query(siteState$),
  };
}

export function legacyManifest(site: Site): WikiManifest {
  const rows = sortRows("pages", site.pages.values());
  const pages = rows.map(([slug, title, tags, description, contentHash, sensitive, size]) => ({ slug, title, tags, description, contentHash, sensitive, size }));
  const assets = sortRows("assets", site.assets.values()).map(([kind, path, contentHash, size]) => ({ kind, path, contentHash, size }));
  const assetVersions = rows.flatMap(row => row[7] ? [[row[0], row[7]] as [string, string]] : []);
  return { schemaVersion: 1, siteSlug: "site", scope: "public", manifestHash: "legacy", generatedAt: "fixture",
    compactTree: buildCompactTreeFromManifest(pages, assets), pages, assets, ...(assetVersions.length ? { assetVersions } : {}) };
}

