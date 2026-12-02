import type { PDFPageProxy } from "pdfjs-dist";
import { createWorker, OEM, PSM, type Worker } from "tesseract.js";
import type { OcrRun, PdfBox } from "./pdf-search";

const OCR_ASSETS = "/pdf-assets/ocr/v1";
const MAX_EDGE = 2700;

export async function createPdfOcr(signal: AbortSignal) {
  signal.throwIfAborted();
  let worker: Worker | undefined;
  let disposed = false;
  const stop = () => {
    disposed = true;
    void worker?.terminate();
    worker = undefined;
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    // Worker, engine and language data are served by our origin. Page images stay on-device.
    const initialized = createWorker("eng", OEM.LSTM_ONLY, {
      workerPath: `${OCR_ASSETS}/worker.min.js`, workerBlobURL: false,
      corePath: `${OCR_ASSETS}/tesseract-core-lstm.wasm.js`, langPath: OCR_ASSETS,
      errorHandler: () => { /* failures are handled by the job promise below */ },
    });
    void initialized.then(value => {
      if (disposed) void value.terminate();
      else worker = value;
    }, () => undefined);
    await deadline(initialized, 30_000, signal);
    await deadline(worker!.setParameters({ tessedit_pageseg_mode: PSM.AUTO }), 10_000, signal);
  } catch (error) {
    stop();
    signal.removeEventListener("abort", stop);
    throw error;
  }

  return async (page: PDFPageProxy, signal: AbortSignal): Promise<OcrRun[]> => {
    signal.throwIfAborted();
    if (!worker) throw new Error("PDF OCR is unavailable");
    const { width, height } = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, MAX_EDGE / Math.max(width, height)) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const rendering = page.render({ canvas, viewport, background: "white" });
    const cancel = () => rendering.cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await rendering.promise;
      const { data } = await deadline(worker.recognize(canvas, {}, { blocks: true, text: false }), 30_000, signal);
      const normalizeBox = ({ x0, y0, x1, y1 }: { x0: number; y0: number; x1: number; y1: number }): PdfBox => ({
        left: x0 / viewport.width, top: y0 / viewport.height, right: x1 / viewport.width, bottom: y1 / viewport.height,
      });
      const runs: OcrRun[] = [];
      for (const block of data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
          for (const line of paragraph.lines) {
            line.words.forEach((word, index) => {
              const symbols = word.symbols.map(symbol => ({ text: symbol.text, box: normalizeBox(symbol.bbox) }));
              if (!symbols.length) symbols.push({ text: word.text, box: normalizeBox(word.bbox) });
              const hasEOL = index === line.words.length - 1;
              runs.push({ text: symbols.map(symbol => symbol.text).join("") + (hasEOL ? "" : " "), hasEOL, symbols });
            });
          }
        }
      }
      return runs;
    } catch (error) {
      // A timed-out job can still be running. Terminate before another page uses the worker.
      if (error instanceof OcrTimeout) stop();
      throw error;
    } finally {
      signal.removeEventListener("abort", cancel);
      canvas.width = canvas.height = 0;
    }
  };
}

class OcrTimeout extends Error {}

function deadline<T>(promise: Promise<T>, ms: number, signal: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  let abort: () => void;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => reject(new OcrTimeout("PDF OCR timed out")), ms);
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    promise.then(resolve, reject);
  }).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  });
}
