import type { TextLayer } from "pdfjs-dist";
import type { PdfMatch } from "./pdf-search";

export type NumberedPdfMatch = PdfMatch & { id: number };

function marker(id: number, activeId: number | undefined) {
  const element = document.createElement("mark");
  element.className = "pdf-find-highlight";
  element.dataset.match = String(id);
  if (id === activeId) element.dataset.active = "";
  return element;
}

/** Native marks inherit PDF.js's glyph sizing and transform. OCR marks use normalized page coordinates. */
export function paintPdfHighlights(
  layer: TextLayer, overlay: HTMLDivElement, matches: NumberedPdfMatch[], activeId: number | undefined,
) {
  // Restore only spans previously changed by find, leaving the selectable text layer intact.
  for (const span of new Set(Array.from(overlay.parentElement!.querySelectorAll(".textLayer .pdf-find-highlight"),
    mark => mark.parentElement!))) {
    span.textContent = span.textContent;
  }
  overlay.replaceChildren();

  const runs = new Map<number, { from: number; to: number; id: number }[]>();
  for (const match of matches) {
    if (match.boxes) {
      for (const { left, top, right, bottom } of match.boxes) {
        const mark = marker(match.id, activeId);
        Object.assign(mark.style, { left: `${left * 100}%`, top: `${top * 100}%`, width: `${(right - left) * 100}%`, height: `${(bottom - top) * 100}%` });
        overlay.append(mark);
      }
    } else {
      for (const { run, from, to } of match.parts) {
        const parts = runs.get(run) ?? [];
        if (!runs.has(run)) runs.set(run, parts);
        parts.push({ from, to, id: match.id });
      }
    }
  }

  for (const [run, parts] of runs) {
    const span = layer.textDivs[run];
    const text = layer.textContentItemsStr[run];
    if (!span?.isConnected) continue;
    const fragment = document.createDocumentFragment();
    let end = 0;
    for (const { from, to, id } of parts) {
      if (end >= to) continue;
      if (end < from) fragment.append(text.slice(end, from));
      const mark = marker(id, activeId);
      mark.textContent = text.slice(Math.max(end, from), to);
      fragment.append(mark);
      end = to;
    }
    fragment.append(text.slice(end));
    span.replaceChildren(fragment);
  }
}
