import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";

useMarketingSite();

const path = "/claims/quality";

async function axeIssues(page: Page) {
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

test("the quality page shows each catch before and after, with its commit", async ({ page }) => {
  await page.goto(path);
  await expect(page).toHaveTitle(/How OnCo checks its claims/);
  await expect(page.locator("h1")).toHaveText("How we know it’s right.");
  const cards = page.locator(".cq-catch");
  await expect(cards).toHaveCount(4);
  const imid = cards.filter({ hasText: "skin cream" });
  await expect(imid.locator("blockquote")).toContainText("Blood clot (lenalidomide");
  await imid.getByRole("button", { name: "After" }).click();
  await expect(imid.locator("figcaption")).toContainText("|\\\\bimids?\\\\b|");
  await expect(imid.getByRole("link", { name: /ee1a75d97/ })).toHaveAttribute("href", /\/commit\/ee1a75d97$/);
  const panel = cards.filter({ hasText: "wrong group of patients" });
  await panel.getByRole("button", { name: "After" }).click();
  await expect(panel.locator("blockquote")).toContainText("28 people with a sample in that window");
});

test("eval and gate rows come from the archive, and failing gates say so", async ({ page }) => {
  await page.goto(path);
  const evals = page.locator("#evals table");
  await expect(evals.getByRole("row", { name: /Extraction gold/ })).toContainText("a676fdce");
  await expect(evals.getByRole("row", { name: /Held-out questions/ })).toContainText("12 of 20");
  const gates = page.locator("#gates table");
  await expect(gates.getByRole("row", { name: /overdue|review date/i })).toContainText("Failing");
  await expect(gates.getByRole("row", { name: /Broken links/ })).toContainText("21");
  await expect(page.locator("#gates .ft-caption").first()).toContainText("3 of these gates are failing today");
  const sonnet = page.locator(".cq-ablation figure").filter({ hasText: "Sonnet" });
  await expect(sonnet.locator("li b")).toHaveText(["7", "13", "13", "18"]);
  await page.getByLabel("Each task’s own list").check();
  await expect(sonnet.locator("li b")).toHaveText(["5", "9", "8", "11"]);
});

test("the classifier, the charts and the notes work from the keyboard", async ({ page }) => {
  await page.goto(path);
  const input = page.getByLabel("A changed file in OnCo");
  const verdict = page.locator(".cq-classify output");
  await expect(verdict).toContainText("Ships on its own");
  await input.fill("src/data/reasoning/her2-residual/decision.ts");
  await expect(verdict).toContainText("Waits for the owner");
  await input.fill("docs/TONE.md");
  await expect(verdict).toContainText("Never gates a deploy");

  const days = page.getByRole("group", { name: /Days, select one/ });
  await days.getByRole("button").first().focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#cost .cq-readout").first()).toContainText("billed $19.16");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(page.locator("#cost .cq-readout").first()).toContainText("billed $186.83");

  const wave = page.getByRole("slider", { name: "Wave" });
  await wave.focus();
  await page.keyboard.press("Home");
  await expect(page.locator("#cost .cq-readout").last()).toContainText("Wave 32");
  await page.keyboard.press("End");
  await expect(page.locator("#cost .cq-readout").last()).toContainText("Wave 74");

  const note = page.getByRole("button", { name: "More about Technical detail" }).first();
  await note.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".cq-catch [role=tooltip]").first()).toBeVisible();
  await expect(page.locator(".cq-catch [role=tooltip]").first()).toContainText("check-link-dois.ts");
});

test("on a 393px phone nothing scrolls sideways and the charts fit", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  for (const id of ["catches", "evals", "gates", "loop", "cost"]) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  for (const chart of await page.locator(".cq-chart").all()) {
    const box = await chart.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(393);
  }
  const bars = await page.locator(".cq-bars button").evaluateAll(els => els.map(el => el.getBoundingClientRect().width));
  expect(bars).toHaveLength(7);
  for (const width of bars) expect(width).toBeGreaterThan(24);
});

test("every link resolves: pages and anchors here, sources pinned to one OnCo commit", async ({ page, request }) => {
  await page.goto(path);
  await expect(page.locator(".cq-chart")).toHaveCount(2);
  const hrefs = await page.locator("a[href]").evaluateAll(els => els.map(el => (el as HTMLAnchorElement).href));
  const origin = new URL(page.url()).origin;
  const internal = [...new Set(hrefs.filter(h => h.startsWith(origin)))];
  expect(internal.length).toBeGreaterThan(4);
  for (const href of internal) {
    const url = new URL(href);
    if (url.pathname === "/claims/quality" && url.hash) {
      await expect(page.locator(url.hash)).toHaveCount(1);
      continue;
    }
    expect((await request.get(url.origin + url.pathname)).status(), href).toBe(200);
  }
  const external = [...new Set(hrefs.filter(h => !h.startsWith(origin)))];
  for (const href of external) {
    expect(href, href).toMatch(/^https:\/\/(github\.com\/jasonLaster\/(OnCo\/(blob\/33085788ae81cb294c227434490a7b5d82313398\/|commit\/[0-9a-f]{9}$))|pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC\d+\/$|github\.com\/[^/]+\/[^/]+\/?$)/);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`the quality page passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    expect(await axeIssues(page)).toEqual([]);
    for (const button of await page.getByRole("button", { name: "After" }).all()) await button.click();
    await page.getByLabel("Each task’s own list").check();
    await page.getByLabel("A changed file in OnCo").fill("src/lib/i18n/ui.ts");
    await page.getByRole("button", { name: "More about Technical detail" }).first().focus();
    expect(await axeIssues(page)).toEqual([]);
  });
}
