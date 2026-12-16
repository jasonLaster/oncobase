import { safeLocalStorage } from "@oncobase/safe-storage";
import { useStore } from "@livestore/react";
import { WIKI_MANIFEST_SCHEMA_VERSION, WIKI_READER_CACHE_VERSION, type WikiManifest, type WikiSessionIdentity } from "@oncobase/wiki-content";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { assets$, compactTree$, pageContentBySlug$, pageIndex$, siteState$ } from "../livestore/queries";
import { contentSlugFromRouteSlug, slugFromPath } from "../wiki-utils";
import { parseStartupSnapshot, sameStartupIdentity, startupCacheKey, startupPartition, STARTUP_CACHE_EPOCH, STARTUP_CACHE_MAX_BYTES, writeStartupSnapshot, type StartupSnapshot } from "./reader-startup-cache";
import { READER_SHELL_COOKIE } from "./reader-shell-hint";
import { encodeStartupSnapshot } from "./encode-startup-cache";
import { scheduleIdle, shouldWriteStartupCache, startupCacheWriteKey, startupSliceTree, startupSnapshotForm, type LastStartupCacheWrite } from "./startup-cache-write-policy";

/** A bounded presentation snapshot of actual LiveStore queries. Writes happen
 * after paint; LiveStore remains authoritative and owns all sync/revalidation. */
export function ReaderStartupCacheWriter({ identity }: { identity: WikiSessionIdentity }) {
  const { store } = useStore();
  const { pathname } = useLocation();
  const slug = contentSlugFromRouteSlug(slugFromPath(pathname));
  const state = store.useQuery(siteState$);
  const tree = store.useQuery(compactTree$);
  const pages = store.useQuery(pageIndex$);
  const assets = store.useQuery(assets$);
  const page = store.useQuery(pageContentBySlug$(slug));
  const [epoch] = useState(() => { try { return safeLocalStorage.getItem(STARTUP_CACHE_EPOCH); } catch { return null; } });
  // What this writer last stored, so unchanged re-validations skip the rebuild
  // and the next build reuses bodies without decoding localStorage again.
  const lastWrite = useRef<LastStartupCacheWrite>(null);
  const lastSnapshot = useRef<StartupSnapshot | null>(null);

  useEffect(() => {
    const debug = new URLSearchParams(location.search).get("paintDebug") === "1";
    const report = (result: Record<string, boolean | number | string>) => {
      if (debug) console.info("[wiki-reader-cache]", JSON.stringify(result));
    };
    if (!state?.lastValidatedAt || !tree || state.siteSlug !== identity.siteSlug || state.scope !== identity.scope) {
      report({ status: "waiting", validated: !!state?.lastValidatedAt, tree: !!tree, siteMatches: state?.siteSlug === identity.siteSlug, scopeMatches: state?.scope === identity.scope });
      return;
    }
    const writeKey = startupCacheWriteKey({ cacheKey: identity.cacheKey, epoch, manifestHash: state.manifestHash, pathname,
      page: page ? { contentHash: page.contentHash, contentStatus: page.contentStatus, hasContent: Boolean(page.content),
        unavailable: Boolean(page.deletedAt || page.missingAt) } : null });
    if (!shouldWriteStartupCache(lastWrite.current, writeKey, state.lastValidatedAt)) {
      report({ status: "unchanged" });
      return;
    }
    let cancelled = false;
    const cancelIdle = scheduleIdle(() => void (async () => {
      try {
        const partition = startupPartition();
        const previous = lastSnapshot.current ?? parseStartupSnapshot(safeLocalStorage.getItem(startupCacheKey(partition)), partition);
        const manifest: WikiManifest = { schemaVersion: WIKI_MANIFEST_SCHEMA_VERSION, siteSlug: identity.siteSlug, scope: identity.scope,
          manifestHash: state.manifestHash, generatedAt: state.generatedAt, compactTree: tree,
          pages: pages.map(({ origin: _origin, tagsJson, ...row }) => ({ ...row, tags: JSON.parse(tagsJson) })),
          assets: assets.map(({ origin: _origin, ...asset }) => asset) };
        const allowed = new Map(pages.map(row => [row.slug, row]));
        // Remove revoked/deleted routes immediately from the next snapshot.
        const bodies = previous && sameStartupIdentity(previous.identity, identity)
          ? previous.bodies.filter(body => allowed.has(body.page.slug) && body.page.slug !== slug &&
            (identity.scope === "session" || !allowed.get(body.page.slug)!.sensitive)) : [];
        if (allowed.has(slug) && page?.content && page.contentStatus === "fresh" && !page.deletedAt && !page.missingAt &&
            (identity.scope === "session" || !page.sensitive)) {
          const { assetHashesJson, ...row } = page;
          bodies.unshift({ pathname, fetchedAt: page.fetchedAt, page: { ...row, tags: JSON.parse(row.tagsJson),
            ...(assetHashesJson ? { assetHashes: JSON.parse(assetHashesJson) } : {}) } });
        }
        let snapshot: StartupSnapshot = { version: 1, partition, readerVersion: WIKI_READER_CACHE_VERSION, identity,
          accountTag: document.querySelector<HTMLMetaElement>('meta[name="wiki-reader-account"]')?.content,
          validatedAt: state.lastValidatedAt, manifest, bodies: bodies.slice(0, 8) };
        // Prefer the current page when quota is tight. Never evict other app data.
        let raw = await encodeStartupSnapshot(snapshot);
        if (cancelled) return;
        // Too large whole (W1 §4.3): keep the cached bodies, their index rows
        // and the tree's top level plus their ancestors.
        if (startupSnapshotForm(raw === null ? null : new Blob([raw]).size, STARTUP_CACHE_MAX_BYTES) === "slice") {
          const kept = new Set(snapshot.bodies.map(body => body.page.slug));
          snapshot = { ...snapshot, version: 2, manifest: { ...manifest, pages: manifest.pages.filter(row => kept.has(row.slug)), assets: [],
            compactTree: startupSliceTree(manifest.compactTree, kept) } };
          raw = await encodeStartupSnapshot(snapshot);
          if (cancelled) return;
        }
        let written = raw !== null && writeStartupSnapshot(snapshot, epoch, raw, { trusted: true });
        if (debug) report({ status: "write", written, bytes: raw?.length ?? 0, decodedBytes: new Blob([JSON.stringify(snapshot)]).size, pages: pages.length, bodies: snapshot.bodies.length, epochMatches: safeLocalStorage.getItem(STARTUP_CACHE_EPOCH) === epoch });
        while (!written && snapshot.bodies.length) {
          snapshot.bodies.pop();
          raw = await encodeStartupSnapshot(snapshot);
          if (cancelled) return;
          written = raw !== null && writeStartupSnapshot(snapshot, epoch, raw, { trusted: true });
        }
        lastWrite.current = { key: writeKey, validatedAt: state.lastValidatedAt };
        lastSnapshot.current = written ? snapshot : null;
        if (!written && safeLocalStorage.getItem(STARTUP_CACHE_EPOCH) === epoch) {
          safeLocalStorage.removeItem(startupCacheKey(partition));
          document.cookie = `${READER_SHELL_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
        }
      } catch { report({ status: "unavailable" }); /* A cache failure must not break the live reader. */ }
    })());
    return () => { cancelled = true; cancelIdle(); };
  }, [assets, epoch, identity, page, pages, pathname, slug, state, tree]);
  return null;
}
