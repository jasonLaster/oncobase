import { queryDb, Schema } from "@livestore/livestore";
import { tables } from "./schema";
import { expandCompactFileTree, transformFileTreeForSidebar, type CompactFileNode, type FileNode } from "@oncobase/wiki-content";
import type { DirRow } from "@oncobase/wiki-content/manifest-chunks";
import { buildCompactTreeFromManifest } from "@oncobase/wiki-content/manifest-tree";

export const siteState$ = queryDb({
  query: "select * from siteState where id = 'current'",
  schema: Schema.Array(tables.siteState.rowSchema),
  queriedTables: new Set(["siteState"]),
}, {
  map: (rows) => rows[0] ?? null,
});

export const pageIndex$ = queryDb(tables.pageIndex.orderBy("slug", "asc"));

// Do not copy cached markdown bodies just to decide what to fetch or evict.
export const cachedPageMetadata$ = queryDb({
  // Older cache entries used UTF-16 length for size. Measure actual body bytes
  // in SQLite without copying the body into JavaScript or flushing warm caches.
  query: "select slug, length(CAST(content AS BLOB)) AS size, fetchedAt, contentHash, contentStatus from pageContent",
  schema: Schema.Array(Schema.Struct({ slug: Schema.String, size: Schema.Number, fetchedAt: Schema.Number, contentHash: Schema.NullOr(Schema.String), contentStatus: Schema.String })),
  queriedTables: new Set(["pageContent"]),
});

/**
 * Everything the tree is assembled from, in one read: a legacy manifest's
 * stored tree, or (W1) the public directory rows plus this reader's overlay
 * pages and PDFs. A chunked sync deletes the stored tree and a legacy one
 * clears the directory rows, so exactly one source is present.
 */
const treeSourceQuery = {
  query: `select
    (select treeJson from fileTree where id = 'current') as treeJson,
    (select count(*) from siteState where id = 'current') as hasState,
    (select manifestHash from siteState where id = 'current') as manifestHash,
    (select json_group_array(json_array(dir, json(subdirsJson), json(filesJson), json(pdfsJson))) from (select * from treeDir order by dir)) as dirsJson,
    (select json_group_array(slug) from pageIndex where origin = 'overlay') as overlayPagesJson,
    (select json_group_array(path) from assetIndex where origin = 'overlay' and kind = 'pdf') as overlayPdfsJson`,
  schema: Schema.Array(Schema.Struct({
    treeJson: Schema.NullOr(Schema.String),
    hasState: Schema.Number,
    manifestHash: Schema.NullOr(Schema.String),
    dirsJson: Schema.String,
    overlayPagesJson: Schema.String,
    overlayPdfsJson: Schema.String,
  })),
  queriedTables: new Set(["fileTree", "siteState", "treeDir", "pageIndex", "assetIndex"]),
};
type TreeSource = typeof treeSourceQuery.schema.Type[number];

/** The tree from directory rows plus overlay slugs and PDFs (W1). */
const jsOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The sidebar tree from directory rows plus the session overlay's slugs and
 * PDF paths. Same result as manifest-chunks' compactTreeFromDirs over the
 * rows patched with the overlay, but importing that library here would put
 * the whole chunk library (~4.7 KiB gzip) on the store's eager path.
 */
export function assembleTreeFromDirs(dirs: Iterable<DirRow>, overlayPages: string[], overlayPdfs: string[]): CompactFileNode[] {
  // Drop empty segments as the dir rows do, so `a//b` and `a/b` are one path.
  const normal = (path: string) => path.split("/").filter(Boolean).join("/");
  const pages = new Set(overlayPages.map(normal).filter(Boolean));
  const pdfs = new Set(overlayPdfs.map(normal).filter(Boolean));
  for (const [dir, , files, pdfNames] of dirs) {
    const prefix = dir === "" ? "" : `${dir}/`;
    for (const name of files) pages.add(prefix + name);
    for (const name of pdfNames) pdfs.add(prefix + name);
  }
  return buildCompactTreeFromManifest(
    [...pages].sort(jsOrder).map(slug => ({ slug })),
    [...pdfs].sort(jsOrder).map(path => ({ kind: "pdf" as const, path })),
  );
}

// Assembling a 10k-page tree takes ~15 ms: keep the last result. The key is
// the manifest hash (it names the dirs and the overlay), or for a sync still
// filling in (no hash yet), the inputs themselves.
let lastTree: { key: string; tree: CompactFileNode[] } | null = null;
function compactTreeOf(source: TreeSource | undefined): CompactFileNode[] | null {
  if (!source) return null;
  if (source.treeJson !== null) {
    const key = `legacy:${source.treeJson}`;
    if (lastTree?.key === key) return lastTree.tree;
    try {
      lastTree = { key, tree: JSON.parse(source.treeJson) as CompactFileNode[] };
    } catch {
      lastTree = { key, tree: [] };
    }
    return lastTree.tree;
  }
  if (!source.hasState) return null;
  const key = source.manifestHash
    ? `root:${source.manifestHash}`
    : `partial:${source.dirsJson}\u0000${source.overlayPagesJson}\u0000${source.overlayPdfsJson}`;
  if (lastTree?.key === key) return lastTree.tree;
  try {
    lastTree = { key, tree: assembleTreeFromDirs(JSON.parse(source.dirsJson) as DirRow[],
      JSON.parse(source.overlayPagesJson) as string[], JSON.parse(source.overlayPdfsJson) as string[]) };
  } catch {
    lastTree = { key, tree: [] };
  }
  return lastTree.tree;
}

/** The manifest's compact tree, or null before any manifest arrived. */
export const compactTree$ = queryDb(treeSourceQuery, {
  label: "compactTree",
  deps: ["compactTree"],
  map: (rows) => compactTreeOf(rows[0]),
});

// One derived query for desktop/mobile consumers. The manifest materializes its
// tree and index atomically, so a second full-index fallback is unnecessary.
let lastSidebar: { tree: CompactFileNode[]; nodes: FileNode[] } | null = null;
export const sidebarTree$ = queryDb(treeSourceQuery, {
  label: "sidebarTree",
  deps: ["sidebarTree"],
  map: (rows) => {
    const tree = compactTreeOf(rows[0]);
    if (!tree) return null;
    if (lastSidebar?.tree !== tree) {
      try {
        lastSidebar = { tree, nodes: transformFileTreeForSidebar(expandCompactFileTree(tree)) };
      } catch {
        lastSidebar = { tree, nodes: [] };
      }
    }
    return lastSidebar.nodes;
  },
});

/** The chunk entries this store holds (W1), in section and key order. */
export const manifestChunks$ = queryDb({
  query: "select section, start, hash, count, bytes from manifestChunk order by ord",
  schema: Schema.Array(Schema.Struct({ section: Schema.Literal("pages", "assets", "dirs"), start: Schema.String, hash: Schema.String, count: Schema.Number, bytes: Schema.Number })),
  queriedTables: new Set(["manifestChunk"]),
}, { label: "manifestChunks" });

/** Keys of the session overlay's rows (W1): a key that leaves the overlay may hide a base row. Base assets are PDFs only, so only overlay PDFs can. */
export const overlayKeys$ = queryDb({
  query: `select 'pages' as section, slug as key from pageIndex where origin = 'overlay'
    union all select 'assets' as section, path as key from assetIndex where origin = 'overlay' and kind = 'pdf'`,
  schema: Schema.Array(Schema.Struct({ section: Schema.Literal("pages", "assets"), key: Schema.String })),
  queriedTables: new Set(["pageIndex", "assetIndex"]),
}, { label: "overlayKeys" });

export const assets$ = queryDb(tables.assetIndex.orderBy("path", "asc"));

export const stalePageContent$ = queryDb({
  query:
    "select * from pageContent where contentStatus in ('stale', 'deleted', 'missing') order by slug asc",
  schema: Schema.Array(tables.pageContent.rowSchema),
  queriedTables: new Set(["pageContent"]),
});

export function pageIndexBySlug$(slug: string) {
  return queryDb(
    {
      query: "select * from pageIndex where slug = ?",
      bindValues: [slug],
      schema: Schema.Array(tables.pageIndex.rowSchema),
      queriedTables: new Set(["pageIndex"]),
    },
    { deps: [slug], label: `pageIndex:${slug}`, map: (rows) => rows[0] ?? null },
  );
}

export function pageContentBySlug$(slug: string) {
  return queryDb(
    {
      query: "select * from pageContent where slug = ?",
      bindValues: [slug],
      schema: Schema.Array(tables.pageContent.rowSchema),
      queriedTables: new Set(["pageContent"]),
    },
    { deps: [slug], label: `pageContent:${slug}`, map: (rows) => rows[0] ?? null },
  );
}
