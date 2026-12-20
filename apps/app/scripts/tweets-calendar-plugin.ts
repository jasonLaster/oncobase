import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const asset = "tweets/calendar.js";
const entry = fileURLToPath(new URL("../src/tweets/date-range.tsx", import.meta.url));

// The explorer is a standalone static page. Keep its optional picker out of the wiki entry.
export async function buildTweetsCalendar() {
  const result = await build({
    entryPoints: [entry], bundle: true, write: false, format: "esm", platform: "browser",
    jsx: "automatic", minify: true, target: "es2022", define: { "process.env.NODE_ENV": '"production"' },
  });
  return result.outputFiles[0]!.contents;
}

export function tweetsCalendarPlugin(): Plugin {
  return {
    name: "tweets-calendar",
    configureServer(server) {
      server.middlewares.use("/" + asset, async (_req, res, next) => {
        try {
          res.setHeader("Content-Type", "text/javascript");
          res.end(await buildTweetsCalendar());
        } catch (error) { next(error); }
      });
    },
    async generateBundle() {
      this.addWatchFile(entry);
      this.emitFile({ type: "asset", fileName: asset, source: await buildTweetsCalendar() });
    },
  };
}
