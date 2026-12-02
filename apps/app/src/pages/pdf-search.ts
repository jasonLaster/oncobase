import type { PDFDocumentProxy } from "pdfjs-dist";

export type PdfBox = { left: number; top: number; right: number; bottom: number };
type TextRun = { text: string; hasEOL?: boolean };
export type OcrRun = TextRun & { symbols: { text: string; box: PdfBox }[] };
type TextIndex = { text: string; starts: number[]; ends: number[] };
type IndexedPage = {
  runs: TextRun[];
  offsets: number[];
  index: TextIndex;
  joined: TextIndex | null;
  ocr?: OcrRun[];
};
type MatchPart = { run: number; from: number; to: number };
export type PdfMatch = { page: number; parts: MatchPart[]; boxes?: PdfBox[] };

const DASHES = /[\u2010-\u2015\u2212]/g;
const WORD_WRAP = /(?<=\p{L})[-\u00ad\u2010\u2011][ \t]*\n[ \t]*(?=\p{L})/gu;

function normalize(value: string) {
  return value.normalize("NFKD").toLowerCase()
    .replace(/(\p{Script=Latin})\p{M}+/gu, "$1")
    .replace(/[\u00ad\u200b\ufeff]/g, "").replace(/ς/g, "σ")
    .replace(DASHES, "-").replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
}

export function normalizePdfQuery(value: string) {
  return normalize(value).replace(/\s+/gu, " ").trim();
}

/** Keep source UTF-16 offsets for normalized characters, including ligature expansions. */
function indexText(raw: string, wraps: Map<number, number>, joinWords: boolean): TextIndex {
  const starts: number[] = [];
  const ends: number[] = [];
  let text = "";
  let skipUntil = 0;
  for (const match of raw.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) {
    const start = match.index!;
    if (start < skipUntil) continue;
    const wrapEnd = wraps.get(start);
    if (wrapEnd !== undefined) {
      skipUntil = wrapEnd;
      if (joinWords) continue;
    }
    for (const character of normalize(match[0]).split("")) {
      if (/\s/u.test(character)) {
        if (!text || text.endsWith(" ")) continue;
        text += " ";
      } else {
        text += character;
      }
      starts.push(start);
      ends.push(start + match[0].length);
    }
  }
  return { text, starts, ends };
}

export function indexPdfPage(runs: TextRun[], ocr?: OcrRun[]): IndexedPage {
  let raw = "";
  // EOL characters aid phrase matching, but are outside the drawable text runs.
  const offsets = runs.map(({ text, hasEOL }) => {
    const offset = raw.length;
    raw += text + (hasEOL ? "\n" : "");
    return offset;
  });
  const wraps = new Map(Array.from(raw.matchAll(WORD_WRAP), match => [match.index!, match.index! + match[0].length]));
  return { runs, offsets, index: indexText(raw, wraps, false), joined: wraps.size ? indexText(raw, wraps, true) : null, ocr };
}

function matchParts(page: IndexedPage, start: number, end: number) {
  const { offsets, runs } = page;
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (offsets[mid] <= start) low = mid + 1;
    else high = mid;
  }
  const parts: MatchPart[] = [];
  for (let run = Math.max(0, low - 1); run < runs.length && offsets[run] < end; run++) {
    const offset = offsets[run];
    const from = Math.max(0, start - offset);
    const to = Math.min(runs[run].text.length, end - offset);
    if (from < to && runs[run].text.slice(from, to).trim()) parts.push({ run, from, to });
  }
  return parts;
}

function ocrBox(run: OcrRun, from: number, to: number): PdfBox[] {
  let offset = 0;
  let box: PdfBox | undefined;
  for (const symbol of run.symbols) {
    const end = offset + symbol.text.length;
    if (offset >= to) break;
    if (end > from) {
      const next = symbol.box;
      box = box ? {
        left: Math.min(box.left, next.left), top: Math.min(box.top, next.top),
        right: Math.max(box.right, next.right), bottom: Math.max(box.bottom, next.bottom),
      } : next;
    }
    offset = end;
  }
  return box ? [box] : [];
}

export function findPdfMatches(page: IndexedPage, number: number, query: string): PdfMatch[] {
  if (!query) return [];
  const ranges = new Map<number, number>();
  for (const { text, starts, ends } of page.joined ? [page.index, page.joined] : [page.index]) {
    for (let at = text.indexOf(query); at !== -1; at = text.indexOf(query, at + query.length)) {
      const start = starts[at];
      const end = ends[at + query.length - 1];
      ranges.set(start, Math.max(ranges.get(start) ?? 0, end));
    }
  }
  return [...ranges].sort(([left], [right]) => left - right).flatMap(([start, end]) => {
    const parts = matchParts(page, start, end);
    if (!parts.length) return [];
    const { ocr } = page;
    return [{ page: number, parts, boxes: ocr && parts.flatMap(({ run, from, to }) => ocrBox(ocr[run], from, to)) }];
  });
}

/** Cache only for the lifetime of the authorized PDF. One OCR worker is shared across its pages. */
export function createPdfSearchIndex(pdf: PDFDocumentProxy, signal: AbortSignal) {
  const pages = new Map<number, Promise<IndexedPage>>();
  let ocr: Promise<Awaited<ReturnType<typeof import("./pdf-search-ocr")["createPdfOcr"]>>> | undefined;
  let queue = Promise.resolve();
  return (number: number) => {
    const cached = pages.get(number);
    if (cached) return cached;
    const indexed = queue.then(async () => {
      signal.throwIfAborted();
      const page = await pdf.getPage(number);
      const content = await page.getTextContent({ disableNormalization: true });
      const runs = content.items.flatMap(item => "str" in item ? [{ text: item.str, hasEOL: item.hasEOL }] : []);
      if (runs.some(run => /[\p{L}\p{N}\p{P}\p{S}]/u.test(run.text))) return indexPdfPage(runs);

      signal.throwIfAborted();
      ocr ??= import("./pdf-search-ocr").then(module => module.createPdfOcr(signal));
      const recognized = await (await ocr)(page, signal);
      return indexPdfPage(recognized, recognized);
    });
    queue = indexed.then(() => undefined, () => undefined);
    pages.set(number, indexed);
    return indexed;
  };
}
