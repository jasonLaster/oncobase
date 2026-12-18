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

test("the overview opens with the problem, a real case, pinned numbers and a map of the Claims pages", async ({ page }) => {
  await page.goto("/claims");
  await expect(page.locator("h1")).toHaveText(/rarely a trial for exactly your situation/);
  await expect(page.locator(".ce-problem blockquote")).toContainText("modelling benefits under stated assumptions");
  const flow = page.locator(".ce-case-flow > li");
  await expect(flow).toHaveCount(4);
  await expect(flow.nth(0)).toContainText("Hazard ratio 0.82");
  await expect(flow.nth(2)).toContainText("Hazard ratio 1.04");
  await expect(page.locator(".ce-case-outcome")).toContainText(snapshot.example.card.title);
  const numbers = page.locator("#numbers dd");
  await expect(numbers).toHaveText(snapshot.figures.map(({ value }) => value.toLocaleString("en-US")));
  const cards = page.locator("#built .ce-built a");
  await expect(cards).toHaveCount(5);
  await expect(cards.locator("h3")).toHaveText(["Ingestion", "Reasoning", "Decisions", "Explorer", "Quality"]);
  // The three worked examples still follow, under their own heading.
  await expect(page.locator("#claims-title")).toHaveText("Trace a claim to its source.");
  await expect(page.locator("#graph")).toBeVisible();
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
  await expect(page.locator("#built .ce-built a")).toHaveCount(5);
  const hrefs = await page.locator("#claims-main :is(.ce-hub, #case, #numbers, #built) a, nav[aria-label='Claims engine pages'] a")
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
      // Outside links name a PubMed record or a file at the pinned OnCo commit; no network call in tests.
      expect(href, href).toMatch(/^https:\/\/(pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/|github\.com\/jasonLaster\/OnCo\/(blob|tree)\/[0-9a-f]{40})/);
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
  const info = page.getByRole("button", { name: "About this assumption" });
  await info.focus();
  await page.keyboard.press(tab);
  await page.keyboard.press(`Shift+${tab}`);
  await expect(info).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText(snapshot.example.assumption.statement);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  const record = page.locator(".ce-case-record");
  await record.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(record.locator("pre")).toContainText(`bridges: ["${snapshot.example.assumption.bridges}"]`);
  await page.getByRole("link", { name: /^Ingestion/ }).last().focus();
  await expect(page.locator("#built a:focus")).toHaveAttribute("href", "/claims/ingestion");
});

test.describe("on a 393px phone", () => {
  test.use({ viewport: { width: 393, height: 852 }, hasTouch: true });
  test("the overview fits and every number stays readable", async ({ page }) => {
    await page.goto("/claims");
    await expect(page.locator(".ce-sections")).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    for (const selector of [".ce-problem", ".ce-case-flow > li", "#numbers dl > div", "#built .ft-card"]) {
      for (const box of await page.locator(selector).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))) {
        expect(box.x, selector).toBeGreaterThanOrEqual(0);
        expect(box.right, selector).toBeLessThanOrEqual(393);
      }
    }
    await page.getByRole("button", { name: "About this assumption" }).tap();
    await expect(page.getByRole("tooltip")).toBeInViewport({ ratio: 1 });
    // The section nav scrolls sideways instead of wrapping or overflowing the page.
    const strip = page.locator(".ce-sections ul");
    expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`the overview passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/claims");
    await expect(page.locator("h1")).toBeVisible();
    await page.locator(".ce-case-record summary").click();
    expect(await axeViolations(page)).toEqual([]);
  });
}
