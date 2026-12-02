#!/usr/bin/env bun
/**
 * DICOM scroll eval: how fast can a reader scroll a CT stack, per prefetch
 * strategy, on a production-shaped network?
 *
 *   bun scripts/dicom-scroll-eval.ts                         # default matrix, synthetic 568-slice CT
 *   bun scripts/dicom-scroll-eval.ts --strategies off,stack-8-ahead --runs 3
 *   bun scripts/dicom-scroll-eval.ts --dir ~/scans/lung      # real .dcm files (never commit them)
 *   bun scripts/dicom-scroll-eval.ts --mbps 25 --rtt 60      # a slower home connection
 *
 * It drives the real viewer (/tools/dicom-viewer, Cornerstone, decode
 * workers) in Chromium against a Vite dev server, and answers every /api/*
 * request itself, so no backend or patient data is needed. DICOM file
 * responses are delayed by a network model:
 *
 *   - per-request server time drawn from a lognormal fitted to production
 *     /api/dicom/file spans (Axiom, 30 days: p50 156 ms, p90 218 ms), plus a
 *     client round trip (--rtt, default 40 ms);
 *   - one shared link (--mbps, default 100) that transfers responses in turn,
 *     charging --wire-kb per synthetic slice (default 254 KB, the production
 *     chest CT's JPEG-lossless average) or the real size with --dir.
 *
 * Scenarios (fresh browser context each, so nothing is cached):
 *   preload   open the stack and wait: time to first image, time until the whole stack is cached
 *   sweep     open, look for 1 s, wheel from the middle slice to the end at 20/s, then back up 150 at 40/s
 *   top-down  open, look for 1 s, jump to image 1, then wheel forward 300 slices at 20/s
 *
 * Metrics come from the viewer's own recorder (viewer-metrics.ts), the same
 * numbers production telemetry reports: `instant` = slice already decoded when
 * asked for; `skipped` = slices scrolled past before they ever rendered (the
 * reader never saw them); waits are intent to render.
 *
 * Requests use Playwright interception, which bypasses the browser HTTP cache,
 * so the ?v= immutable-cache win on revisits is covered by the server tests
 * and production telemetry (dicom.http_cache_hits), not here.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type Page, type Route } from "@playwright/test";
import dicomParser from "dicom-parser";
import { syntheticDicom } from "../e2e/journeys/imaging-helpers";
import {
  DEFAULT_DICOM_PREFETCH_PRESET,
  DICOM_PREFETCH_PRESET_NAMES,
  isDicomPrefetchPresetName,
} from "../../../packages/diagnostics/src/dicom/stack-prefetch";
import { percentile, type DicomViewerPerformanceSummary } from "../../../packages/diagnostics/src/dicom/viewer-metrics";

const SCENARIOS = ["preload", "sweep", "top-down"] as const;
type Scenario = (typeof SCENARIOS)[number];

const argv = process.argv.slice(2);
const option = (name: string, fallback?: string) => {
  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`--${name} needs a value`);
  return value;
};
const number = (name: string, fallback: number) => {
  const value = Number(option(name, String(fallback)));
  if (!Number.isFinite(value) || value < 0) throw new Error(`--${name} must be a non-negative number`);
  return value;
};
if (argv.includes("--help")) {
  console.log(readFileSync(import.meta.filename, "utf8").split("*/")[0]);
  process.exit(0);
}

const strategies = (option("strategies", "off,neighbors-2,window-16,stack-4,stack-8,stack-16,stack-8-ahead") ?? "")
  .split(",").map((value) => value.trim()).filter(Boolean);
for (const strategy of strategies) {
  if (!isDicomPrefetchPresetName(strategy)) throw new Error(`Unknown strategy ${strategy}; one of ${DICOM_PREFETCH_PRESET_NAMES.join(", ")}`);
}
const scenarios = (option("scenarios", SCENARIOS.join(",")) ?? "").split(",").map((value) => value.trim()) as Scenario[];
for (const scenario of scenarios) if (!SCENARIOS.includes(scenario)) throw new Error(`Unknown scenario ${scenario}`);
const runs = Math.max(1, Math.floor(number("runs", 1)));
const rttMs = number("rtt", 40);
const mbps = number("mbps", 100);
const serverP50 = number("server-p50", 156);
const serverP90 = number("server-p90", 218);
const wireKb = number("wire-kb", 254);
const size = Math.floor(number("size", 512));
const dir = option("dir");
const outFile = option("out", path.join(process.cwd(), ".local-stack", "dicom-scroll-eval.json"))!;
const seed = Math.floor(number("seed", 7));

// ---- stack ----------------------------------------------------------------

type Slice = { path: string; body: () => Buffer; wireBytes: number };
const SERIES_KEY = "1.2.826.0.1.3680043.8.498.9001";
const DIRECTORY = "eval/ct-chest/dicoms";

function syntheticSlices(count: number): Slice[] {
  const cache = new Map<number, Buffer>();
  return Array.from({ length: count }, (_, index) => ({
    path: `${DIRECTORY}/IMG${String(index + 1).padStart(5, "0")}.dcm`,
    wireBytes: wireKb * 1000,
    body: () => {
      let buffer = cache.get(index);
      if (!buffer) {
        buffer = syntheticDicom({ rows: size, columns: size, instance: index + 1, z: (index + 1) * 0.625, spacing: 0.7 }, SERIES_KEY);
        cache.set(index, buffer);
      }
      return buffer;
    },
  }));
}

function directorySlices(root: string): Slice[] {
  const files = readdirSync(root).filter((name) => /\.(dcm|dicom|ima)$/i.test(name)).map((name) => path.join(root, name));
  const withPosition = files.map((file) => {
    const bytes = readFileSync(file);
    let z = Number.NaN;
    try {
      const dataSet = dicomParser.parseDicom(new Uint8Array(bytes), { untilTag: "x7fe00010" });
      z = Number(dataSet.string("x00200032")?.split("\\")[2]);
    } catch { /* Unsortable files keep name order. */ }
    return { file, z, bytes };
  });
  withPosition.sort((a, b) => (Number.isFinite(a.z) && Number.isFinite(b.z) ? a.z - b.z : a.file.localeCompare(b.file)));
  return withPosition.map(({ file, bytes }, index) => ({
    path: `${DIRECTORY}/${String(index + 1).padStart(5, "0")}-${path.basename(file)}`,
    wireBytes: bytes.length,
    body: () => bytes,
  }));
}

const slices = dir ? directorySlices(dir.replace(/^~/, os.homedir())) : syntheticSlices(Math.floor(number("slices", 568)));
if (!slices.length) throw new Error("No DICOM slices to serve");
const byPath = new Map(slices.map((slice, index) => [slice.path, { slice, index }]));

// ---- network model --------------------------------------------------------

function random(seedValue: number) {
  let state = seedValue >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Lognormal with the given median and 90th percentile. */
function serverDelaySampler(next: () => number) {
  const mu = Math.log(serverP50);
  const sigma = Math.log(serverP90 / serverP50) / 1.2815515655;
  return () => {
    const u = Math.max(1e-9, next());
    const v = next();
    const normal = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    return Math.exp(mu + sigma * normal);
  };
}

interface NetworkStats {
  requests: number;
  wireBytes: number;
  uniqueSlices: Set<number>;
  duplicates: number;
}

async function installNetwork(page: Page, runSeed: number): Promise<NetworkStats> {
  const next = random(runSeed);
  const serverDelay = serverDelaySampler(next);
  const bytesPerMs = (mbps * 1e6) / 8 / 1000;
  let linkFreeAt = 0;
  const stats: NetworkStats = { requests: 0, wireBytes: 0, uniqueSlices: new Set(), duplicates: 0 };

  const images = slices.map((slice, index) => ({
    id: `eval-${index + 1}`,
    fileName: path.basename(slice.path),
    relativePath: slice.path,
    byteLength: slice.wireBytes,
    modifiedAt: "2026-07-27T00:00:00.000Z",
    imageId: `/api/dicom/file?path=${encodeURIComponent(slice.path)}`,
    instanceNumber: index + 1,
    imagePosition: (index + 1) * 0.625,
    rows: size,
    columns: size,
    pixelSpacing: [0.7, 0.7],
  }));

  await page.route("**/api/**", async (route: Route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/dicom/file": {
        const hit = byPath.get(url.searchParams.get("path") ?? "");
        if (!hit) return route.fulfill({ status: 404, json: { error: "DICOM file not found" } });
        stats.requests++;
        stats.wireBytes += hit.slice.wireBytes;
        if (stats.uniqueSlices.has(hit.index)) stats.duplicates++;
        stats.uniqueSlices.add(hit.index);
        const now = performance.now();
        const ready = now + rttMs + serverDelay();
        const start = Math.max(ready, linkFreeAt);
        linkFreeAt = start + hit.slice.wireBytes / bytesPerMs;
        await Bun.sleep(Math.max(0, linkFreeAt - now));
        return route.fulfill({ status: 200, contentType: "application/dicom", body: hit.slice.body() }).catch(() => {});
      }
      case "/api/dicom/studies":
        return route.fulfill({ json: { root: "synthetic", rootsTried: ["synthetic"], series: [{
          id: SERIES_KEY, seriesKey: SERIES_KEY, label: `2026-07-27 · CT · Eval chest · Series 4`, root: "synthetic",
          directory: DIRECTORY, relativeDirectory: DIRECTORY, modality: "CT", studyDescription: "CT CHEST", seriesDescription: "Eval chest",
          studyDate: "2026-07-27", seriesNumber: 4, imageCount: images.length, images: [],
        }] } });
      case "/api/dicom/series":
        return route.fulfill({ json: { images } });
      case "/api/dicom/annotations":
        return route.fulfill({ json: { images: [] } });
      case "/api/diagnostic-studies":
        return route.fulfill({ json: { studies: [] } });
      default:
        return route.fulfill({ status: 204, body: "" });
    }
  });
  return stats;
}

// ---- dev server -----------------------------------------------------------

async function freePort() {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}

async function startDevServer(): Promise<{ base: string; child: ChildProcess | null }> {
  const base = option("base");
  if (base) return { base, child: null };
  const port = await freePort();
  const child = spawn("bunx", ["vite", "--port", String(port), "--strictPort", "--host", "127.0.0.1"], {
    cwd: path.join(import.meta.dirname, ".."),
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, BROWSER: "none" },
  });
  const url = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(`${url}/tools/dicom-viewer`)).ok) return { base: url, child };
    } catch { /* Not up yet. */ }
    await Bun.sleep(500);
  }
  child.kill();
  throw new Error("Vite dev server did not start");
}

// ---- scenarios ------------------------------------------------------------

type Metrics = DicomViewerPerformanceSummary;
const readMetrics = (page: Page) => page.evaluate(() => window.__oncobaseDicomViewerMetrics?.() ?? null);

async function openViewer(page: Page, base: string, strategy: string) {
  await page.goto(`${base}/tools/dicom-viewer?seriesId=${SERIES_KEY}&dicomPrefetch=${strategy}`, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => (window.__oncobaseDicomViewerMetrics?.()?.firstImageMs ?? null) !== null, undefined, { timeout: 60_000 });
}

/**
 * Dispatch `count` wheel ticks over the viewport at `rate` per second, paced in
 * the page, moving `step` slices each. The viewer maps wheel-down (positive
 * deltaY) to the previous image index, so a forward step is a negative delta.
 */
async function wheel(page: Page, count: number, rate: number, step: 1 | -1) {
  const direction = -step;
  await page.evaluate(async ({ count, rate, direction }) => {
    const element = document.querySelector<HTMLElement>('[data-test-id="dicom-cornerstone-viewport"]');
    if (!element) throw new Error("viewport missing");
    const box = element.getBoundingClientRect();
    const interval = 1000 / rate;
    const startedAt = performance.now();
    for (let tick = 0; tick < count; tick++) {
      const due = startedAt + tick * interval;
      while (performance.now() < due) await new Promise((resolve) => setTimeout(resolve, Math.max(0, due - performance.now() - 1)));
      element.dispatchEvent(new WheelEvent("wheel", {
        deltaY: direction * 100, deltaMode: 0, bubbles: true, cancelable: true,
        clientX: box.x + box.width / 2, clientY: box.y + box.height / 2,
      }));
    }
  }, { count, rate, direction });
  // Let the last requested slice render or be counted as skipped.
  await page.waitForTimeout(250);
}

/** Fail loudly if a scroll did not end where it was aimed (a dead wheel reads as a perfect score). */
async function waitForSlice(page: Page, imageNumber: number, tolerance = 0) {
  await page.waitForFunction(
    ({ expected, tolerance }) => {
      const shown = Number.parseInt(document.querySelector('[data-test-id="dicom-slice-counter"]')?.textContent ?? "", 10);
      return Math.abs(shown - expected) <= tolerance;
    },
    { expected: imageNumber, tolerance },
    { timeout: 30_000 },
  ).catch(async () => {
    const shown = await page.locator('[data-test-id="dicom-slice-counter"]').textContent().catch(() => null);
    throw new Error(`expected image ${imageNumber}, viewer shows ${shown}`);
  });
}

async function runScenario(browser: Browser, base: string, strategy: string, scenario: Scenario, run: number) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const network = await installNetwork(page, seed * 1000 + run);
  const startedAt = performance.now();
  try {
    await openViewer(page, base, strategy);
    // A dev-server reload mid-run (Vite HMR after an edit) refetches the whole
    // stack and resets the metrics; refuse to report such a run.
    let reloaded = false;
    page.on("load", () => { reloaded = true; });
    const middle = Math.floor(slices.length / 2);
    if (scenario === "preload") {
      // Only whole-stack plans ever finish; the others are measured for first image alone.
      if (strategy.startsWith("stack-")) {
        await page.waitForFunction(() => (window.__oncobaseDicomViewerMetrics?.()?.fullyCachedMs ?? null) !== null, undefined, { timeout: 180_000 });
      } else {
        await page.waitForTimeout(2000);
      }
    } else if (scenario === "sweep") {
      await page.waitForTimeout(1000);
      await wheel(page, slices.length - 1 - middle, 20, 1);
      // A synthetic wheel tick is occasionally coalesced; allow two.
      await waitForSlice(page, slices.length, 2);
      await wheel(page, Math.min(150, slices.length - 1), 40, -1);
    } else {
      await page.waitForTimeout(1000);
      const slider = page.getByRole("slider").first();
      await slider.focus();
      await page.keyboard.press("Home");
      await waitForSlice(page, 1);
      await wheel(page, Math.min(300, slices.length - 1), 20, 1);
      await waitForSlice(page, Math.min(300, slices.length - 1) + 1, 2);
    }
    const metrics = await readMetrics(page);
    if (!metrics) throw new Error("viewer metrics unavailable");
    if (reloaded || network.duplicates > 0) throw new Error(`run invalid: page reloaded=${reloaded}, duplicate requests=${network.duplicates}`);
    return { metrics, network: { requests: network.requests, wireBytes: network.wireBytes, uniqueSlices: network.uniqueSlices.size, duplicates: network.duplicates }, wallMs: performance.now() - startedAt };
  } finally {
    await context.close();
  }
}

// ---- report ---------------------------------------------------------------

type Row = { strategy: string; scenario: Scenario; runs: Array<Awaited<ReturnType<typeof runScenario>>> };
const median = (values: number[]) => percentile(values, 0.5);
const fmtMs = (value: number | null) => (value === null ? "—" : value >= 10_000 ? `${(value / 1000).toFixed(1)} s` : `${Math.round(value)} ms`);
const pct = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : "—");

function summarize(row: Row) {
  const pick = (read: (metrics: Metrics) => number | null) => {
    const values = row.runs.map((run) => read(run.metrics)).filter((value): value is number => value !== null);
    return values.length === row.runs.length ? median(values) : null;
  };
  return {
    strategy: row.strategy,
    scenario: row.scenario,
    firstImageMs: pick((m) => m.firstImageMs),
    fullyCachedMs: pick((m) => m.fullyCachedMs),
    intents: pick((m) => m.intents) ?? 0,
    instant: pick((m) => m.instant) ?? 0,
    skipped: pick((m) => m.skipped) ?? 0,
    stalls: pick((m) => m.stalls) ?? 0,
    waitP50Ms: pick((m) => m.waitP50Ms) ?? 0,
    waitP95Ms: pick((m) => m.waitP95Ms) ?? 0,
    waitMaxMs: pick((m) => m.waitMaxMs) ?? 0,
    totalWaitMs: pick((m) => m.totalWaitMs) ?? 0,
    wireMB: median(row.runs.map((run) => run.network.wireBytes / 1e6)),
    duplicates: median(row.runs.map((run) => run.network.duplicates)),
  };
}

function markdown(rows: ReturnType<typeof summarize>[]) {
  const stackMB = slices.reduce((total, slice) => total + slice.wireBytes, 0) / 1e6;
  const lines = [
    `DICOM scroll eval: ${slices.length} slices (${stackMB.toFixed(0)} MB on the wire${dir ? ", real files" : ", synthetic"}), server p50 ${serverP50} / p90 ${serverP90} ms + ${rttMs} ms RTT, ${mbps} Mbps, ${runs} run(s), medians. Default preset: ${DEFAULT_DICOM_PREFETCH_PRESET}.`,
    "",
  ];
  for (const scenario of scenarios) {
    const scoped = rows.filter((row) => row.scenario === scenario);
    if (!scoped.length) continue;
    lines.push(`### ${scenario}`, "");
    if (scenario === "preload") {
      lines.push("| strategy | first image | whole stack cached | MB fetched |", "|---|---:|---:|---:|");
      for (const row of scoped) lines.push(`| ${row.strategy} | ${fmtMs(row.firstImageMs)} | ${fmtMs(row.fullyCachedMs)} | ${row.wireMB.toFixed(0)} |`);
    } else {
      lines.push("| strategy | ready when asked | never shown | stalls >100 ms | wait p50 | wait p95 | wait max | total wait | MB fetched |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|");
      for (const row of scoped) {
        lines.push(`| ${row.strategy} | ${pct(row.instant, row.intents)} | ${pct(row.skipped, row.intents)} | ${row.stalls} | ${fmtMs(row.waitP50Ms)} | ${fmtMs(row.waitP95Ms)} | ${fmtMs(row.waitMaxMs)} | ${fmtMs(row.totalWaitMs)} | ${row.wireMB.toFixed(0)} |`);
      }
    }
    lines.push("");
  }
  return lines.join("\n");
}

// ---- main -----------------------------------------------------------------

const { base, child } = await startDevServer();
// Headless Chromium otherwise renders WebGL in software, which cannot draw a
// 512² slice every 25 ms and shows up as "never shown" slices that a real GPU
// would have drawn. Use the hardware GL backend where the platform has one.
const gpuArgs = process.platform === "darwin" ? ["--use-angle=metal", "--ignore-gpu-blocklist"] : ["--use-angle=default", "--ignore-gpu-blocklist"];
const browser = await chromium.launch({ headless: process.env.HEADED !== "1", args: gpuArgs });
const rows: Row[] = [];
try {
  // Warm Vite's module graph so the first measured run is not a cold compile.
  {
    const context = await browser.newContext();
    const page = await context.newPage();
    await installNetwork(page, 1);
    await openViewer(page, base, "off");
    await context.close();
  }
  for (const scenario of scenarios) {
    for (const strategy of strategies) {
      const row: Row = { strategy, scenario, runs: [] };
      for (let run = 0; run < runs; run++) {
        const result = await runScenario(browser, base, strategy, scenario, run).catch((error: unknown) => {
          console.error(`[dicom-eval] ${scenario} ${strategy} run ${run + 1} failed, retrying once: ${error instanceof Error ? error.message : error}`);
          return runScenario(browser, base, strategy, scenario, run);
        });
        row.runs.push(result);
        const m = result.metrics;
        console.error(`[dicom-eval] ${scenario} ${strategy} run ${run + 1}: first ${fmtMs(m.firstImageMs)}, instant ${m.instant}/${m.intents}, skipped ${m.skipped}, p95 ${fmtMs(m.waitP95Ms)}, cached-all ${fmtMs(m.fullyCachedMs)}, ${(result.network.wireBytes / 1e6).toFixed(0)} MB`);
      }
      rows.push(row);
    }
  }
} finally {
  await browser.close();
  child?.kill();
}

const summary = rows.map(summarize);
mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, JSON.stringify({
  config: { slices: slices.length, dir: Boolean(dir), rttMs, mbps, serverP50, serverP90, wireKb, size, runs, seed },
  summary,
  runs: rows,
}, null, 2));
console.log(markdown(summary));
console.error(`[dicom-eval] wrote ${outFile}`);
// Bun keeps the process alive on lingering Playwright handles.
process.exit(0);
