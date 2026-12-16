import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { compactWikiManifest, readerContentVersion, type WikiManifest } from "./index.ts";
import { buildCompactTreeFromManifest } from "./manifest-tree.ts";
import {
  CHUNK_RULE,
  MAX_ROOT_ENTRIES_PER_SECTION,
  applySectionDelta,
  assetVersionsFromPageRows,
  chunkAll,
  chunkRun,
  compactTreeFromDirs,
  compareKeys,
  diffEntries,
  dirRowsFor,
  entryOf,
  isBoundary,
  locate,
  parseChunkBody,
  pageFromRow,
  pageRowsFromManifest,
  patchDirRows,
  rootOf,
  rowKey,
  sha256Hex24,
  sha256Hex24Sync,
  sortRows,
  toAssetRow,
  toPageRow,
  touchedRuns,
  verifyChunkBody,
  verifyManifestRoot,
  type AssetRow,
  type ChunkEntry,
  type DirRow,
  type ManifestRoot,
  type PageRow,
  type Section,
  type SectionRow,
} from "./manifest-chunks.ts";

// All fixtures are synthetic.

function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pick = <T,>(random: () => number, items: readonly T[]) => items[Math.floor(random() * items.length)]!;

function pageRow(slug: string, version = 0): PageRow {
  return [slug, `Title ${slug} v${version}`, version % 2 ? ["alpha"] : [], version % 3 ? null : `Description of ${slug}`, `h${version}`, false, 100 + version];
}

function assetRow(path: string, version = 0): AssetRow {
  return ["pdf", path, `a${version}`, version ? 1000 + version : null];
}

function dirRow(dir: string, version = 0): DirRow {
  return [dir, [], [`f${version}`], []];
}

function makeRow<S extends Section>(section: S, key: string, version: number): SectionRow<S> {
  return (section === "pages" ? pageRow(key, version) : section === "assets" ? assetRow(key, version) : dirRow(key, version)) as SectionRow<S>;
}

const sha256Node = (text: string) => createHash("sha256").update(text, "utf8").digest("hex").slice(0, 24);
const utf8Compare = (a: string, b: string) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));

/** Distinct keys for `section` that are (or are not) hash boundaries. */
function keysWhere(section: Section, boundary: boolean, count: number, prefix: string) {
  const keys: string[] = [];
  for (let i = 0; keys.length < count; i++) {
    const key = `${prefix}${i.toString().padStart(6, "0")}`;
    if (isBoundary(section, key) === boundary) keys.push(key);
  }
  return keys;
}

const entriesOf = <S extends Section>(section: S, rows: Array<SectionRow<S>>) => chunkRun(section, sortRows(section, rows)).map(entryOf);

describe("hashing", () => {
  test("the portable digest matches node:crypto", async () => {
    const random = rng(1);
    const samples = ["", "a", "abc", "é", "😀 astral", "\u{e000}\u{ffff}", "x".repeat(55), "x".repeat(56), "x".repeat(64), "y".repeat(70_000)];
    for (let length = 0; length < 200; length++) {
      samples.push(Array.from({ length }, () => String.fromCharCode(32 + Math.floor(random() * 0x2000))).join(""));
    }
    for (const sample of samples) {
      expect(sha256Hex24Sync(sample)).toBe(sha256Node(sample));
      expect(await sha256Hex24(sample)).toBe(sha256Node(sample));
    }
  });

  test("the async digest falls back without WebCrypto", async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "crypto");
    Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
    try {
      expect(await sha256Hex24("fallback body")).toBe(sha256Node("fallback body"));
    } finally {
      if (original) Object.defineProperty(globalThis, "crypto", original);
    }
  });

  test("verifyChunkBody accepts the right body only", async () => {
    const [chunk] = chunkRun("pages", [pageRow("a")]);
    expect(await verifyChunkBody(chunk!.hash, chunk!.body)).toBe(true);
    expect(await verifyChunkBody(chunk!.hash, chunk!.body.replace("a", "b"))).toBe(false);
  });
});

describe("keys", () => {
  test("compareKeys is UTF-8 byte order", () => {
    const random = rng(2);
    const alphabet = ["a", "b", "A", "/", "-", "é", "\u{ffff}", "\u{e000}", "\u{fffd}", "😀", "\u{10000}", "𝔸", "z"];
    const keys = Array.from({ length: 400 }, () => Array.from({ length: Math.floor(random() * 5) }, () => pick(random, alphabet)).join(""));
    for (let i = 0; i < 4000; i++) {
      const a = pick(random, keys);
      const b = pick(random, keys);
      expect(Math.sign(compareKeys(a, b))).toBe(Math.sign(utf8Compare(a, b)));
    }
    // The case where JS `<` disagrees.
    expect(compareKeys("\u{ffff}", "😀")).toBeLessThan(0);
    expect("\u{ffff}" < "😀").toBe(false);
  });

  test("boundaries are deterministic and hit about 1 in M keys", () => {
    for (const section of ["pages", "assets", "dirs"] as const) {
      const keys = Array.from({ length: 200_000 }, (_, i) => `sources/notes/page-${i}`);
      const hits = keys.filter(key => isBoundary(section, key)).length;
      const expected = keys.length / CHUNK_RULE[section];
      expect(hits).toBeGreaterThan(expected * 0.85);
      expect(hits).toBeLessThan(expected * 1.15);
      expect(keys.slice(0, 500).map(key => isBoundary(section, key))).toEqual(keys.slice(0, 500).map(key => isBoundary(section, key)));
    }
    // Non-ASCII keys hash their UTF-8 bytes.
    expect(typeof isBoundary("pages", "notes/é😀")).toBe("boolean");
  });

  test("rowKey reads slug, path and directory", () => {
    expect(rowKey("pages", pageRow("x/y"))).toBe("x/y");
    expect(rowKey("assets", assetRow("x/y.pdf"))).toBe("x/y.pdf");
    expect(rowKey("dirs", dirRow("x"))).toBe("x");
  });
});

describe("chunking", () => {
  test("empty, one row, and the shape of a chunk", () => {
    expect(chunkRun("pages", [])).toEqual([]);
    const rows = sortRows("pages", Array.from({ length: 1000 }, (_, i) => pageRow(`wiki/page-${i}`, i)));
    const chunks = chunkRun("pages", rows);
    expect(chunks[0]!.start).toBe("wiki/page-0");
    expect(chunks.flatMap(chunk => chunk.rows)).toEqual(rows);
    for (const chunk of chunks) {
      expect(chunk.body).toBe(JSON.stringify(chunk.rows));
      expect(chunk.bytes).toBe(Buffer.byteLength(chunk.body, "utf8"));
      expect(chunk.hash).toBe(sha256Node(chunk.body));
      expect(chunk.count).toBe(chunk.rows.length);
      expect(chunk.start).toBe(chunk.rows[0]![0]);
      expect(parseChunkBody("pages", chunk.body)).toEqual(chunk.rows);
    }
    // Every later chunk starts at a boundary (no caps are reached here).
    for (const chunk of chunks.slice(1)) expect(isBoundary("pages", chunk.start)).toBe(true);
  });

  test("a streaming pass equals the collected pass and buffers one chunk", () => {
    const rows = sortRows("assets", Array.from({ length: 3000 }, (_, i) => assetRow(`files/${i}.pdf`, i)));
    let pulled = 0;
    function* source() { for (const row of rows) { pulled++; yield row; } }
    const iterator = chunkAll("assets", source());
    const first = iterator.next().value!;
    expect(pulled).toBeLessThanOrEqual(first.count + 1);
    expect([first, ...iterator].map(entryOf)).toEqual(chunkRun("assets", rows).map(entryOf));
  });

  test("the row cap splits long runs", () => {
    const maxRows = CHUNK_RULE.dirs * CHUNK_RULE.maxRowsFactor;
    const keys = keysWhere("dirs", false, maxRows * 2 + 10, "d/");
    const chunks = chunkRun("dirs", keys.map(key => dirRow(key)));
    expect(chunks.map(chunk => chunk.count)).toEqual([maxRows, maxRows, 10]);
  });

  test("the byte cap splits runs of large rows, and one oversized row throws", () => {
    const keys = keysWhere("pages", false, 60, "big/");
    const rows = keys.map(key => [key, "t", [], "x".repeat(20_000), "h", false, 1] as PageRow);
    const chunks = chunkRun("pages", rows);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(chunk.bytes).toBeLessThanOrEqual(CHUNK_RULE.maxBytes);
    // A full chunk could not take its successor's first row.
    for (let i = 0; i + 1 < chunks.length; i++) {
      expect(chunks[i]!.bytes + 1 + JSON.stringify(chunks[i + 1]!.rows[0]).length).toBeGreaterThan(CHUNK_RULE.maxBytes);
    }
    expect(() => chunkRun("pages", [["x", "t", [], "x".repeat(CHUNK_RULE.maxBytes), "h", false, 1]])).toThrow(/over the/);
  });

  test("unsorted or duplicate keys throw", () => {
    expect(() => chunkRun("pages", [pageRow("b"), pageRow("a")])).toThrow(/ascending/);
    expect(() => chunkRun("pages", [pageRow("a"), pageRow("a")])).toThrow(/ascending/);
  });
});

describe("locate and touchedRuns", () => {
  test("locate is the last entry whose start is <= key", () => {
    const random = rng(3);
    const rows = Array.from({ length: 2000 }, (_, i) => pageRow(`p/${(i * 7919) % 100_000}`));
    const entries = entriesOf("pages", rows);
    expect(locate([], "x")).toBe(-1);
    for (let i = 0; i < 2000; i++) {
      const key = `p/${Math.floor(random() * 120_000)}`;
      let expected = 0;
      entries.forEach((entry, index) => { if (compareKeys(entry[0], key) <= 0) expected = index; });
      expect(locate(entries, key)).toBe(expected);
    }
    expect(locate(entries, "")).toBe(0);
    expect(locate(entries, entries[3]![0])).toBe(3);
  });

  test("touchedRuns expands to whole runs and takes the previous run for a run start", () => {
    const maxRows = CHUNK_RULE.dirs * CHUNK_RULE.maxRowsFactor;
    const [b1, b2] = keysWhere("dirs", true, 2, "m/");
    const filler = keysWhere("dirs", false, maxRows * 3, "m/");
    // Runs: [first..), [b1..) and [b2..), each long enough to be force-split.
    const keys = sortRows("dirs", [...filler, b1!, b2!].map(key => dirRow(key))).map(row => row[0]);
    const entries = entriesOf("dirs", keys.map(key => dirRow(key)));
    const runStarts = entries.map((entry, index) => index === 0 || isBoundary("dirs", entry[0]));
    expect(runStarts.filter(Boolean).length).toBe(3);
    const b1Index = entries.findIndex(entry => entry[0] === b1);
    const b2Index = entries.findIndex(entry => entry[0] === b2);
    expect(touchedRuns("dirs", entries, [b1! + "x"])).toEqual([{ from: b1Index, to: b2Index - 1 }]);
    expect(touchedRuns("dirs", entries, [b2!])).toEqual([{ from: b1Index, to: entries.length - 1 }]);
    expect(touchedRuns("dirs", entries, ["", entries.at(-1)![0] + "z"])).toEqual([{ from: 0, to: b1Index - 1 }, { from: b2Index, to: entries.length - 1 }]);
    expect(touchedRuns("dirs", [], ["a"])).toEqual([]);
  });
});

describe("delta equals full chunking", () => {
  function property<S extends Section>(section: S, seed: number, initial: number, steps: number, keySpace: number) {
    const random = rng(seed);
    const store = new Map<string, Array<SectionRow<S>>>();
    const remember = (chunks: Array<{ hash: string; rows: Array<SectionRow<S>> }>) => { for (const chunk of chunks) store.set(chunk.hash, chunk.rows); };
    const keyAt = (n: number) => `k/${n.toString(36)}`;
    const state = new Map<string, SectionRow<S>>();
    for (let i = 0; i < initial; i++) {
      const key = keyAt(Math.floor(random() * keySpace));
      state.set(key, makeRow(section, key, 0));
    }
    const initialChunks = chunkRun(section, sortRows(section, state.values()));
    remember(initialChunks);
    let entries: ChunkEntry[] = initialChunks.map(entryOf);
    for (let step = 0; step < steps; step++) {
      const upserts = new Map<string, SectionRow<S>>();
      const removals = new Set<string>();
      const size = random() < 0.6 ? 1 : 1 + Math.floor(random() * 40);
      const existing = [...state.keys()];
      for (let i = 0; i < size; i++) {
        const roll = random();
        if (roll < 0.35 && existing.length) {
          const key = pick(random, existing);
          if (!upserts.has(key)) removals.add(key);
        } else if (roll < 0.6 && existing.length) {
          const key = pick(random, existing);
          if (!removals.has(key)) upserts.set(key, makeRow(section, key, step + 1));
        } else {
          const key = keyAt(Math.floor(random() * keySpace));
          if (!removals.has(key)) upserts.set(key, makeRow(section, key, step + 1));
        }
      }
      // Removing an absent key is a no-op, as the builder sees for a page that never reached the manifest.
      if (random() < 0.1) removals.add(keyAt(keySpace + step));
      const before = entries;
      const result = applySectionDelta(section, entries, entry => {
        const rows = store.get(entry[1]);
        if (!rows) throw new Error("chunk not loaded");
        return rows;
      }, upserts.values(), removals);
      remember(result.added);
      for (const key of removals) state.delete(key);
      for (const [key, row] of upserts) state.set(key, row);
      const full = chunkRun(section, sortRows(section, state.values())).map(entryOf);
      expect(result.entries).toEqual(full);
      // Only touched runs were rewritten: everything outside the ranges is reused in place.
      const untouched = before.filter((_, index) => !result.ranges.some(range => range.from <= index && index <= range.to));
      expect(untouched.every(entry => result.entries.some(next => next[1] === entry[1]))).toBe(true);
      expect(new Set(result.removed)).toEqual(new Set(before.map(e => e[1]).filter(hash => !full.some(e => e[1] === hash))));
      entries = result.entries;
    }
  }

  test("pages: seeded upsert/remove sequences", () => {
    for (const seed of [11, 12, 13]) property("pages", seed, 3000, 120, 6000);
  });

  test("assets: seeded upsert/remove sequences", () => {
    for (const seed of [21, 22]) property("assets", seed, 2500, 100, 5000);
  });

  test("dirs: seeded upsert/remove sequences, including draining to empty", () => {
    property("dirs", 31, 1500, 120, 2000);
    property("dirs", 32, 40, 200, 60);
  });

  test("a single insert or delete changes at most one run", () => {
    const random = rng(41);
    const rows = sortRows("pages", Array.from({ length: 5000 }, (_, i) => pageRow(`s/${i}`)));
    const entries = entriesOf("pages", rows);
    const runOf = (index: number) => {
      let run = 0;
      for (let i = 1; i <= index; i++) if (isBoundary("pages", entries[i]![0])) run++;
      return run;
    };
    for (let trial = 0; trial < 200; trial++) {
      const insert = random() < 0.5;
      const key = insert ? `s/${5000 + trial}x` : pick(random, rows)[0];
      const next = insert ? sortRows("pages", [...rows, pageRow(key)]) : rows.filter(row => row[0] !== key);
      const nextEntries = entriesOf("pages", next);
      const gaps = diffEntries(entries, nextEntries);
      expect(gaps.length).toBeLessThanOrEqual(1);
      const changedOld = entries.map((entry, index) => [entry, index] as const).filter(([entry]) => !nextEntries.some(next => next[1] === entry[1])).map(([, index]) => index);
      const runs = new Set(changedOld.map(runOf));
      // A boundary delete merges two runs; otherwise one run changes.
      const isBoundaryDelete = !insert && isBoundary("pages", key) && entries.some(entry => entry[0] === key);
      expect(runs.size).toBeLessThanOrEqual(isBoundaryDelete ? 2 : 1);
    }
  });

  test("a boundary insert splits a chunk and a boundary delete merges two", () => {
    const filler = keysWhere("pages", false, 40, "w/");
    const [boundary] = keysWhere("pages", true, 1, "w/0000");
    const base = filler.map(key => pageRow(key));
    const entries = entriesOf("pages", base);
    expect(entries.length).toBe(1);
    const split = entriesOf("pages", [...base, pageRow(boundary!)]);
    expect(split.length).toBe(2);
    expect(split[1]![0]).toBe(boundary!);
    // Delete it again: the two chunks merge back into the original one.
    const store = new Map(chunkRun("pages", sortRows("pages", [...base, pageRow(boundary!)])).map(chunk => [chunk.hash, chunk.rows]));
    const merged = applySectionDelta("pages", split, entry => store.get(entry[1])!, [], [boundary!]);
    expect(merged.entries).toEqual(entries);
    expect(merged.ranges).toEqual([{ from: 0, to: 1 }]);
  });

  test("first key, last key and empty section", () => {
    const rows = sortRows("pages", Array.from({ length: 900 }, (_, i) => pageRow(`m/${i}`)));
    const chunks = chunkRun("pages", rows);
    const store = new Map(chunks.map(chunk => [chunk.hash, chunk.rows]));
    const load = (entry: ChunkEntry) => store.get(entry[1])!;
    const entries = chunks.map(entryOf);
    const cases: Array<[PageRow[], string[], PageRow[]]> = [
      [[pageRow("a/first")], [], [pageRow("a/first"), ...rows]],
      [[pageRow("z/last")], [], [...rows, pageRow("z/last")]],
      [[], [rows[0]![0]], rows.slice(1)],
      [[], [rows.at(-1)![0]], rows.slice(0, -1)],
      [[], rows.map(row => row[0]), []],
    ];
    for (const [upserts, removals, expected] of cases) {
      const result = applySectionDelta("pages", entries, load, upserts, removals);
      expect(result.entries).toEqual(entriesOf("pages", expected));
    }
    const fromEmpty = applySectionDelta("pages", [], () => [], rows, []);
    expect(fromEmpty.entries).toEqual(entries);
    expect(applySectionDelta("pages", [], () => [], [], ["x"]).entries).toEqual([]);
    expect(() => applySectionDelta("pages", entries, load, [pageRow("m/1")], ["m/1"])).toThrow(/both/);
  });
});

describe("diffEntries", () => {
  function applyDiff(heldRows: PageRow[], gaps: ReturnType<typeof diffEntries>, chunks: Map<string, PageRow[]>) {
    let rows = heldRows;
    for (const gap of gaps) {
      rows = rows.filter(row => !((gap.from === null || compareKeys(row[0], gap.from) >= 0) && (gap.to === null || compareKeys(row[0], gap.to) < 0)));
      rows = sortRows("pages", [...rows, ...gap.fetch.flatMap(entry => chunks.get(entry[1])!)]);
    }
    return rows;
  }

  test("applying the ranges to the held rows yields the next rows", () => {
    const random = rng(51);
    const chunks = new Map<string, PageRow[]>();
    const state = (size: number, version: number) => {
      const rows = new Map<string, PageRow>();
      for (let i = 0; i < size; i++) {
        const key = `d/${Math.floor(random() * 3000)}`;
        rows.set(key, pageRow(key, version));
      }
      return sortRows("pages", rows.values());
    };
    for (let trial = 0; trial < 60; trial++) {
      const held = state(Math.floor(random() * 1500), 0);
      // Next: either unrelated, or held with a few edits.
      let next: PageRow[];
      if (trial % 3 === 0) next = state(Math.floor(random() * 1500), 1);
      else {
        const map = new Map(held.map(row => [row[0], row]));
        for (let i = 0; i < 1 + Math.floor(random() * 30); i++) {
          const key = `d/${Math.floor(random() * 3000)}`;
          if (random() < 0.4) map.delete(key); else map.set(key, pageRow(key, trial));
        }
        next = sortRows("pages", map.values());
      }
      const heldChunks = chunkRun("pages", held);
      const nextChunks = chunkRun("pages", next);
      for (const chunk of [...heldChunks, ...nextChunks]) chunks.set(chunk.hash, chunk.rows);
      const gaps = diffEntries(heldChunks.map(entryOf), nextChunks.map(entryOf));
      expect(applyDiff(held, gaps, chunks)).toEqual(next);
      const heldHashes = new Set(heldChunks.map(chunk => chunk.hash));
      expect(gaps.flatMap(gap => gap.fetch).map(entry => entry[1]).sort()).toEqual(nextChunks.map(c => c.hash).filter(hash => !heldHashes.has(hash)).sort());
    }
  });

  test("identical, empty and full replacement", () => {
    const entries = entriesOf("pages", Array.from({ length: 500 }, (_, i) => pageRow(`e/${i}`)));
    expect(diffEntries(entries, entries)).toEqual([]);
    expect(diffEntries([], entries)).toEqual([{ from: null, to: null, fetch: entries }]);
    expect(diffEntries(entries, [])).toEqual([{ from: null, to: null, fetch: [] }]);
  });
});

describe("directory rows", () => {
  const fixtureCases: Array<{ name: string; pages: string[]; pdfs?: string[] }> = [
    { name: "mixed-case siblings and nested index files", pages: ["index", "about/Terminology", "about/overview/index", "about/Thesis", "about/log/July 2026", "about/Journal", "about/Log", "about/About"] },
    {
      name: "hidden paths",
      pages: ["wiki/treatment/index", "wiki/treatment/archived/old-plan", "wiki/config/tsconfig.json", "wiki/config/package.json", "wiki/education/images/index", "diagnostics/raw/page", "wiki/image-analysis/notes"],
      pdfs: ["sources/diagnostics/report.pdf", "diagnostics/viewer-upload/report.pdf", "sources/images/slide.pdf", "notes/ARCHIVE.PDF"],
    },
    { name: "week-number ordering", pages: ["wiki/updates/week-8-may-3-to-9", "wiki/updates/week-10-may-17-to-23", "wiki/updates/week-9-may-10-to-16", "wiki/updates/index", "log/week-2", "log/week-11-x", "log/notes"] },
    { name: "PDF beside a page of the same stem", pages: ["papers/sample-2020-study", "papers/sample-2020-study-analysis"], pdfs: ["papers/sample-2020-study.pdf"] },
    { name: "page and directory with the same name", pages: ["topic", "topic/child", "topic/child/leaf", "other/x"], pdfs: ["topic.pdf", "other.pdf", "other/x.pdf"] },
    { name: "PDF whose stem names a directory", pages: ["box/inner/page"], pdfs: ["box/inner.pdf", "box.pdf"] },
    { name: "empty", pages: [] },
  ];

  const builderTree = (pages: string[], pdfs: string[]) => buildCompactTreeFromManifest(
    [...pages].sort().map(slug => ({ slug })),
    [...pdfs].sort().map(path => ({ kind: "pdf" as const, path })),
  );

  test("compactTreeFromDirs equals the builder's tree on fixtures and collisions", () => {
    for (const testCase of fixtureCases) {
      const pdfs = testCase.pdfs ?? [];
      expect(compactTreeFromDirs(dirRowsFor(testCase.pages, pdfs)), testCase.name).toEqual(builderTree(testCase.pages, pdfs));
    }
    expect(dirRowsFor([], [])).toEqual([]);
    expect(dirRowsFor(["a/b"], ["a/b.pdf"])).toEqual([["", ["a"], [], []], ["a", [], ["b"], ["b.pdf"]]]);
  });

  function randomTree(random: () => number) {
    const names = ["a", "b", "topic", "images", "diagnostics", "week-3", "week-12", "Week-1-x", "index", "package.json", "tsconfig.base.json", "é", "Z", "updates"];
    const path = () => Array.from({ length: 1 + Math.floor(random() * 4) }, () => pick(random, names)).join("/");
    const pages = new Set<string>();
    const pdfs = new Set<string>();
    for (let i = 0; i < Math.floor(random() * 120); i++) pages.add(path());
    for (let i = 0; i < Math.floor(random() * 40); i++) pdfs.add(`${path()}${random() < 0.2 ? ".PDF" : ".pdf"}`);
    // A PDF beside a page or directory of the same stem.
    for (const slug of [...pages].slice(0, 5)) pdfs.add(`${slug}.pdf`);
    return { pages: [...pages], pdfs: [...pdfs] };
  }

  test("compactTreeFromDirs equals the builder's tree on random trees", () => {
    const random = rng(61);
    for (let trial = 0; trial < 300; trial++) {
      const { pages, pdfs } = randomTree(random);
      expect(compactTreeFromDirs(dirRowsFor(pages, pdfs))).toEqual(builderTree(pages, pdfs));
    }
  });

  test("rows are sorted, non-empty and linked to their parents", () => {
    const random = rng(62);
    for (let trial = 0; trial < 50; trial++) {
      const { pages, pdfs } = randomTree(random);
      const rows = dirRowsFor(pages, pdfs);
      expect(rows.map(row => row[0])).toEqual([...rows.map(row => row[0])].sort(compareKeys));
      const byDir = new Map(rows.map(row => [row[0], row]));
      for (const [dir, subdirs, files, names] of rows) {
        expect(subdirs.length + files.length + names.length).toBeGreaterThan(0);
        for (const list of [subdirs, files, names]) expect(list).toEqual([...list].sort(compareKeys));
        for (const subdir of subdirs) expect(byDir.has(dir ? `${dir}/${subdir}` : subdir)).toBe(true);
        if (dir) {
          const at = dir.lastIndexOf("/");
          expect(byDir.get(at < 0 ? "" : dir.slice(0, at))![1]).toContain(at < 0 ? dir : dir.slice(at + 1));
        }
      }
    }
  });

  test("patchDirRows equals dirRowsFor of the new state", () => {
    const random = rng(63);
    for (let trial = 0; trial < 300; trial++) {
      const before = randomTree(random);
      const change = randomTree(random);
      const removePages = before.pages.filter(() => random() < 0.3);
      const removePdfs = before.pdfs.filter(() => random() < 0.3);
      const addPages = change.pages.filter(() => random() < 0.3);
      const addPdfs = change.pdfs.filter(() => random() < 0.3);
      const rows = new Map(dirRowsFor(before.pages, before.pdfs).map(row => [row[0], row]));
      const changes = patchDirRows(dir => rows.get(dir), { addPages, removePages, addPdfs, removePdfs });
      for (const [dir, row] of changes) {
        if (row) rows.set(dir, row); else rows.delete(dir);
      }
      const pages = new Set(before.pages);
      for (const slug of removePages) pages.delete(slug);
      for (const slug of addPages) pages.add(slug);
      const pdfs = new Set(before.pdfs);
      for (const path of removePdfs) pdfs.delete(path);
      for (const path of addPdfs) pdfs.add(path);
      const expected = dirRowsFor(pages, pdfs);
      expect([...rows.values()].sort((a, b) => compareKeys(a[0], b[0]))).toEqual(expected);
      // Every reported change is a real change.
      const original = new Map(dirRowsFor(before.pages, before.pdfs).map(row => [row[0], row]));
      for (const [dir, row] of changes) expect(row).not.toEqual(original.get(dir) ?? null);
    }
  });

  test("a content-only publish touches no directory row; a new nested page creates its ancestors", () => {
    const rows = new Map(dirRowsFor(["a/b/c", "a/d"], []).map(row => [row[0], row]));
    expect(patchDirRows(dir => rows.get(dir), { addPages: ["a/b/c"] }).size).toBe(0);
    const added = patchDirRows(dir => rows.get(dir), { addPages: ["x/y/z"] });
    expect([...added]).toEqual([["x/y", ["x/y", [], ["z"], []]], ["x", ["x", ["y"], [], []]], ["", ["", ["a", "x"], [], []]]]);
    const removed = patchDirRows(dir => rows.get(dir), { removePages: ["a/b/c"] });
    expect([...removed]).toEqual([["a/b", null], ["a", ["a", [], ["d"], []]]]);
    const emptied = patchDirRows(dir => rows.get(dir), { removePages: ["a/b/c", "a/d"] });
    expect(new Map(emptied)).toEqual(new Map<string, DirRow | null>([["a/b", null], ["a", null], ["", null]]));
  });
});

describe("rows and root", () => {
  test("page and asset rows equal compact-v1 rows", () => {
    const manifest: WikiManifest = {
      schemaVersion: 1, siteSlug: "site", manifestHash: "h", generatedAt: "t", scope: "public", compactTree: [],
      pages: [{ slug: "a", title: "A", tags: ["x", "y"], description: null, contentHash: "c", sensitive: false, size: 3 }],
      assets: [{ kind: "pdf", path: "a.pdf", contentHash: null, size: null }],
    };
    const compact = compactWikiManifest(manifest);
    expect(manifest.pages.map(page => toPageRow(page))).toEqual(compact.pages as PageRow[]);
    expect(manifest.assets.map(toAssetRow)).toEqual(compact.assets as AssetRow[]);
    expect(JSON.stringify(manifest.pages.map(page => toPageRow(page)))).toBe(JSON.stringify(compact.pages));
    expect(() => toAssetRow({ kind: "file", path: "a.png", contentHash: null, size: null })).toThrow(/PDFs only/);
  });

  test("asset versions ride in the page row and round-trip", () => {
    const page = { slug: "a", title: "A", tags: [], description: null, contentHash: "c1", sensitive: false, size: 3 };
    expect(toPageRow(page)).toHaveLength(7);
    expect(toPageRow(page, null)).toHaveLength(7);
    expect(toPageRow(page, "v9")).toEqual(["a", "A", [], null, "c1", false, 3, "v9"]);
    expect(pageFromRow(toPageRow(page, "v9"))).toEqual({ page, assetsVersion: "v9" });
    expect(pageFromRow(toPageRow(page))).toEqual({ page, assetsVersion: null });
    const [chunk] = chunkRun("pages", [toPageRow(page, "v9"), toPageRow({ ...page, slug: "b" })]);
    expect(parseChunkBody("pages", chunk!.body)).toEqual(chunk!.rows);
    expect(() => parseChunkBody("pages", JSON.stringify([[...toPageRow(page), ""]]))).toThrow(/invalid/);
    expect(() => parseChunkBody("pages", JSON.stringify([[...toPageRow(page), 1]]))).toThrow(/invalid/);
  });

  test("v2 manifest to v3 page rows keeps every page's reader content version", () => {
    const random = rng(81);
    for (let trial = 0; trial < 20; trial++) {
      const pages = Array.from({ length: 200 }, (_, i) => ({ slug: `v/${(i * 37) % 500}-${trial}`, title: "T", tags: [], description: null, contentHash: random() < 0.1 ? null : `c${i}`, sensitive: false, size: i }));
      const assetVersions = pages.filter(() => random() < 0.3).map(page => [page.slug, `av${trial}`] as [string, string]).sort(([a], [b]) => (a < b ? -1 : 1));
      const manifest = { pages, assetVersions: assetVersions.length ? assetVersions : undefined };
      const rows = pageRowsFromManifest(manifest);
      const v2 = new Map(assetVersions);
      expect(rows.map(row => row[0])).toEqual([...rows.map(row => row[0])].sort(compareKeys));
      for (const row of rows) {
        const { page, assetsVersion } = pageFromRow(row);
        const original = pages.find(p => p.slug === page.slug)!;
        expect(page).toEqual(original);
        expect(readerContentVersion(page.contentHash, assetsVersion)).toBe(readerContentVersion(original.contentHash, v2.get(page.slug)));
      }
      expect(assetVersionsFromPageRows(rows)).toEqual(manifest.assetVersions);
      // Pages without an asset version are byte-identical to compact-v1.
      const compact = compactWikiManifest({ schemaVersion: 1, siteSlug: "s", manifestHash: "h", generatedAt: "t", scope: "public", compactTree: [], pages, assets: [] });
      const compactBySlug = new Map((compact.pages as PageRow[]).map(row => [row[0], JSON.stringify(row)]));
      for (const row of rows) if (!v2.has(row[0])) expect(JSON.stringify(row)).toBe(compactBySlug.get(row[0])!);
    }
  });

  test("an image-only change rewrites exactly that page's chunk", () => {
    const pages = Array.from({ length: 3000 }, (_, i) => ({ slug: `img/${i}`, title: "T", tags: [], description: null, contentHash: `c${i}`, sensitive: false, size: 1 }));
    const before = pageRowsFromManifest({ pages, assetVersions: [["img/10", "a1"]] });
    const chunks = chunkRun("pages", before);
    const store = new Map(chunks.map(chunk => [chunk.hash, chunk.rows]));
    const target = pages[1234]!;
    const result = applySectionDelta("pages", chunks.map(entryOf), entry => store.get(entry[1])!, [toPageRow(target, "a2")], []);
    const after = pageRowsFromManifest({ pages, assetVersions: [["img/10", "a1"], [target.slug, "a2"]].sort(([a], [b]) => (a! < b! ? -1 : 1)) as Array<[string, string]> });
    expect(result.entries).toEqual(chunkRun("pages", after).map(entryOf));
    expect(result.added).toHaveLength(1);
    expect(result.removed).toHaveLength(1);
    expect(result.added[0]!.rows.some(row => row[0] === target.slug && row[7] === "a2")).toBe(true);
    const gaps = diffEntries(chunks.map(entryOf), result.entries);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.fetch).toHaveLength(1);
  });

  const sections = () => ({
    pages: entriesOf("pages", Array.from({ length: 400 }, (_, i) => pageRow(`r/${i}`))),
    assets: entriesOf("assets", [assetRow("r/a.pdf")]),
    dirs: entriesOf("dirs", dirRowsFor(["r/a"], ["r/a.pdf"])),
  });

  test("the root hash is stable and sensitive to every hashed field", () => {
    const parts = { schemaVersion: 1, siteSlug: "site", sections: sections() };
    const root = rootOf(parts);
    expect(rootOf({ ...parts, sections: sections() }).rootHash).toBe(root.rootHash);
    expect(verifyManifestRoot(root)).toBe(true);
    // Key order of the input object does not matter.
    expect(rootOf({ sections: sections(), siteSlug: "site", schemaVersion: 1 }).rootHash).toBe(root.rootHash);
    expect(rootOf({ ...parts, schemaVersion: 2 }).rootHash).not.toBe(root.rootHash);
    expect(rootOf({ ...parts, siteSlug: "other" }).rootHash).not.toBe(root.rootHash);
    const mutations: Array<(r: ManifestRoot) => void> = [
      r => { (r as { rootVersion: number }).rootVersion = 2; },
      r => { (r as { ruleId: number }).ruleId = 2; },
      r => { (r as { scope: string }).scope = "session"; },
      r => { r.sections.dirs.depth = 2; },
    ];
    for (const section of ["pages", "assets", "dirs"] as const) {
      for (let field = 0; field < 4; field++) {
        mutations.push(r => {
          const entry = r.sections[section].entries[0]!;
          (entry as unknown[])[field] = typeof entry[field] === "number" ? (entry[field] as number) + 1 : `${entry[field]}x`;
        });
      }
      mutations.push(r => { r.sections[section].entries.push(["zz", "h", 1, 1]); });
    }
    // Swapping two sections' entries changes the hash too.
    mutations.push(r => { [r.sections.assets, r.sections.dirs] = [r.sections.dirs, r.sections.assets]; });
    for (const mutate of mutations) {
      const copy = structuredClone(root);
      mutate(copy);
      expect(verifyManifestRoot(copy)).toBe(false);
    }
  });

  test("more than the depth-1 limit of entries fails loudly", () => {
    const entries = Array.from({ length: MAX_ROOT_ENTRIES_PER_SECTION + 1 }, (_, i) => [`k${i}`, "h", 1, 1] as ChunkEntry);
    expect(() => rootOf({ schemaVersion: 1, siteSlug: "s", sections: { pages: entries, assets: [], dirs: [] } })).toThrow(/two-level/);
    expect(() => rootOf({ schemaVersion: 1, siteSlug: "s", sections: { pages: entries.slice(1), assets: [], dirs: [] } })).not.toThrow();
  });
});

test("size check: synthetic 10k-page site", () => {
  const random = rng(71);
  const words = ["alpha", "beta", "gamma", "delta", "notes", "summary", "review", "plan", "update", "draft", "source", "record"];
  const phrase = (n: number) => Array.from({ length: n }, () => pick(random, words)).join(" ");
  const hex = (n: number) => Array.from({ length: n }, () => Math.floor(random() * 16).toString(16)).join("");
  const top = ["wiki", "sources", "notes", "archive", "research"];
  const pages: PageRow[] = [];
  const slugs = new Set<string>();
  // ~600 directories with a skewed fill, plus one flat directory of 2,000 pages.
  const dirs = Array.from({ length: 600 }, () => [pick(random, top), ...Array.from({ length: Math.floor(random() * 3) }, () => `${pick(random, words)}-${Math.floor(random() * 20)}`)].join("/"));
  while (slugs.size < 10_000) {
    const dir = slugs.size < 2000 ? "sources/flat-notes" : dirs[Math.floor(random() ** 2 * dirs.length)]!;
    const slug = `${dir}/${phrase(3).replaceAll(" ", "-")}-${hex(4)}`;
    if (slugs.has(slug)) continue;
    slugs.add(slug);
    pages.push([slug, phrase(4 + Math.floor(random() * 6)), Array.from({ length: Math.floor(random() * 4) }, () => pick(random, words)), random() < 0.8 ? phrase(15 + Math.floor(random() * 25)) : null, hex(64), false, Math.floor(random() * 40_000)]);
  }
  const pdfs = Array.from({ length: 1100 }, (_, i) => `sources/${pick(random, words)}-${i % 50}/${phrase(2).replaceAll(" ", "-")}-${i}.pdf`);
  const assets: AssetRow[] = pdfs.map(path => ["pdf", path, hex(64), Math.floor(random() * 5_000_000)]);
  const started = performance.now();
  const pageChunks = chunkRun("pages", sortRows("pages", pages));
  const assetChunks = chunkRun("assets", sortRows("assets", assets));
  const dirChunks = chunkRun("dirs", dirRowsFor(slugs, pdfs));
  const elapsed = performance.now() - started;
  const root = rootOf({ schemaVersion: 1, siteSlug: "synthetic", sections: { pages: pageChunks.map(entryOf), assets: assetChunks.map(entryOf), dirs: dirChunks.map(entryOf) } });
  const rootJson = JSON.stringify(root);
  const counts = pageChunks.map(chunk => chunk.count);
  const gz = (text: string) => gzipSync(text).length;
  const meanBytes = pageChunks.reduce((sum, chunk) => sum + chunk.bytes, 0) / pageChunks.length;
  const meanGz = pageChunks.reduce((sum, chunk) => sum + gz(chunk.body), 0) / pageChunks.length;
  const report = {
    pageChunks: pageChunks.length,
    meanRows: Math.round(counts.reduce((a, b) => a + b, 0) / counts.length),
    maxRows: Math.max(...counts),
    meanPageChunkKB: +(meanBytes / 1024).toFixed(1),
    meanPageChunkGzKB: +(meanGz / 1024).toFixed(1),
    maxPageChunkKB: +(Math.max(...pageChunks.map(c => c.bytes)) / 1024).toFixed(1),
    assetChunks: assetChunks.length,
    dirChunks: dirChunks.length,
    dirRows: dirChunks.reduce((sum, chunk) => sum + chunk.count, 0),
    maxDirRowKB: +(Math.max(...dirChunks.flatMap(chunk => chunk.rows.map(row => JSON.stringify(row).length))) / 1024).toFixed(1),
    rootBytes: rootJson.length,
    rootGzBytes: gz(rootJson),
    chunkMs: Math.round(elapsed),
  };
  console.log("manifest-chunks synthetic 10k:", JSON.stringify(report));
  expect(report.maxRows).toBeLessThanOrEqual(CHUNK_RULE.pages * CHUNK_RULE.maxRowsFactor);
  expect(report.pageChunks).toBeGreaterThan(40);
  expect(report.pageChunks).toBeLessThan(160);
});
