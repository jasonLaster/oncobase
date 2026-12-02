import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import type { Plugin } from "vite";

/** PDF.js loads these codecs/fonts on demand, from our own origin. */
export function pdfAssetsPlugin(): Plugin {
  const files = pdfSupportAssetFiles();
  return {
    name: "pdf-viewer-assets",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const file = files.get(request.url?.split("?")[0] ?? "");
        if (!file) return next();
        const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".wasm") ? "application/wasm" : "application/octet-stream";
        response.setHeader("Content-Type", type);
        response.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [name, file] of files) this.emitFile({ type: "asset", fileName: name.slice(1), source: readFileSync(file) });
    },
  };
}

export function pdfSupportAssetFiles() {
  const root = path.dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"));
  const files = new Map<string, string>();
  for (const folder of ["cmaps", "standard_fonts", "wasm", "iccs"]) {
    for (const name of readdirSync(path.join(root, folder))) {
      if (!/\.(bcmap|pfb|ttf|wasm|icc)$/i.test(name)) continue;
      if (name === "quickjs-eval.wasm") continue;
      files.set(`/pdf-assets/${folder}/${name}`, path.join(root, folder, name));
    }
  }
  const require = createRequire(import.meta.url);
  const worker = require.resolve("tesseract.js/dist/worker.min.js");
  const core = createRequire(require.resolve("tesseract.js/package.json")).resolve("tesseract.js-core/tesseract-core-lstm.wasm.js");
  const language = require.resolve("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz");
  files.set("/pdf-assets/ocr/v1/worker.min.js", worker);
  files.set("/pdf-assets/ocr/v1/tesseract-core-lstm.wasm.js", core);
  files.set("/pdf-assets/ocr/v1/eng.traineddata.gz", language);
  return files;
}
