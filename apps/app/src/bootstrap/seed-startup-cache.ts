import { type Store } from "@livestore/livestore";
import type { WikiSessionIdentity } from "@oncobase/wiki-content";
import { siteState$ } from "../livestore/queries";
import { events } from "../livestore/schema";
import { manifestToEvent } from "../livestore/wiki-events";
import { sameStartupIdentity, type StartupSnapshot } from "./reader-startup-cache";
import { cachedStartupStores } from "./seed-state";

export function seedStartupCache(store: Store, identity: WikiSessionIdentity, snapshot: StartupSnapshot) {
  if (!sameStartupIdentity(identity, snapshot.identity)) return;
  cachedStartupStores.add(store);
  // A running persisted database can already have newer updates/deletions.
  // Only restore a snapshot into an empty temporary/new store after identity
  // verification. Its original validation timestamps force normal revalidation.
  if (store.query(siteState$)) return;
  const bodies = snapshot.bodies.map(({ page, fetchedAt }) => events.pageContentFetched({ ...page, fetchedAt }));
  // A slice (version 2) is not a whole manifest: seed only its bodies and let
  // the sync fill the index, or the store would claim a manifest it lacks.
  if (snapshot.version === 2) {
    if (bodies.length) store.commit(...bodies);
    return;
  }
  store.commit(manifestToEvent(snapshot.manifest, snapshot.validatedAt), ...bodies);
}
