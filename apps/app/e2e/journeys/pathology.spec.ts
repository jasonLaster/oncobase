import { expect, test, type Page } from "@playwright/test";
import { keepAllResourceTimings } from "./helpers";
import type { PathologyRegion, PathologySlide } from "@oncobase/diagnostics/pathology/model";
import { pathologyReviews } from "@oncobase/diagnostics/pathology/reviews";
import { mapPoint } from "@oncobase/diagnostics/pathology/review";

const slides: PathologySlide[] = ["a", "b"].map((letter, index) => ({
  slideId: `he-${letter.repeat(20)}`, label: `Synthetic slide ${index + 1}`, accession: `FIXTURE-${index + 1}`, stain: "H&E",
  sourceFileName: `synthetic-${index + 1}.svs`, sourceUri: `s3://fixture/slide-${index + 1}.svs`, sourceBytes: 100,
  sourceSha256: letter.repeat(64), width: 20000, height: 10000, tileSize: 1024, overlap: 1, maxLevel: 15, tileCount: 400,
  mppX: .25, mppY: .25, objectivePower: 40, scanner: "Synthetic scanner", scanDate: "07/09/2026", colorProfile: "sRGB",
}));

async function fixture(page: Page, collection = slides) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 1026; canvas.height = 1026;
    const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#fffaf7"; ctx.fillRect(0, 0, 1026, 1026);
    for (let i = 0; i < 28; i++) {
      const x = 60 + (i * 149) % 880, y = 70 + (i * 227) % 880;
      ctx.fillStyle = "#df94b1"; ctx.beginPath(); ctx.ellipse(x, y, 72, 34, i, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = "#865b9e"; ctx.beginPath(); ctx.arc(x, y, 11, 0, Math.PI * 2); ctx.fill();
    }
    return canvas.toDataURL("image/png").split(",")[1];
  });
  const image = Buffer.from(png, "base64");
  const notes = new Map<string, { regions: PathologyRegion[]; version: number }>();
  const behavior = { conflict: false, saveFailure: false, tilesFailure: false, saveBarrier: null as Promise<void> | null };
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.pathname === "/api/pathology/slides") return route.fulfill({ json: { slides: collection } });
    const slideId = url.pathname.split("/")[4];
    if (url.pathname.endsWith("/regions")) {
      const current = notes.get(slideId) ?? { regions: [], version: 0 };
      if (request.method() === "GET") return route.fulfill({ json: current });
      if (behavior.saveBarrier) await behavior.saveBarrier;
      if (behavior.saveFailure) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
      if (behavior.conflict) return route.fulfill({ status: 409, json: { conflict: true, version: current.version + 1 } });
      const body = request.postDataJSON();
      expect(body.sourceSha256).toBe(collection.find(s => s.slideId === slideId)?.sourceSha256);
      expect(body.expectedVersion).toBe(current.version);
      notes.set(slideId, { regions: body.regions, version: current.version + 1 });
      return route.fulfill({ json: { conflict: false, version: current.version + 1 } });
    }
    if (url.pathname.includes("/tiles/") || url.pathname.endsWith("/thumbnail")) {
      if (behavior.tilesFailure) return route.fulfill({ status: 503, json: { error: "Tile unavailable" } });
      return route.fulfill({ status: 200, contentType: "image/png", body: image });
    }
    return route.fulfill({ status: 404, json: { error: "Unexpected API dependency" } });
  });
  return { notes, behavior };
}

async function open(page: Page) {
  await page.goto(`/tools/pathology-viewer?slide=${slides[0].slideId}`);
  await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-render-status", "ready");
}

async function draw(page: Page, label = "Draw region") {
  await page.getByRole("button", { name: label, exact: true }).click();
  const box = await page.getByTestId("pathology-canvas").first().boundingBox();
  if (!box) throw new Error("Missing canvas");
  await page.mouse.move(box.x + box.width * .4, box.y + box.height * .45);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .6, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByLabel("Region label", { exact: true })).toBeVisible();
}

// Pathology viewer journeys. Slides, tiles and notes are served by route mocks
// (no wiki database, no real slides), so this needs only the app, not the local stack.

test("opens independently of the wiki database, supports calibrated magnification and rotation, and keeps measurements calibrated through rotate and pan", async ({ page }) => {
  await keepAllResourceTimings(page);
  const state = await fixture(page); await open(page);
  const failures: string[] = []; page.on("pageerror", e => failures.push(e.message));
  await expect(page.getByRole("heading", { name: "Pathology slides" })).toBeVisible();
  await expect(page.getByTestId("pathology-slide-card")).toHaveCount(2);
  await page.getByRole("button", { name: "20× magnification", exact: true }).click();
  await expect(page.getByTestId("pathology-magnification")).toHaveText("20.0×");
  await expect(page.getByTestId("pathology-scalebar")).toBeVisible();
  await page.getByRole("button", { name: "Rotate 90 degrees", exact: true }).click();
  await page.getByRole("button", { name: "Copy current view link" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("rotation")).toBe("90.000000");
  await page.getByRole("button", { name: "Fit tissue", exact: true }).click();
  const resources = await page.evaluate(() => performance.getEntriesByType("resource").map(r => r.name));
  expect(resources.some(name => /livestore\/schema|@livestore_livestore/.test(name))).toBe(false);

  await draw(page, "Measure");
  await expect(page.locator(".pathology-region-list small")).toContainText(/µm|mm/);
  await page.getByTestId("pathology-save-notes").click();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  const before = state.notes.get(slides[0].slideId)?.regions[0];
  await page.getByRole("button", { name: "Rotate 90 degrees", exact: true }).click();
  await page.getByTestId("pathology-canvas").focus(); await page.keyboard.press("ArrowRight");
  expect(state.notes.get(slides[0].slideId)?.regions[0]).toEqual(before);
  expect(before?.kind).toBe("ruler");
  expect(failures).toEqual([]);
});

const octoberStains = [...Array(9).fill("H&E"), ...Array(5).fill("PanKera"), "ER", "PR", "HER2", "MIB1", "p63"] as string[];
const dateCatalog = [...octoberStains, "H&E", "H&E"].map((stain, i) => ({
  ...slides[0], stain, slideId: `he-${(i + 1).toString(16).padStart(20, "0")}`,
  label: `Synthetic ${stain} ${String(i + 1).padStart(2, "0")}`, sourceSha256: (i + 1).toString(16).padStart(64, "0"),
  scanDate: i < 19 ? "10/13/2026" : "07/09/2026",
}));

test("October stain tabs browse all nineteen slides while July stays separate", async ({ page }) => {
  await fixture(page, dateCatalog);
  for (const width of [1440, 393]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto("/tools/pathology-viewer?collection=2026-10-13");
    await expect(page.getByRole("tab")).toHaveCount(7);
    await expect(page.getByRole("tab", { name: "H&E (9)", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByLabel("Select slide", { exact: true })).toHaveCount(0);
    await expect(page.getByTestId("pathology-slide-card")).toHaveCount(9);
    const tabsBefore = await page.getByRole("tablist", { name: "Stains" }).boundingBox();
    await page.getByTestId("pathology-slide-card").last().click();
    await expect(page.getByRole("button", { name: "Next slide", exact: true })).toBeDisabled();
    const tabsAfter = await page.getByRole("tablist", { name: "Stains" }).boundingBox();
    expect(Math.abs(tabsAfter!.y - tabsBefore!.y)).toBeLessThanOrEqual(1);
    await page.getByRole("button", { name: "Previous slide", exact: true }).click();
    await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-slide-id", dateCatalog[7].slideId);
    await page.getByRole("tab", { name: "PanKera (5)", exact: true }).click();
    await expect(page.getByTestId("pathology-slide-card")).toHaveCount(5);
    await page.getByRole("tab", { name: "H&E (9)", exact: true }).click();
    await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-slide-id", dateCatalog[7].slideId);
    await page.getByRole("tab", { name: "HER2 (1)", exact: true }).click();
    await expect(page.getByTestId("pathology-slide-card")).toHaveCount(1);
    await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-render-status", "ready");
    await page.getByLabel("Compare with slide", { exact: true }).selectOption(dateCatalog[7].slideId);
    await expect(page.getByTestId("pathology-canvas")).toHaveCount(2);
    await page.getByRole("button", { name: "Copy current view link" }).click();
    expect(new URL(page.url()).searchParams.get("collection")).toBe("2026-10-13");
    await page.reload();
    await expect(page.getByRole("tab", { name: "HER2 (1)", exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("pathology-canvas")).toHaveCount(2);
    await page.getByRole("tab", { name: "HER2 (1)", exact: true }).press("Home");
    await expect(page.getByRole("tab", { name: "H&E (9)", exact: true })).toBeFocused();
    await page.getByRole("tab", { name: "H&E (9)", exact: true }).press("ArrowRight");
    await expect(page.getByRole("tab", { name: "PanKera (5)", exact: true })).toHaveAttribute("aria-selected", "true");
    if (width === 393) for (const tab of await page.getByRole("tab").all()) {
      const box = await tab.boundingBox(); expect(box!.height).toBeGreaterThanOrEqual(44); expect(box!.width).toBeGreaterThanOrEqual(44);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.goto("/tools/pathology-viewer?collection=2026-07-09");
    await expect(page.getByRole("tab")).toHaveCount(1);
    await expect(page.getByTestId("pathology-slide-card")).toHaveCount(2);
    await expect(page.getByLabel("Compare with slide", { exact: true }).locator("option")).toHaveCount(21);
  }
  await page.goto(`/tools/pathology-viewer?collection=2026-07-09&slide=${dateCatalog[0].slideId}`);
  await expect(page.getByText("This slide is unavailable", { exact: true })).toBeVisible();
});

test("comparison across scan dates survives sharing, swapping, and browser history", async ({ page }) => {
  await fixture(page, dateCatalog);
  const october = dateCatalog[16], july = dateCatalog[19];
  await page.goto(`/tools/pathology-viewer?collection=2026-10-13&slide=${october.slideId}&compare=${july.slideId}`);
  await expect(page.getByTestId("pathology-canvas")).toHaveCount(2);
  for (const canvas of await page.getByTestId("pathology-canvas").all()) await expect(canvas).toHaveAttribute("data-render-status", "ready");
  await expect(page.getByRole("tab", { name: "HER2 (1)", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Compare with slide", { exact: true }).locator("optgroup")).toHaveCount(2);
  await page.getByRole("button", { name: "Copy current view link" }).click();
  await page.reload();
  await expect(page.getByTestId("pathology-canvas")).toHaveCount(2);
  await expect(page.getByLabel("Compare with slide", { exact: true })).toHaveValue(july.slideId);
  await page.getByRole("button", { name: "Swap slides", exact: true }).click();
  await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-slide-id", july.slideId);
  expect(new URL(page.url()).searchParams.get("collection")).toBe("2026-07-09");
  await expect(page.getByRole("tab")).toHaveCount(1);
  await expect(page.getByTestId("pathology-slide-card")).toHaveCount(2);
  await expect(page.getByLabel("Compare with slide", { exact: true })).toHaveValue(october.slideId);
  await page.goBack();
  await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-slide-id", october.slideId);
  await expect(page.getByRole("tab")).toHaveCount(7);
  await page.goForward();
  await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-slide-id", july.slideId);
  await page.getByRole("button", { name: "Close comparison", exact: true }).click();
  await expect(page.getByTestId("pathology-canvas")).toHaveCount(1);
  await page.getByLabel("Compare with slide", { exact: true }).selectOption(october.slideId);
  await expect(page.getByTestId("pathology-canvas")).toHaveCount(2);
});

test("annotation drafts stay attached to their source across stain tabs and scan dates", async ({ page }) => {
  const { notes } = await fixture(page, dateCatalog);
  await page.goto(`/tools/pathology-viewer?slide=${dateCatalog[1].slideId}`);
  await expect(page.getByTestId("pathology-canvas")).toHaveAttribute("data-render-status", "ready");
  await draw(page);
  await page.getByLabel("Region label", { exact: true }).fill("October H&E draft");
  await page.getByRole("tab", { name: "HER2 (1)", exact: true }).click();
  await expect(page.getByText("Mark a region or take a measurement, then add a note.")).toBeVisible();
  await page.getByLabel("Compare with slide", { exact: true }).selectOption(dateCatalog[19].slideId);
  await page.getByRole("button", { name: "Swap slides", exact: true }).click();
  await expect(page.getByText("Mark a region or take a measurement, then add a note.")).toBeVisible();
  await page.getByLabel("Compare with slide", { exact: true }).selectOption(dateCatalog[1].slideId);
  await page.getByRole("button", { name: "Swap slides", exact: true }).click();
  await expect(page.locator(".pathology-region-list")).toContainText("October H&E draft");
  await page.locator(".pathology-region-list button").filter({ hasText: "October H&E draft" }).click();
  await expect(page.getByLabel("Region label", { exact: true })).toHaveValue("October H&E draft");
  await page.getByTestId("pathology-save-notes").click();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  expect(notes.get(dateCatalog[1].slideId)?.regions[0].label).toBe("October H&E draft");
  expect(notes.has(dateCatalog[16].slideId)).toBe(false);
  expect(notes.has(dateCatalog[19].slideId)).toBe(false);
});

test("scale bars and overview navigators remain separate in narrow comparison panes", async ({ page }) => {
  await fixture(page, dateCatalog);
  for (const width of [320, 393, 860, 861, 1150, 1151, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.goto(`/tools/pathology-viewer?slide=${dateCatalog[1].slideId}&compare=${dateCatalog[19].slideId}`);
    await expect(page.getByTestId("pathology-canvas")).toHaveCount(2);
    for (const canvas of await page.getByTestId("pathology-canvas").all()) {
      await expect(canvas).toHaveAttribute("data-render-status", "ready");
      const scale = await canvas.getByTestId("pathology-scalebar").boundingBox();
      const overview = await canvas.getByLabel("Tissue overview navigator", { exact: true }).boundingBox();
      const bounds = await canvas.boundingBox();
      expect(scale!.x).toBeGreaterThanOrEqual(bounds!.x);
      expect(scale!.x + scale!.width).toBeLessThanOrEqual(bounds!.x + bounds!.width);
      expect(scale!.y).toBeGreaterThanOrEqual(bounds!.y);
      expect(scale!.y + scale!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height);
      const horizontalGap = overview!.x - (scale!.x + scale!.width);
      const verticalGap = overview!.y - (scale!.y + scale!.height);
      expect(Math.max(horizontalGap, verticalGap)).toBeGreaterThanOrEqual(8);
    }
  }
});

test("old stain links select the correct tab within the full date collection", async ({ page }) => {
  await fixture(page, dateCatalog);
  for (const stain of new Set(octoberStains)) {
    await page.goto(`/tools/pathology-viewer?${new URLSearchParams({ stain, collection: `${stain}:2026-10-13` })}`);
    const count = octoberStains.filter(s => s === stain).length;
    await expect(page.getByRole("tab")).toHaveCount(7);
    await expect(page.getByRole("tab", { name: `${stain} (${count})`, exact: true })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("pathology-slide-card")).toHaveCount(count);
    await expect(page.getByTestId("pathology-canvas").first()).toHaveAttribute("data-render-status", "ready");
  }
});

test("regions and notes save, reload, and stay tied to their own slide, and a failed save keeps the reviewer's draft", async ({ page }) => {
  const { notes, behavior } = await fixture(page); await open(page); await draw(page);
  await page.getByLabel("Region label", { exact: true }).fill("Review area");
  await page.getByLabel("Region note", { exact: true }).fill("Synthetic review note");
  await page.getByTestId("pathology-save-notes").click();
  await expect(page.getByText("All changes saved", { exact: true })).toBeVisible();
  expect(notes.get(slides[0].slideId)?.regions[0].note).toBe("Synthetic review note");
  await page.reload();
  await expect(page.getByRole("button", { name: /Review area Synthetic review note/ })).toBeVisible();
  await page.getByRole("button", { name: "Next slide", exact: true }).click();
  await expect(page.getByText("Mark a region or take a measurement, then add a note.")).toBeVisible();
  await page.getByRole("button", { name: "Previous slide", exact: true }).click();
  await expect(page.getByRole("button", { name: /Review area Synthetic review note/ })).toBeVisible();

  await draw(page);
  await page.getByLabel("Region note", { exact: true }).fill("Keep this draft");
  behavior.saveFailure = true;
  await page.getByTestId("pathology-save-notes").click();
  await expect(page.getByText("Save failed. Your edits are still here; retry Save.")).toBeVisible();
  await expect(page.getByLabel("Region note", { exact: true })).toHaveValue("Keep this draft");
  behavior.saveFailure = false; behavior.conflict = true;
  await page.getByTestId("pathology-save-notes").click();
  await expect(page.getByText(/Another reviewer changed these notes/)).toBeVisible();
  await expect(page.getByLabel("Region note", { exact: true })).toHaveValue("Keep this draft");
});

test("downloads the current view, a selected region, and the whole slide as stitched JPEGs", async ({ page }) => {
  await fixture(page); await open(page);
  const jpegSize = async (path: string) => page.evaluate(async bytes => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }));
    return [bitmap.width, bitmap.height];
  }, [...(await import("node:fs")).readFileSync(path)]);

  await page.getByRole("button", { name: "Download image" }).click();
  const menu = page.getByRole("menu", { name: "Download image" });
  await expect(menu.getByRole("menuitem")).toHaveCount(2);
  const whole = menu.getByRole("menuitem", { name: /Whole slide/ });
  await expect(whole).toContainText("5,000 × 2,500 px JPEG · 1/4 scale");
  const slideDownload = page.waitForEvent("download");
  await whole.click();
  const file = await slideDownload;
  expect(file.suggestedFilename()).toBe("synthetic-slide-1_he_slide_5000x2500.jpg");
  expect(await jpegSize((await file.path())!)).toEqual([5000, 2500]);
  await expect(page.getByRole("status").filter({ hasText: "Downloaded synthetic-slide-1_he_slide_5000x2500.jpg" })).toBeVisible();

  await page.getByRole("button", { name: "Download image" }).click();
  await expect(menu.getByRole("menuitem", { name: /Current view/ })).toContainText(/px JPEG/);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await draw(page);
  await page.getByLabel("Region label", { exact: true }).fill("Tumor edge");
  await page.getByRole("button", { name: "Download image" }).click();
  const regionItem = menu.getByRole("menuitem", { name: /Region: Tumor edge/ });
  await expect(regionItem).toContainText("full resolution");
  const regionDownload = page.waitForEvent("download");
  await regionItem.click();
  expect((await regionDownload).suggestedFilename()).toMatch(/^synthetic-slide-1_he_region-tumor-edge_\d+x\d+\.jpg$/);
});

test("missing shared sources and failed tiles show explicit errors", async ({ page }) => {
  const { behavior } = await fixture(page);
  await page.goto("/tools/pathology-viewer?slide=he-cccccccccccccccccccc");
  await expect(page.getByRole("heading", { name: "This slide is unavailable" })).toBeVisible();
  await expect(page.getByTestId("pathology-canvas")).toHaveCount(0);
  // Expected decode errors include OSD's entire tile graph in Vite's console relay.
  await page.evaluate(() => {
    const original = console.error;
    console.error = (...args: unknown[]) => { if (!String(args[0]).startsWith("Tile ")) original(...args); };
  });
  behavior.tilesFailure = true;
  await page.getByRole("button", { name: "Open slide collection" }).click();
  await expect(page.getByTestId("pathology-canvas")).toHaveAttribute("data-render-status", "error");
  await expect(page.getByRole("alert")).toContainText("Some slide tiles could not load.");
});

// Guided multi-stain review (?review=). Slide ids come from the review definition; tiles and
// the stain-mask overlay are route mocks, so no slides need to be published to run these.
const review = pathologyReviews["b6-trop2-her3"];
const reviewSizes: Record<string, [number, number]> = { trop2: [131811, 70432], her3: [140404, 88027], he: [101735, 77593] };
const reviewSlides: PathologySlide[] = review.panes.map((pane, i) => ({
  ...slides[0], slideId: pane.slideId, stain: pane.stain, label: pane.label, sourceSha256: String(i + 1).repeat(64),
  width: reviewSizes[pane.key][0], height: reviewSizes[pane.key][1], maxLevel: 18, mppX: .262778, mppY: .262778, scanDate: "10/27/2026",
}));
const pane = (page: Page, key: string) => page.locator(`[data-pane="${key}"] [data-test-id="pathology-canvas"]`);
const center = async (page: Page, key: string) => {
  const canvas = pane(page, key);
  return { x: Number(await canvas.getAttribute("data-center-x")), y: Number(await canvas.getAttribute("data-center-y")) };
};
const inside = (p: { x: number; y: number }, r: { x: number; y: number; width: number; height: number }) =>
  p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

async function openReview(page: Page) {
  await fixture(page, reviewSlides);
  const overlayRequests: string[] = [];
  const png = await page.evaluate(() => { const c = document.createElement("canvas"); c.width = c.height = 8; return c.toDataURL("image/png").split(",")[1]; });
  await page.route("**/api/file?**", route => { overlayRequests.push(route.request().url()); return route.fulfill({ contentType: "image/png", body: Buffer.from(png, "base64") }); });
  await page.goto("/tools/pathology-viewer?review=b6-trop2-her3");
  for (const key of ["trop2", "her3", "he"]) await expect(pane(page, key)).toHaveAttribute("data-render-status", "ready");
  return overlayRequests;
}

test("guided B6 review flies every pane to an annotation, keeps registered panes in sync, and shows measurement callouts", async ({ page }) => {
  const failures: string[] = []; page.on("pageerror", e => failures.push(e.message));
  const overlayRequests = await openReview(page);
  await expect(page.getByRole("heading", { name: "B6 TROP2 and HER3" })).toBeVisible();
  await expect(page.getByTestId("pathology-navigator").or(page.getByLabel("Tissue overview navigator"))).toHaveCount(3);

  const focus = review.annotations.find(a => a.id === "focus")!;
  await page.getByTestId("pathology-review-annotation").filter({ hasText: "Tumor focus" }).click();
  for (const key of ["trop2", "her3"]) await expect.poll(async () => inside(await center(page, key), focus.rects[key]!)).toBe(true);
  await expect(page.locator('[data-pane="trop2"] [data-test-id="pathology-callout"]').first()).toHaveText("median DAB OD: 0.19");
  await expect(page.locator('[data-pane="her3"] [data-test-id="pathology-callout"]').first()).toHaveText("median DAB OD: 0.065");
  await expect(page.locator('[data-pane="he"] [data-test-id="pathology-region-shape"][data-region-id="focus"]')).toHaveAttribute("data-approximate", "true");

  await page.getByTestId("pathology-review-annotation").filter({ hasText: "Ducts outside the focus (TROP2)" }).click();
  await expect.poll(async () => inside(await center(page, "trop2"), review.annotations.find(a => a.id === "ducts-trop2")!.rects.trop2!)).toBe(true);
  await expect(page.locator('[data-pane="trop2"] [data-test-id="pathology-callout"]').filter({ hasText: "stained area outside focus: ~36%" })).toHaveCount(1);

  // Dragging one pane moves the others to the same registered tissue.
  const box = (await pane(page, "trop2").boundingBox())!;
  const drag = async () => {
    await page.mouse.move(box.x + box.width * .5, box.y + box.height * .5); await page.mouse.down();
    await page.mouse.move(box.x + box.width * .3, box.y + box.height * .4, { steps: 6 }); await page.mouse.up();
  };
  const her3Before = await center(page, "her3");
  await drag();
  await expect.poll(async () => { const c = await center(page, "her3"); return Math.hypot(c.x - her3Before.x, c.y - her3Before.y); }).toBeGreaterThan(200);
  await expect.poll(async () => {
    const t = await center(page, "trop2"), h = await center(page, "her3");
    const expected = mapPoint(review.panes[0], review.panes[1], t.x, t.y);
    return Math.hypot(h.x - expected.x, h.y - expected.y);
  }).toBeLessThan(40);

  await page.getByRole("button", { name: "Sync panes" }).click();
  const her3Unsynced = await center(page, "her3");
  await drag();
  await page.waitForTimeout(400);
  expect(await center(page, "her3")).toEqual(her3Unsynced);

  await page.getByRole("button", { name: "10× magnification in every pane" }).click();
  for (const key of ["trop2", "her3", "he"]) await expect(pane(page, key).getByTestId("pathology-magnification")).toHaveText("10.0×");
  await page.getByTestId("pathology-review-annotation").filter({ hasText: "Tumor cells, 40×" }).click();
  for (const key of ["trop2", "her3", "he"]) await expect(pane(page, key).getByTestId("pathology-magnification")).toHaveText("40.0×");
  await page.getByRole("button", { name: "40× magnification in every pane" }).click();
  for (const key of ["trop2", "her3", "he"]) await expect(pane(page, key).getByTestId("pathology-magnification")).toHaveText("40.0×");
  await expect(page.getByTestId("pathology-scalebar")).toHaveCount(3);

  await page.getByRole("button", { name: "Stain mask" }).click();
  await expect.poll(() => overlayRequests.some(url => decodeURIComponent(url).includes("trop2-dab-mask.png"))).toBe(true);
  await page.getByRole("button", { name: "Markups" }).click();
  await expect(page.getByTestId("pathology-region-shape")).toHaveCount(0);
  expect(failures).toEqual([]);
});

test("a guided review whose slides are not published says so", async ({ page }) => {
  await fixture(page, slides);
  await page.goto("/tools/pathology-viewer?review=b6-trop2-her3");
  await expect(page.getByTestId("pathology-review-unpublished")).toContainText("not published yet");
});
