import { useEffect, useMemo, useState } from "react";
import { findPdfMatches, normalizePdfQuery, type createPdfSearchIndex, type PdfMatch } from "./pdf-search";

const EMPTY_MATCHES: PdfMatch[] = [];
type SearchIndex = ReturnType<typeof createPdfSearchIndex>;
type IndexedScope = {
  index: SearchIndex;
  onlyPage: number | null;
  pages: [number, Awaited<ReturnType<SearchIndex>>][];
  failed: number;
};

export function usePdfFind(index: SearchIndex | null, numPages: number, value: string, onlyPage: number | null) {
  const query = normalizePdfQuery(value);
  const enabled = Boolean(query);
  const [result, setResult] = useState<IndexedScope | null>(null);

  useEffect(() => {
    if (!index || !enabled) return;
    let current = true;
    const pages: IndexedScope["pages"] = [];
    const total = onlyPage ? 1 : numPages;
    let failed = 0;
    void (async () => {
      for (let offset = 0; offset < total && current; offset++) {
        const number = onlyPage ?? offset + 1;
        try {
          pages.push([number, await index(number)]);
        } catch {
          failed++;
        }
      }
      if (current) setResult({ index, onlyPage, pages, failed });
    })();
    return () => { current = false; };
  }, [enabled, index, numPages, onlyPage]);

  const indexed = enabled && result?.index === index && result.onlyPage === onlyPage ? result : null;
  const matches = useMemo(() => indexed
    ? indexed.pages.flatMap(([number, page]) => findPdfMatches(page, number, query))
    : EMPTY_MATCHES, [indexed, query]);
  return { matches, pending: enabled && !indexed, failed: indexed?.failed ?? 0 };
}
