import { Events, makeSchema, Schema, State } from "@livestore/livestore";
import { WIKI_READER_SCHEMA_VERSION } from "@oncobase/wiki-content";

export const WIKI_CACHE_SCHEMA_VERSION = WIKI_READER_SCHEMA_VERSION;

export const tables = {
  siteState: State.SQLite.table({
    name: "siteState",
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      siteSlug: State.SQLite.text({ default: "", nullable: false }),
      scope: State.SQLite.text({ schema: Schema.Literal("public", "session") }),
      manifestHash: State.SQLite.text({ default: "", nullable: false }),
      generatedAt: State.SQLite.text({ default: "", nullable: false }),
      lastSyncAt: State.SQLite.integer({ default: 0, nullable: false }),
      lastValidatedAt: State.SQLite.integer({ default: 0, nullable: false }),
      manifestSize: State.SQLite.integer({ default: 0, nullable: false }),
      /** The session overlay this store holds (W1 roots), sent as `overlayHave`; "" for none. */
      overlayHash: State.SQLite.text({ default: "", nullable: false }),
      schemaVersion: State.SQLite.integer({
        default: WIKI_CACHE_SCHEMA_VERSION,
        nullable: false,
      }),
    },
  }),
  fileTree: State.SQLite.table({
    name: "fileTree",
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      treeJson: State.SQLite.text({ default: "[]", nullable: false }),
      updatedAt: State.SQLite.integer({ default: 0, nullable: false }),
    },
  }),
  pageIndex: State.SQLite.table({
    name: "pageIndex",
    columns: {
      slug: State.SQLite.text({ primaryKey: true }),
      title: State.SQLite.text({ default: "", nullable: false }),
      tagsJson: State.SQLite.text({ default: "[]", nullable: false }),
      description: State.SQLite.text({ nullable: true }),
      contentHash: State.SQLite.text({ nullable: true }),
      sensitive: State.SQLite.boolean({ default: false, nullable: false }),
      size: State.SQLite.integer({ default: 0, nullable: false }),
      /** W1: 'base' rows come from public chunks (or a legacy manifest), 'overlay' rows from the session overlay. */
      origin: State.SQLite.text({ default: "base", nullable: false, schema: Schema.Literal("base", "overlay") }),
    },
    indexes: [{ name: "pageIndex_title", columns: ["title"] }],
  }),
  pageContent: State.SQLite.table({
    name: "pageContent",
    columns: {
      slug: State.SQLite.text({ primaryKey: true }),
      title: State.SQLite.text({ default: "", nullable: false }),
      content: State.SQLite.text({ default: "", nullable: false }),
      tagsJson: State.SQLite.text({ default: "[]", nullable: false }),
      contentHash: State.SQLite.text({ nullable: true }),
      expectedContentHash: State.SQLite.text({ nullable: true }),
      sensitive: State.SQLite.boolean({ default: false, nullable: false }),
      size: State.SQLite.integer({ default: 0, nullable: false }),
      fetchedAt: State.SQLite.integer({ default: 0, nullable: false }),
      missingAt: State.SQLite.integer({ nullable: true }),
      staleAt: State.SQLite.integer({ nullable: true }),
      deletedAt: State.SQLite.integer({ nullable: true }),
      // Public image hashes by stored path, from the body response (W2).
      assetHashesJson: State.SQLite.text({ nullable: true }),
      contentStatus: State.SQLite.text({
        default: "fresh",
        nullable: false,
        schema: Schema.Literal("fresh", "stale", "missing", "deleted", "sensitive-unavailable"),
      }),
    },
    indexes: [{ name: "pageContent_status", columns: ["contentStatus"] }],
  }),
  assetIndex: State.SQLite.table({
    name: "assetIndex",
    columns: {
      path: State.SQLite.text({ primaryKey: true }),
      kind: State.SQLite.text({ schema: Schema.Literal("pdf", "file") }),
      contentHash: State.SQLite.text({ nullable: true }),
      size: State.SQLite.integer({ nullable: true }),
      origin: State.SQLite.text({ default: "base", nullable: false, schema: Schema.Literal("base", "overlay") }),
    },
  }),
  /**
   * W1: the chunk entries this store holds, per section, in key order. A
   * sync diffs them against the next root. `hash` is "" for a range a sync
   * left part-applied: it never matches, so the next sync rewrites it.
   */
  manifestChunk: State.SQLite.table({
    name: "manifestChunk",
    columns: {
      id: State.SQLite.text({ primaryKey: true }),
      section: State.SQLite.text({ schema: Schema.Literal("pages", "assets", "dirs") }),
      ord: State.SQLite.integer({ default: 0, nullable: false }),
      start: State.SQLite.text({ default: "", nullable: false }),
      hash: State.SQLite.text({ default: "", nullable: false }),
      count: State.SQLite.integer({ default: 0, nullable: false }),
      bytes: State.SQLite.integer({ default: 0, nullable: false }),
    },
  }),
  /** W1: the public tree as directory rows (names of sub-directories, page files and PDFs). The sidebar assembles from these plus overlay rows. */
  treeDir: State.SQLite.table({
    name: "treeDir",
    columns: {
      dir: State.SQLite.text({ primaryKey: true }),
      subdirsJson: State.SQLite.text({ default: "[]", nullable: false }),
      filesJson: State.SQLite.text({ default: "[]", nullable: false }),
      pdfsJson: State.SQLite.text({ default: "[]", nullable: false }),
    },
  }),
};

const manifestPageSchema = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  tags: Schema.Array(Schema.String),
  description: Schema.NullOr(Schema.String),
  contentHash: Schema.NullOr(Schema.String),
  sensitive: Schema.Boolean,
  size: Schema.Number,
});

const pageContentSchema = Schema.Struct({
  slug: Schema.String,
  title: Schema.String,
  content: Schema.String,
  tags: Schema.Array(Schema.String),
  contentHash: Schema.NullOr(Schema.String),
  sensitive: Schema.Boolean,
  size: Schema.Number,
  fetchedAt: Schema.Number,
  /** Absent from events committed before W2. */
  assetHashes: Schema.optional(Schema.Record({ key: Schema.String, value: Schema.String })),
});

export const events = {
  manifestApplied: Events.clientOnly({
    name: "v1.ManifestApplied",
    schema: Schema.Struct({
      siteSlug: Schema.String,
      scope: Schema.Literal("public", "session"),
      manifestHash: Schema.String,
      generatedAt: Schema.String,
      receivedAt: Schema.Number,
      manifestSize: Schema.Number,
      compactTreeJson: Schema.String,
      pagesJson: Schema.String,
      assetsJson: Schema.String,
    }),
  }),
  /**
   * W1: one chunked-manifest sync step. `ranges` replace base rows key range
   * by key range (`from` inclusive, `to` exclusive, null = open) with the rows
   * of verified chunk bodies; overlay rows survive. `entriesJson` is every
   * chunk entry the store holds afterwards. A sync that needs more than one
   * batch commits the earlier ones with `manifestHash: ""` (provisional: no
   * `have`, not validated); only the last names the manifest.
   */
  manifestChunksApplied: Events.clientOnly({
    name: "v2.ManifestChunksApplied",
    schema: Schema.Struct({
      siteSlug: Schema.String,
      scope: Schema.Literal("public", "session"),
      manifestHash: Schema.String,
      generatedAt: Schema.String,
      receivedAt: Schema.Number,
      manifestSize: Schema.Number,
      overlayHash: Schema.String,
      /** `[[section, start, hash, count, bytes], ...]`, sections in order, keys ascending. */
      entriesJson: Schema.String,
      ranges: Schema.Array(Schema.Struct({
        section: Schema.Literal("pages", "assets", "dirs"),
        from: Schema.NullOr(Schema.String),
        to: Schema.NullOr(Schema.String),
        /** A verified chunk body (a JSON array of compact rows), or "[]" for a pure deletion. */
        rowsJson: Schema.String,
      })),
      /** The session overlay's rows when they changed (replace every overlay row); null = unchanged. */
      overlay: Schema.NullOr(Schema.Struct({ pagesJson: Schema.String, assetsJson: Schema.String })),
    }),
  }),
  manifestValidated: Events.clientOnly({
    name: "v1.ManifestValidated",
    schema: Schema.Struct({
      manifestHash: Schema.String,
      validatedAt: Schema.Number,
    }),
  }),
  manifestMarkedProvisional: Events.clientOnly({
    name: "v1.ManifestMarkedProvisional",
    schema: Schema.Struct({
      manifestHash: Schema.String,
    }),
  }),
  pageContentFetched: Events.clientOnly({
    name: "v1.PageContentFetched",
    schema: pageContentSchema,
  }),
  pageContentMissing: Events.clientOnly({
    name: "v1.PageContentMissing",
    schema: Schema.Struct({
      slug: Schema.String,
      contentHash: Schema.NullOr(Schema.String),
      missingAt: Schema.Number,
    }),
  }),
  pageContentUnavailable: Events.clientOnly({
    name: "v1.PageContentUnavailable",
    schema: Schema.Struct({
      slug: Schema.String,
      title: Schema.String,
      tags: Schema.Array(Schema.String),
      contentHash: Schema.NullOr(Schema.String),
      sensitive: Schema.Boolean,
      size: Schema.Number,
      unavailableAt: Schema.Number,
    }),
  }),
  cacheResetRequested: Events.clientOnly({
    name: "v1.CacheResetRequested",
    schema: Schema.Struct({ requestedAt: Schema.Number }),
  }),
  pageContentEvicted: Events.clientOnly({
    name: "v1.PageContentEvicted",
    schema: Schema.Struct({ slugs: Schema.Array(Schema.String) }),
  }),
};

function bulkIndexInserts(table: string, sql: string, rows: unknown[]) {
  // Bound SQLite's JSON parsing allocation, including in the fixed-memory
  // in-memory adapter. All batches still belong to one atomic materialization.
  const statements = [];
  for (let start = 0; start < rows.length; start += 256) {
    statements.push({ sql, bindValues: [JSON.stringify(rows.slice(start, start + 256))], writeTables: new Set([table]) });
  }
  return statements;
}

function statement(table: string, sql: string, bindValues: unknown[] = []) {
  return { sql, bindValues, writeTables: new Set([table]) };
}

/**
 * Reconcile cached bodies against the manifest in SQL, after pageIndex holds
 * the new pages. The statements depend only on the event, never on rows read
 * here: a materializer that read pageContent produced different statements
 * when a body arrived before a replay, and LiveStore's dev check
 * ("Materializer hash mismatch") shut the store down. Order matters: missing
 * rows are settled before stale/fresh. Both manifest events run these
 * unchanged.
 */
function reconcileContent(receivedAt: number, { complete = true } = {}) {
  const content = (sql: string, bindValues: unknown[] = []) => statement("pageContent", sql, bindValues);
  return [
    // A page the server already answered as unavailable (missing, or
    // sensitive to this reader) is never in this scope's manifest, so its
    // absence is not a deletion. Relabeling it flashed "Page no longer
    // available" before the restricted state with its sign-in action.
    // An index still filling in (an earlier batch of a chunked sync) lacks
    // pages that exist: absence is a deletion only once it is complete.
    ...(complete ? [content(`UPDATE pageContent SET expectedContentHash = NULL, contentStatus = 'deleted', staleAt = NULL, deletedAt = ?, missingAt = NULL
      WHERE slug NOT IN (SELECT slug FROM pageIndex)
        AND missingAt IS NULL AND contentStatus NOT IN ('missing', 'sensitive-unavailable')`, [receivedAt])] : []),
    content(`UPDATE pageContent SET title = p.title, tagsJson = p.tagsJson, expectedContentHash = p.contentHash, sensitive = p.sensitive,
        size = p.size, contentStatus = 'missing', staleAt = NULL, deletedAt = NULL
      FROM pageIndex AS p WHERE p.slug = pageContent.slug AND (pageContent.missingAt IS NOT NULL OR pageContent.contentStatus = 'missing')`),
    content(`UPDATE pageContent SET title = p.title, tagsJson = p.tagsJson, expectedContentHash = p.contentHash, sensitive = p.sensitive,
        contentStatus = 'stale', staleAt = ?, deletedAt = NULL, missingAt = NULL
      FROM pageIndex AS p WHERE p.slug = pageContent.slug AND pageContent.missingAt IS NULL AND pageContent.contentStatus != 'missing'
        AND pageContent.contentHash IS NOT p.contentHash`, [receivedAt]),
    content(`UPDATE pageContent SET title = p.title, tagsJson = p.tagsJson, expectedContentHash = p.contentHash, sensitive = p.sensitive,
        contentStatus = 'fresh', staleAt = NULL, deletedAt = NULL, missingAt = NULL
      FROM pageIndex AS p WHERE p.slug = pageContent.slug AND pageContent.missingAt IS NULL AND pageContent.contentStatus != 'missing'
        AND pageContent.contentHash IS p.contentHash`),
  ];
}

// Compact rows (manifest-chunks.ts): page [slug, title, tags, description,
// contentHash, sensitive, size, assetsVersion?], asset [kind, path,
// contentHash, size], dir [dir, subdirs, files, pdfs]. A page's stored
// contentHash is readerContentVersion(contentHash, assetsVersion), exactly
// what the v1 event stores from `assetVersions` (W2), so body versions and
// `?v=` URLs are the same whichever event delivered the row.
const PAGE_ROW_VALUES = `json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]'),
  CASE WHEN json_extract(value, '$[4]') IS NOT NULL AND json_extract(value, '$[4]') != '' AND json_type(value, '$[7]') = 'text' AND json_extract(value, '$[7]') != ''
    THEN json_extract(value, '$[4]') || '.' || json_extract(value, '$[7]') ELSE json_extract(value, '$[4]') END,
  json_extract(value, '$[5]'), json_extract(value, '$[6]')`;
const ASSET_ROW_VALUES = `json_extract(value, '$[1]'), json_extract(value, '$[0]'), json_extract(value, '$[2]'), json_extract(value, '$[3]')`;
const IN_RANGE = (column: string) => `(?1 IS NULL OR ${column} >= ?1) AND (?2 IS NULL OR ${column} < ?2)`;

/** Replace one key range of base rows with a chunk's rows. Overlay rows win a key collision both ways. */
function rangeStatements({ section, from, to, rowsJson }: { section: "pages" | "assets" | "dirs"; from: string | null; to: string | null; rowsJson: string }) {
  switch (section) {
    case "pages":
      return [
        statement("pageIndex", `DELETE FROM pageIndex WHERE origin = 'base' AND ${IN_RANGE("slug")}`, [from, to]),
        statement("pageIndex", `INSERT OR IGNORE INTO pageIndex (slug, title, tagsJson, description, contentHash, sensitive, size, origin)
          SELECT ${PAGE_ROW_VALUES}, 'base' FROM json_each(?)`, [rowsJson]),
      ];
    case "assets":
      return [
        statement("assetIndex", `DELETE FROM assetIndex WHERE origin = 'base' AND ${IN_RANGE("path")}`, [from, to]),
        statement("assetIndex", `INSERT OR IGNORE INTO assetIndex (path, kind, contentHash, size, origin) SELECT ${ASSET_ROW_VALUES}, 'base' FROM json_each(?)`, [rowsJson]),
      ];
    case "dirs":
      return [
        statement("treeDir", `DELETE FROM treeDir WHERE ${IN_RANGE("dir")}`, [from, to]),
        statement("treeDir", `INSERT OR REPLACE INTO treeDir (dir, subdirsJson, filesJson, pdfsJson)
          SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?)`, [rowsJson]),
      ];
  }
}

const materializers = State.SQLite.materializers(events, {
  "v1.ManifestApplied": ({
    siteSlug,
    scope,
    manifestHash,
    generatedAt,
    receivedAt,
    manifestSize,
    compactTreeJson,
    pagesJson,
    assetsJson,
  }) => {
    const pages = JSON.parse(pagesJson) as Array<typeof manifestPageSchema.Type>;
    const assets = JSON.parse(assetsJson) as unknown[];
    return [
      tables.siteState.insert({
        id: "current",
        siteSlug,
        scope,
        manifestHash,
        generatedAt,
        lastSyncAt: receivedAt,
        lastValidatedAt: receivedAt,
        manifestSize,
        overlayHash: "",
        schemaVersion: WIKI_CACHE_SCHEMA_VERSION,
      }).onConflict("id", "replace"),
      // A legacy manifest replaces everything, so the chunk entries and
      // directory rows of a chunked sync no longer describe this store (the
      // fallback and rollback path).
      tables.manifestChunk.delete(),
      tables.treeDir.delete(),
      tables.fileTree.insert({
        id: "current",
        treeJson: compactTreeJson,
        updatedAt: receivedAt,
      }).onConflict("id", "replace"),
      tables.pageIndex.delete(),
      tables.assetIndex.delete(),
      // Batched set-based inserts avoid thousands of synchronous
      // query-builder/schema conversions while retaining this atomic event.
      ...bulkIndexInserts("pageIndex", `INSERT OR REPLACE INTO pageIndex (slug, title, tagsJson, description, contentHash, sensitive, size)
          SELECT json_extract(value, '$.slug'), json_extract(value, '$.title'), json_extract(value, '$.tags'),
            json_extract(value, '$.description'), json_extract(value, '$.contentHash'),
            json_extract(value, '$.sensitive'), json_extract(value, '$.size') FROM json_each(?)`, pages),
      ...bulkIndexInserts("assetIndex", `INSERT OR REPLACE INTO assetIndex (path, kind, contentHash, size)
          SELECT json_extract(value, '$.path'), json_extract(value, '$.kind'),
            json_extract(value, '$.contentHash'), json_extract(value, '$.size') FROM json_each(?)`, assets),
      ...reconcileContent(receivedAt),
    ];
  },
  "v2.ManifestChunksApplied": ({
    siteSlug, scope, manifestHash, generatedAt, receivedAt, manifestSize, overlayHash, entriesJson, ranges, overlay,
  }) => [
    tables.siteState.insert({
      id: "current",
      siteSlug,
      scope,
      manifestHash,
      generatedAt,
      lastSyncAt: receivedAt,
      // An earlier batch of a multi-batch sync is provisional.
      lastValidatedAt: manifestHash ? receivedAt : 0,
      manifestSize,
      overlayHash,
      schemaVersion: WIKI_CACHE_SCHEMA_VERSION,
    }).onConflict("id", "replace"),
    // The tree now comes from treeDir (plus overlay rows), not a stored tree.
    tables.fileTree.delete(),
    ...(overlay ? [
      statement("pageIndex", "DELETE FROM pageIndex WHERE origin = 'overlay'"),
      statement("assetIndex", "DELETE FROM assetIndex WHERE origin = 'overlay'"),
    ] : []),
    ...ranges.flatMap(rangeStatements),
    ...(overlay ? [
      statement("pageIndex", `INSERT OR REPLACE INTO pageIndex (slug, title, tagsJson, description, contentHash, sensitive, size, origin)
        SELECT ${PAGE_ROW_VALUES}, 'overlay' FROM json_each(?)`, [overlay.pagesJson]),
      statement("assetIndex", `INSERT OR REPLACE INTO assetIndex (path, kind, contentHash, size, origin) SELECT ${ASSET_ROW_VALUES}, 'overlay' FROM json_each(?)`, [overlay.assetsJson]),
    ] : []),
    tables.manifestChunk.delete(),
    statement("manifestChunk", `INSERT INTO manifestChunk (id, section, ord, start, hash, count, bytes)
      SELECT json_extract(value, '$[0]') || ':' || key, json_extract(value, '$[0]'), key, json_extract(value, '$[1]'), json_extract(value, '$[2]'),
        json_extract(value, '$[3]'), json_extract(value, '$[4]') FROM json_each(?)`, [entriesJson]),
    ...reconcileContent(receivedAt, { complete: Boolean(manifestHash) }),
  ],
  "v1.ManifestValidated": ({ manifestHash, validatedAt }) =>
    tables.siteState.update({
      lastValidatedAt: validatedAt,
    }).where({ id: "current", manifestHash }),
  "v1.ManifestMarkedProvisional": ({ manifestHash }) =>
    tables.siteState.update({
      lastValidatedAt: 0,
    }).where({ id: "current", manifestHash }),
  "v1.PageContentFetched": ({
    slug,
    title,
    content,
    tags,
    contentHash,
    sensitive,
    size,
    fetchedAt,
    assetHashes,
  }) => [
    tables.pageContent.insert({
      slug,
      title,
      content,
      tagsJson: JSON.stringify(tags),
      contentHash,
      expectedContentHash: contentHash,
      sensitive,
      size,
      fetchedAt,
      missingAt: null,
      staleAt: null,
      deletedAt: null,
      assetHashesJson: assetHashes ? JSON.stringify(assetHashes) : null,
      contentStatus: "fresh",
    }).onConflict("slug", "replace"),
    // A body answers the version its index row asked for whenever the content
    // matches: the server serves current image hashes, at least as new as the
    // index's asset version. Without this, an index that lacks an asset
    // version (an older or live-built manifest) would never match the body.
    // Reads only rows this event's SQL names, like the manifest's reconcile.
    ...(contentHash ? [{
      sql: `UPDATE pageContent SET contentHash = p.contentHash, expectedContentHash = p.contentHash
        FROM pageIndex AS p WHERE pageContent.slug = ? AND p.slug = pageContent.slug AND p.contentHash IS NOT pageContent.contentHash
          AND (p.contentHash = ? OR substr(p.contentHash, 1, ?) = ?)`,
      bindValues: [slug, contentHash.split(".")[0]!, contentHash.split(".")[0]!.length + 1, `${contentHash.split(".")[0]!}.`],
      writeTables: new Set(["pageContent"]),
    }] : []),
  ],
  "v1.PageContentMissing": ({ slug, contentHash, missingAt }) =>
    tables.pageContent.insert({
      slug,
      title: slug,
      content: "",
      tagsJson: "[]",
      contentHash,
      expectedContentHash: contentHash,
      sensitive: false,
      size: 0,
      fetchedAt: missingAt,
      missingAt,
      staleAt: null,
      deletedAt: null,
      contentStatus: "missing",
    }).onConflict("slug", "replace"),
  "v1.PageContentUnavailable": ({
    slug,
    title,
    tags,
    contentHash,
    sensitive,
    size,
    unavailableAt,
  }) =>
    tables.pageContent.insert({
      slug,
      title,
      content: "",
      tagsJson: JSON.stringify(tags),
      contentHash,
      expectedContentHash: contentHash,
      sensitive,
      size,
      fetchedAt: unavailableAt,
      missingAt: unavailableAt,
      staleAt: null,
      deletedAt: null,
      contentStatus: "sensitive-unavailable",
    }).onConflict("slug", "replace"),
  "v1.CacheResetRequested": () => [
    tables.siteState.delete(),
    tables.fileTree.delete(),
    tables.manifestChunk.delete(),
    tables.treeDir.delete(),
    tables.pageIndex.delete(),
    tables.pageContent.delete(),
    tables.assetIndex.delete(),
  ],
  "v1.PageContentEvicted": ({ slugs }) => slugs.map(slug => tables.pageContent.delete().where({ slug })),
});

const state = State.SQLite.makeState({ tables, materializers });

export const schema = makeSchema({ events, state });
