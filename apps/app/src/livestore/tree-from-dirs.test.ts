import { describe, expect, test } from "bun:test";
import { compactTreeFromDirs, dirRowsFor, patchDirRows } from "@oncobase/wiki-content/manifest-chunks";
import { assembleTreeFromDirs } from "./queries";

// queries.ts builds the sidebar tree without the chunk library (which would
// land on the store's eager path). It must match the library's own path:
// patch the dir rows with the overlay, then compactTreeFromDirs.
function viaLibrary(pages: string[], pdfs: string[], overlayPages: string[], overlayPdfs: string[]) {
  const rows = new Map(dirRowsFor(pages, pdfs).map(row => [row[0], row]));
  for (const [dir, row] of patchDirRows(dir => rows.get(dir), { addPages: overlayPages, addPdfs: overlayPdfs })) {
    if (row) rows.set(dir, row);
    else rows.delete(dir);
  }
  return compactTreeFromDirs(rows.values());
}

function random(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

const NAMES = ["a", "b", "Notes", "index", "z-last", "_hidden", "2024", "café"];

function randomPath(next: () => number) {
  const depth = 1 + Math.floor(next() * 3);
  return Array.from({ length: depth }, () => NAMES[Math.floor(next() * NAMES.length)]).join("/");
}

describe("assembleTreeFromDirs", () => {
  test("matches the chunk library on random sites with and without an overlay", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const next = random(seed);
      const pages = Array.from({ length: 30 }, () => randomPath(next));
      const pdfs = Array.from({ length: 5 }, () => `${randomPath(next)}.pdf`);
      const overlayPages = seed % 2 ? Array.from({ length: 4 }, () => randomPath(next)) : [];
      const overlayPdfs = seed % 3 ? [`${randomPath(next)}.pdf`, `${pdfs[0]}`] : [];
      const dirs = dirRowsFor(pages, pdfs);
      expect(assembleTreeFromDirs(dirs, overlayPages, overlayPdfs)).toEqual(viaLibrary(pages, pdfs, overlayPages, overlayPdfs));
    }
  });

  test("collapses empty path segments in overlay paths like the dir rows do", () => {
    const dirs = dirRowsFor(["a/b"], []);
    expect(assembleTreeFromDirs(dirs, ["a//b", "/c"], [])).toEqual(viaLibrary(["a/b"], [], ["a//b", "/c"], []));
  });
});
