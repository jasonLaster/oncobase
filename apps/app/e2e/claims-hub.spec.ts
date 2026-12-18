import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { marketingRouteFor } from "../src/root-route";
import { claimsSections } from "../src/pages/claims-sections";
import snapshot from "../src/pages/claims-hub-snapshot.json" with { type: "json" };
import { useMarketingSite } from "./marketing";

useMarketingSite();

const pinned = `https://github.com/jasonLaster/OnCo/blob/${snapshot.sourceCommit}/`;

async function axeViolations(page: Page) {
  await page.addScriptTag({ content: axe.source });
  return page.evaluate(async () => {
    const checker = (window as unknown as { axe: typeof axe }).axe;
    const report = await checker.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      resultTypes: ["violations"],
    });
    return report.violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);
  });
}

test("the overview tells one real question, continues with the examples and ends with the pipeline", async ({ page }) => {
  await page.goto("/claims");
  await expect(page.locator("h1")).toHaveText(/rarely a trial for exactly your situation/);
  const steps = page.locator(".ce-story-grid li");
  await expect(steps).toHaveCount(6);
  await expect(steps.nth(0).locator("blockquote")).toContainText("with every assumption stated");
  await expect(steps.nth(1)).toContainText("0.82 (95% confidence interval 0.73 to 0.92)");
  await expect(steps.nth(2)).toContainText("1.04 (95% confidence interval 0.85 to 1.27)");
  await expect(steps.nth(3)).toContainText(snapshot.example.absence.ongoingTrial);
  await expect(steps.nth(4)).toContainText(snapshot.example.assumption.kind);
  await expect(steps.nth(5)).toContainText(snapshot.example.card.title);
  // The worked examples continue the same story rather than opening a second hero.
  await expect(page.locator("#claims-title")).toHaveText("Same engine, three more questions.");
  await expect(page.locator(".ft-hero-band")).toHaveCount(1);
  await expect(page.locator("#graph")).toBeVisible();
  const rows = page.locator("#built tbody tr");
  await expect(rows.locator("th a")).toHaveText(["Ingestion", "Reasoning", "Decisions", "Evidence", "Evals"]);
  const shown = await rows.locator("dd").allTextContents();
  for (const { value } of snapshot.figures) expect(shown).toContain(value.toLocaleString("en-US"));
  // Every row links to where its data lives in the OnCo Explorer.
  for (const row of await rows.all()) {
    await expect(row.locator("td a").first()).toHaveAttribute("href", /^https:\/\/onco\.jlast\.io\//);
  }
});

test("scrolling through the question builds the picture one step at a time", async ({ page }) => {
  await page.goto("/claims");
  const figure = page.locator(".ce-story-figure");
  // A step becomes active when its heading crosses the band just below the middle of the viewport.
  const reveal = async (step: number) => page.locator(`.ce-story-grid li[data-step="${step}"] h3`).evaluate((el) => {
    scrollBy(0, el.getBoundingClientRect().top - innerHeight * 0.54);
  });
  await reveal(0);
  await expect(page.locator('.ce-story-grid li[data-active="true"]')).toHaveAttribute("data-step", "0");
  await expect(figure.locator('.ce-plot-row[data-on="true"]')).toHaveCount(0);
  for (const [step, rows] of [[1, 1], [2, 2], [3, 3]] as const) {
    await reveal(step);
    await expect(figure.locator('.ce-plot-row[data-on="true"]')).toHaveCount(rows);
  }
  await reveal(4);
  await expect(figure.locator(".ce-plot-assumed")).toHaveAttribute("data-on", "true");
  await expect(figure.locator(".ce-plot-note")).toHaveAttribute("data-on", "true");
  await reveal(5);
  await expect(figure.locator(".ce-story-verdict")).toHaveAttribute("data-on", "true");
  await reveal(1);
  await expect(figure.locator(".ce-story-verdict")).toHaveAttribute("data-on", "false");
});

test("the section nav lists every Claims page and marks the current one", async ({ page }) => {
  for (const [path, current] of [["/claims", "Overview"], ["/claims/how-it-works", "How it works"], ["/claims?view=steps", "Overview"]]) {
    await page.goto(path);
    const nav = page.getByRole("navigation", { name: "Claims engine pages" });
    await expect(nav.getByRole("link")).toHaveText(claimsSections.map(({ label }) => label));
    await expect(nav.locator('[aria-current="page"]')).toHaveText(current);
  }
});

test("every link on the overview resolves", async ({ page }) => {
  await page.goto("/claims");
  await expect(page.locator("#built tbody th a")).toHaveCount(5);
  const hrefs = await page.locator("#claims-main :is(.ce-hub, #case, #built) a, nav[aria-label='Claims engine pages'] a")
    .evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
  expect(hrefs.length).toBeGreaterThan(15);
  for (const href of new Set(hrefs)) {
    if (href.startsWith("#")) {
      await expect(page.locator(href), href).toHaveCount(1);
    } else if (href.startsWith("/")) {
      const path = href.split(/[?#]/)[0];
      if (path.endsWith(".md")) {
        expect((await page.request.get(href)).status(), href).toBe(200);
      } else if (marketingRouteFor(path) === "not-found") {
        // Ingestion, reasoning, decisions, explorer and quality are written on parallel branches and registered at merge.
        expect(claimsSections.map((s) => s.path), href).toContain(path);
        test.info().annotations.push({ type: "pending route", description: path });
      } else {
        const response = await page.request.get(href);
        expect(response.status(), href).toBe(200);
      }
    } else {
      // Outside links are the live Explorer's views, a PubMed record or a file at the pinned OnCo commit; no network call in tests.
      expect(href, href).toMatch(/^https:\/\/(onco\.jlast\.io\/(claims|catalog(\?kind=paper)?|ingest|slices|editions|evals)$|pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/|github\.com\/jasonLaster\/OnCo\/(blob|tree)\/[0-9a-f]{40})/);
      if (href.includes("/blob/")) expect(href.startsWith(pinned), href).toBe(true);
    }
  }
  expect(hrefs).toContain(`https://pubmed.ncbi.nlm.nih.gov/${snapshot.example.premise.pmid}/`);
  expect(hrefs).toContain(`https://pubmed.ncbi.nlm.nih.gov/${snapshot.example.doubt.pmid}/`);
});

test("the overview works from the keyboard", async ({ page, browserName }) => {
  await page.goto("/claims");
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  const nav = page.getByRole("navigation", { name: "Claims engine pages" });
  await nav.getByRole("link", { name: "Overview" }).focus();
  await page.keyboard.press(tab);
  await expect(nav.getByRole("link", { name: "Ingestion" })).toBeFocused();
  await page.getByRole("link", { name: "Follow a real question" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#case-title")).toBeInViewport();
  const info = page.getByRole("button", { name: "The assumption in full" });
  await info.focus();
  await page.keyboard.press(tab);
  await page.keyboard.press(`Shift+${tab}`);
  await expect(info).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText(snapshot.example.assumption.statement);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  // The technical detail is always shown, so hovering or focusing a row moves nothing.
  const row = page.locator("#built tbody tr").first();
  const before = (await row.boundingBox())!;
  await row.locator("th a").focus();
  await row.hover();
  await expect(row).toContainText("logged runs");
  expect((await row.boundingBox())!.height).toBe(before.height);
});

test.describe("on a 393px phone", () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test("the overview fits and every number stays readable", async ({ page }) => {
    await page.goto("/claims");
    await expect(page.locator(".ce-sections")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    for (const selector of [".ce-story-figure", ".ce-story-grid li", "#built tbody tr"]) {
      for (const box of await page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))) {
        expect(box.x, selector).toBeGreaterThanOrEqual(0);
        expect(box.right, selector).toBeLessThanOrEqual(393);
      }
    }
    await page.getByRole("button", { name: "The assumption in full" }).tap();
    await expect(page.getByRole("tooltip")).toBeInViewport({ ratio: 1 });
    // The section nav scrolls sideways instead of wrapping or overflowing the page.
    const strip = page.locator(".ce-sections ul");
    expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  });

  test("each step's heading stays fully visible below the pinned chart while that step is active", async ({ page }) => {
    await page.goto("/claims");
    const figure = page.locator(".ce-story-figure");
    const before = (await figure.boundingBox())!.height;
    expect(before).toBeLessThan(260);
    for (let step = 0; step < 6; step++) {
      const heading = page.locator(`.ce-story-grid li[data-step="${step}"] h3`);
      await heading.evaluate((el) => scrollBy(0, el.getBoundingClientRect().top - innerHeight * 0.54));
      await expect(page.locator('.ce-story-grid li[data-active="true"]')).toHaveAttribute("data-step", String(step));
      const chart = await figure.evaluate((el) => el.getBoundingClientRect().toJSON());
      const text = await heading.evaluate((el) => el.getBoundingClientRect().toJSON());
      expect(text.top, `step ${step}`).toBeGreaterThanOrEqual(chart.bottom);
      expect(text.bottom, `step ${step}`).toBeLessThanOrEqual(852);
      // Revealing a step fills the chart in place: it never grows or shrinks.
      expect(chart.height, `step ${step}`).toBeCloseTo(before, 0);
    }
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`the overview passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/claims");
    await expect(page.locator("h1")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
}
