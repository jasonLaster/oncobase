import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { installWikiApiMocks } from "../fixtures";

type Box = number[];
type Hit = { page: number; words: Box[] };
type EvalPdf = { file: string; vault?: boolean; sha256?: string; cases: { query: string; hits: Hit[] }[] };
const truth: EvalPdf[] = JSON.parse(readFileSync(new URL("../pdf-search/truth.json", import.meta.url), "utf8"));

async function openPdf(page: Page, name: string, bytes: Buffer, initialPage?: number) {
  await installWikiApiMocks(page);
  await page.route("**/api/file?**", route => route.fulfill({ contentType: "application/pdf", body: bytes }));
  await page.goto(`/tools/pdf-viewer?path=${encodeURIComponent(`sources/${name}`)}${initialPage ? `#page=${initialPage}` : ""}`);
  await expect(page.getByRole("button", { name: "Find in PDF" })).toBeEnabled();
}

const area = ([x0, y0, x1, y1]: Box) => Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
const intersect = (a: Box, b: Box) => area([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
const cover = (target: Box, marks: Box[]) => Math.min(1, marks.reduce((sum, mark) => sum + intersect(target, mark), 0) / area(target));
const tightness = (mark: Box, targets: Box[]) => {
  const touching = targets.filter(target => intersect(mark, target) > 0);
  if (!touching.length) return 0;
  const bounds = [
    Math.min(...touching.map(target => target[0])), Math.min(...touching.map(target => target[1])),
    Math.max(...touching.map(target => target[2])), Math.max(...touching.map(target => target[3])),
  ];
  return cover(mark, [bounds]);
};

async function readHighlight(page: Page, number: number, index: number) {
  const active = page.locator(`[data-page="${number}"] [data-match="${index}"][data-active]`);
  await expect(active.first()).toBeVisible();
  await expect(active.first()).toBeInViewport({ ratio: 0.15 });
  return active.evaluateAll(marks => {
    const paper = marks[0].closest(".pdf-viewer-paper")!;
    const bounds = paper.getBoundingClientRect();
    const canvas = paper.querySelector("canvas")!;
    const context = canvas.getContext("2d")!;
    return marks.map(mark => {
      const rect = mark.getBoundingClientRect();
      const box = [(rect.left - bounds.left) / bounds.width, (rect.top - bounds.top) / bounds.height,
        (rect.right - bounds.left) / bounds.width, (rect.bottom - bounds.top) / bounds.height];
      const x = Math.max(0, Math.floor(box[0] * canvas.width));
      const y = Math.max(0, Math.floor(box[1] * canvas.height));
      const endX = Math.min(canvas.width, Math.ceil(box[2] * canvas.width));
      const endY = Math.min(canvas.height, Math.ceil(box[3] * canvas.height));
      const pixels = context.getImageData(x, y, Math.max(1, endX - x), Math.max(1, endY - y)).data;
      const paints = getComputedStyle(mark).backgroundColor === "rgba(255, 152, 39, 0.6)";
      const hasInk = pixels.some((channel, index) => index % 4 === 0 &&
        Math.min(channel, pixels[index + 1], pixels[index + 2]) < 215 && pixels[index + 3] > 0);
      return { box, paints, hasInk };
    });
  });
}

function checkHit(remaining: Hit[], actual: Awaited<ReturnType<typeof readHighlight>>, page: number, query: string, index: number) {
  const marks = actual.map(mark => mark.box);
  const candidates = remaining.map((hit, i) => ({
    i, page: hit.page,
    score: Math.min(...hit.words.map(word => cover(word, marks)), ...marks.map(mark => tightness(mark, hit.words))),
  })).filter(hit => hit.page === page).sort((a, b) => b.score - a.score);
  expect(candidates[0]?.score ?? 0, `${query}, match ${index + 1} on page ${page}\n${JSON.stringify(marks)}\nclosest: ${JSON.stringify(remaining[candidates[0]?.i])}`).toBeGreaterThan(0.45);
  expect(actual.every(mark => mark.paints && mark.hasInk), `highlight visibly covers ink for "${query}" on page ${page}`).toBe(true);
  remaining.splice(candidates[0].i, 1);
}

for (const suite of truth) {
  const scans = suite.file === "scanned.pdf";
  const vault = process.env.PDF_SEARCH_EVAL_VAULT;
  for (const width of suite.vault ? [1440] : [393, 1440, 1920]) {
    test(`find and align every hit in ${suite.file.split("/").at(-1)} at ${width}px`, async ({ page }, info) => {
      test.skip(Boolean(suite.vault && !vault), "Set PDF_SEARCH_EVAL_VAULT to run the existing Diana PDF cases");
      test.setTimeout(180_000);
      const path = suite.vault
        ? join(vault!, suite.file)
        : new URL(`../pdf-search/${suite.file}`, import.meta.url);
      const bytes = await readFile(path);
      if (suite.sha256) expect(createHash("sha256").update(bytes).digest("hex")).toBe(suite.sha256);
      await page.setViewportSize({ width, height: width === 393 ? 852 : 1000 });
      const ocrRequests: string[] = [];
      page.on("request", request => {
        if (request.url().includes("/pdf-assets/ocr/")) ocrRequests.push(request.url());
      });
      await openPdf(page, suite.file, bytes);
      await page.keyboard.press("Control+f");
      const search = page.getByRole("searchbox", { name: "Search PDF text" });
      await expect(search).toBeFocused();

      for (const [caseIndex, { query, hits }] of suite.cases.entries()) {
        const status = page.getByRole("search").locator(".pdf-find-count");
        await search.fill(query);
        await expect(status, query).toHaveText(`1 of ${hits.length}`, { timeout: 55_000 });
        const remaining = [...hits];
        for (let i = 0; i < hits.length; i++) {
          await expect(status).toHaveText(`${i + 1} of ${hits.length}`);
          const mark = page.locator(`[data-match="${i}"][data-active]`).first();
          await expect(mark).toBeVisible();
          const number = Number(await mark.locator("xpath=ancestor::*[@data-page]").getAttribute("data-page"));
          checkHit(remaining, await readHighlight(page, number, i), number, query, i);
          if (!suite.vault && caseIndex === 0 && i === 0) {
            await page.screenshot({ path: info.outputPath("find.png") });
          }
          if (i + 1 < hits.length) await search.press("Enter");
        }
        expect(remaining).toHaveLength(0);
      }
      if (scans) {
        expect(ocrRequests.length).toBeGreaterThan(0);
        for (const url of ocrRequests) expect(new URL(url).origin).toBe(new URL(page.url()).origin);
      } else {
        expect(ocrRequests).toEqual([]);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
}

test("scope, wraparound, search focus and highlighted text survive zoom and page navigation", async ({ page }, info) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const bytes = await readFile(new URL("../pdf-search/native.pdf", import.meta.url));
  await openPdf(page, "native.pdf", bytes, 2);
  const find = page.getByRole("button", { name: "Find in PDF" });
  await page.keyboard.press("Meta+f");
  const search = page.getByRole("searchbox", { name: "Search PDF text" });
  const count = page.getByRole("search").locator(".pdf-find-count");
  await expect(search).toBeFocused();
  await search.fill("amber beacon");
  await find.focus();
  await page.keyboard.press("Meta+f");
  await expect(search).toBeFocused();
  expect(await search.evaluate(input => (input as HTMLInputElement).selectionEnd)).toBe("amber beacon".length);
  await expect(count).toHaveText("1 of 4");
  await expect(page.getByLabel("Page number")).toHaveValue("2");
  await search.press("Shift+Enter");
  await expect(count).toHaveText("4 of 4");
  await expect(page.getByLabel("Page number")).toHaveValue("1");
  const scope = page.getByLabel("Search scope");
  await scope.selectOption("page");
  await expect(count).toHaveText("1 of 3");
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(count).toHaveText("1 of 1");
  const before = (await readHighlight(page, 2, 0)).map(hit => hit.box);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(async () => (await readHighlight(page, 2, 0)).map(hit => hit.box)
    .every((hit, i) => hit.every((value, axis) => Math.abs(value - before[i][axis]) < 0.01))).toBe(true);
  await page.screenshot({ path: info.outputPath("find-zoom.png") });
  await search.fill("nevertobefound");
  await expect(count).toHaveText("No matches");
  await expect(page.locator(".pdf-find-highlight")).toHaveCount(0);
  await search.press("Escape");
  await expect(find).toBeFocused();
  await expect(search).toBeHidden();
});
