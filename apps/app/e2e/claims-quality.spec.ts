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

test("the evals page leads with why, then each run linked to the Explorer", async ({ page }) => {
  await page.goto(path);
  await expect(page).toHaveTitle(/^Evals: how OnCo checks its claims/);
  await expect(page.locator("h1")).toHaveText("Checked before you read it.");
  await expect(page.locator(".ce-sections a[aria-current=page]")).toHaveText("Evals");
  await expect(page.locator(".ft-hero-lede").first()).toContainText("only helps if the evidence is right");
  const table = page.locator("#results table");
  await expect(table.locator("tbody tr:not(.cq-group)")).toHaveCount(10);
  const gold = table.getByRole("row", { name: /Extraction gold/ });
  await expect(gold).toContainText("99.53%");
  await expect(gold.getByRole("link")).toHaveAttribute("href", /^https:\/\/onco\.jlast\.io\/evals\/extraction-gold\?run=a676fdce[0-9a-f]{56}$/);
  await expect(table.getByRole("row", { name: /Held-out questions/ })).toContainText("12 of 20");
  for (const name of [/Evidence lineage/, /Review deadlines/]) await expect(table.getByRole("row", { name })).toContainText("not met");
  await expect(table.locator("em")).toHaveCount(2);
});

test("three catches show the record before and after, with the fixing commit", async ({ page }) => {
  await page.goto(path);
  const items = page.locator(".cq-catches > li");
  await expect(items).toHaveCount(3);
  const imid = items.filter({ hasText: "skin cream" });
  await expect(imid.locator(".cq-diff dd").first()).toHaveText("cereblon|imid|immunomodulatory|proteasome");
  await expect(imid.locator(".cq-diff dd").last()).toHaveText("cereblon|\\bimids?\\b|immunomodulatory|proteasome");
  await expect(imid.getByRole("link", { name: /ee1a75d97/ })).toHaveAttribute("href", /\/commit\/ee1a75d97$/);
  await expect(items.filter({ hasText: "wrong patients" }).locator("[data-after]")).toContainText("28 people with a sample in that window");
});

test("the technical notes open from the keyboard", async ({ page }) => {
  await page.goto(path);
  const note = page.getByRole("button", { name: "More about Technical detail" }).first();
  await note.focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  const tip = page.locator(".cq-catches [role=tooltip]").first();
  await expect(tip).toBeVisible();
  await expect(tip).toContainText("pyrimidine");
  await page.keyboard.press("Escape");
  await expect(tip).toBeHidden();
});

test("on a 393px phone nothing scrolls sideways and rows become cards", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  for (const id of ["results", "catches"]) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  await expect(page.locator("#results thead")).toBeHidden();
  const box = await page.locator("#results table").boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(393);
});

test("every link resolves: pages and anchors here, runs in the Explorer, sources pinned to one OnCo commit", async ({ page, request }) => {
  await page.goto(path);
  await expect(page.locator(".cq-catches > li")).toHaveCount(3);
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
    expect(href, href).toMatch(/^https:\/\/(github\.com\/jasonLaster\/(OnCo\/(blob\/49af03d02432be8b8d74f305b08f19ea49f93534\/|commit\/[0-9a-f]{9}$))|onco\.jlast\.io\/evals(\/[a-z0-9-]+\?run=[0-9a-f]{64})?$|pmc\.ncbi\.nlm\.nih\.gov\/articles\/PMC\d+\/$|github\.com\/[^/]+\/[^/]+\/?$)/);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`the evals page passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    expect(await axeIssues(page)).toEqual([]);
    await page.getByRole("button", { name: "More about Technical detail" }).first().focus();
    expect(await axeIssues(page)).toEqual([]);
  });
}
