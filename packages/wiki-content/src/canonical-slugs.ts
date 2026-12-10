const PROJECT_MANAGEMENT_VIEW_FILES = new Set([
  "1-inbox",
  "2-urgent",
  "3-completed",
  "4-backlog",
]);

export function canonicalizePublishedSlug(slug: string): string {
  const prefix = "project-management/";
  if (!slug.startsWith(prefix)) return slug;
  const rest = slug.slice(prefix.length);
  if (!PROJECT_MANAGEMENT_VIEW_FILES.has(rest)) return slug;
  return `${prefix}views/${rest}`;
}

export function legacyPublishedSlug(slug: string): string | null {
  const prefix = "project-management/views/";
  if (!slug.startsWith(prefix)) return null;
  const rest = slug.slice(prefix.length);
  if (!PROJECT_MANAGEMENT_VIEW_FILES.has(rest)) return null;
  return `project-management/${rest}`;
}

function routeSlugAliasKey(slug: string): string {
  return slug.toLowerCase().replace(/\s+/g, "-");
}

export function canonicalSlugLookupEntriesFromSlugs(
  slugs: string[],
): Array<[string, string]> {
  const canonicalSlugs = slugs.map(canonicalizePublishedSlug);
  const entries: Array<[string, string]> = [];
  const seen = new Set<string>();

  for (const canonicalSlug of canonicalSlugs) {
    const lower = canonicalSlug.toLowerCase();
    if (seen.has(lower)) continue;
    entries.push([lower, canonicalSlug]);
    seen.add(lower);
  }

  for (const canonicalSlug of canonicalSlugs) {
    const lower = canonicalSlug.toLowerCase();
    const alias = routeSlugAliasKey(canonicalSlug);
    if (alias === lower || seen.has(alias)) continue;
    entries.push([alias, canonicalSlug]);
    seen.add(alias);
  }

  // A folder URL opens its `index` page when no page owns the folder path.
  for (const canonicalSlug of canonicalSlugs) {
    const lower = canonicalSlug.toLowerCase();
    if (!lower.endsWith("/index")) continue;
    const folder = lower.slice(0, -"/index".length);
    for (const key of [folder, routeSlugAliasKey(folder)]) {
      if (seen.has(key)) continue;
      entries.push([key, canonicalSlug]);
      seen.add(key);
    }
  }

  // `[[file-name]]` renders as `/file-name`: open the one page with that file
  // name. A name shared by several pages stays unresolved.
  const byName = new Map<string, string | null>();
  for (const canonicalSlug of canonicalSlugs) {
    const name = canonicalSlug.slice(canonicalSlug.lastIndexOf("/") + 1);
    if (name === canonicalSlug || name.toLowerCase() === "index") continue;
    for (const key of [name.toLowerCase(), routeSlugAliasKey(name)]) {
      byName.set(key, byName.has(key) && byName.get(key) !== canonicalSlug ? null : canonicalSlug);
    }
  }
  for (const [key, canonicalSlug] of byName) {
    if (!canonicalSlug || seen.has(key)) continue;
    entries.push([key, canonicalSlug]);
    seen.add(key);
  }

  return entries;
}
