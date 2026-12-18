import { expect, test } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";

useMarketingSite();

const path = "/claims/reasoning";

test("leads with the translation and its typed assumptions", async ({ page }) => {
  await page.goto(path);
  await expect(page).toHaveTitle("Translating trials to your situation | Oncobase");
  await expect(page.locator("h1")).toHaveText("Translating trials to your situation.");
  await expect(page.locator(".cr-facts a")).toHaveText([/^105\s*typed assumptions on 80 claims$/, /^24\s*defeaters aimed at an assumption$/, /^4\s*planning figures built across trials$/]);
  await expect(page.locator(".cr-facts a").first()).toHaveAttribute("href", "https://onco.jlast.io/claims?transfer=typed");
  await expect(page.locator(".cr-facts a").nth(1)).toHaveAttribute("href", "https://onco.jlast.io/claims?transfer=contested");
  await expect(page.locator("#translation .cr-rows h3")).toHaveText(["Who was studied", "The question", "What it assumes", "The doubt on record", "What it reaches"]);
  await expect(page.locator('dd[data-status="contested"]')).toHaveCount(1);
  await expect(page.getByLabel("Assumption ratio-holds-after-io")).toContainText("neoadjuvantImmunotherapy");
  await expect(page.getByRole("link", { name: "capecitabine-effect-carries-over-after-io" }))
    .toHaveAttribute("href", "https://onco.jlast.io/claims?claimId=capecitabine-effect-carries-over-after-io");
  await expect(page.locator("#estimate tbody tr")).toHaveCount(7);
  await expect(page.locator("#estimate tbody tr", { hasText: "ratio-holds-after-io" })).toContainText("75.7%");
  await expect(page.locator("#grade tbody tr")).toHaveText([/Open, as recorded\s*−2\s*Very low/, /Resolved \(what-if\)\s*−1\s*Low/]);
  await expect(page.locator("#graph tbody").first().locator("tr")).toHaveCount(8);
});

test("has no hover-only content and no pills", async ({ page }) => {
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  await expect(page.locator("[popover], [role=tooltip]")).toHaveCount(0);
  const round = await page.locator("main *").evaluateAll(els => els.filter(el => {
    const r = parseFloat(getComputedStyle(el).borderTopLeftRadius);
    return r >= 16 && r >= el.getBoundingClientRect().height / 2 && el.getBoundingClientRect().width > el.getBoundingClientRect().height;
  }).map(el => el.className));
  expect(round).toEqual([]);
});

test("works with the keyboard alone", async ({ page }) => {
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toHaveText("Claims engine");
});

test("fits a 393px phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  for (const id of ["translation", "estimate", "grade", "graph"]) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  const boxes = await page.locator("main :is(table, dl, blockquote)").evaluateAll(els => els.map(el => el.getBoundingClientRect().right));
  for (const right of boxes) expect(right).toBeLessThanOrEqual(393);
});

test("every link resolves", async ({ page, request }) => {
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  const hrefs = await page.locator("a[href]").evaluateAll(els => [...new Set(els.map(el => (el as HTMLAnchorElement).href))]);
  expect(hrefs.length).toBeGreaterThan(15);
  for (const href of hrefs) {
    const url = new URL(href);
    if (url.origin === new URL(page.url()).origin) {
      if (url.hash && url.pathname === new URL(page.url()).pathname) {
        await expect(page.locator(url.hash), href).toHaveCount(1);
        continue;
      }
      const response = await request.get(href);
      expect(response.status(), href).toBe(200);
      continue;
    }
    // External sources: OnCo files at the pinned commit, Explorer records, PubMed records and the header's repository link.
    expect(href, href).toMatch(/^https:\/\/(github\.com\/jasonLaster\/OnCo\/(blob|tree)\/49af03d02432be8b8d74f305b08f19ea49f93534(\/|$)|onco\.jlast\.io\/claims\?(claimId=[\w%-]+|transfer=(typed|contested))$|pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/$|github\.com\/jasonLaster\/oncobase$)/);
    if (process.env.CHECK_EXTERNAL_LINKS) {
      const response = await request.get(href.split("#")[0], { maxRedirects: 5 });
      expect(response.ok(), `${href} ${response.status()}`).toBe(true);
    }
  }
});

for (const theme of ["dark", "light"] as const) {
  test(`passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    await page.addScriptTag({ content: axe.source });
    async function check() {
      const issues = await page.evaluate(async () => {
        const checker = (window as unknown as { axe: typeof axe }).axe;
        const report = await checker.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
          resultTypes: ["violations"],
        });
        return report.violations.map(({ id, nodes }) => [id, nodes.map(node => node.target)]);
      });
      expect(issues).toEqual([]);
    }
    await check();
  });
}
