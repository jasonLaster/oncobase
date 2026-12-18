import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { claimsDocs, claimsDocsPin } from "../src/claims-docs-routes";
import { useMarketingSite } from "./marketing";

useMarketingSite();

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

test("the docs index lists every doc with its page and markdown twin", async ({ page }) => {
  await page.goto("/claims/docs");
  await expect(page.locator("h1")).toHaveText("How OnCo is built.");
  await expect(page.getByRole("navigation", { name: "Claims engine pages" }).locator('[aria-current="page"]')).toHaveText("Docs");
  await expect(page.locator(".cd-index > li > a")).toHaveText(claimsDocs.map((doc) => doc.title));
  await expect(page.locator(".cd-pin")).toContainText(`Pinned to OnCo ${claimsDocsPin.commit}, with counts measured at ${claimsDocsPin.measuredAt}.`);
  const index = await page.request.get("/claims-docs.md");
  expect(index.status()).toBe(200);
  for (const doc of claimsDocs) expect(await index.text()).toContain(`/claims-docs-${doc.slug}.md`);
});

for (const doc of claimsDocs) {
  test(`${doc.slug}: renders the pinned doc with its source, links and diagrams`, async ({ page }) => {
    await page.goto(`/claims/docs/${doc.slug}`);
    await expect(page.locator("h1")).toHaveText(doc.title);
    const body = page.locator(".cd-body");
    await expect(body.locator("h2").first()).toBeVisible();
    await expect(page.locator(".cd-pin a").last()).toHaveAttribute("href", `https://github.com/jasonLaster/OnCo/blob/${claimsDocsPin.commit}/${doc.source}`);
    await expect(page.locator(".cd-side [aria-current='page']")).toHaveText(doc.title);
    // Every link leaves for a doc page, an anchor on this page or a file at the pinned commit: no relative repository paths.
    const hrefs = await body.locator("a").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    for (const href of hrefs) {
      expect(href, href).toMatch(/^(#[\w-]+|\/claims\/docs\/[\w-]+(#[\w-]+)?|https:\/\/github\.com\/jasonLaster\/OnCo\/(blob|tree)\/[0-9a-f]{40}\/\S+)$/);
      if (href.startsWith("#")) await expect(page.locator(href), href).toHaveCount(1);
    }
    for (const image of await body.locator(".cd-diagram img").all()) {
      await image.scrollIntoViewIfNeeded();
      await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    }
    const twin = await page.request.get(`/claims-docs-${doc.slug}.md`);
    expect(twin.status()).toBe(200);
    expect(await twin.text()).toContain(`pinned to commit [\`${claimsDocsPin.commit}\`]`);
  });
}

test("a link to a section of another doc lands on that section", async ({ page }) => {
  await page.goto("/claims/docs/argument-graph");
  await page.locator(".cd-body a[href='/claims/docs/architecture#count-the-graph']").first().click();
  await expect(page).toHaveURL(/\/claims\/docs\/architecture#count-the-graph$/);
  await expect(page.locator("#count-the-graph")).toBeInViewport();
});

test("the Claims pages link to their docs", async ({ page }) => {
  await page.goto("/claims");
  const built = page.locator("#built tbody");
  for (const slug of ["ingestion", "argument-graph", "kernel", "compiler", "explorer", "evals"]) {
    await expect(built.locator(`a[href='/claims/docs/${slug}']`)).toHaveCount(1);
  }
  for (const [path, slug] of [["/claims/reasoning", "kernel"], ["/claims/decisions", "compiler"], ["/claims/ingestion", "ingestion"]]) {
    await page.goto(path);
    await expect(page.locator(`a[href='/claims/docs/${slug}']`).first()).toBeAttached();
  }
});

test.describe("on a 393px phone", () => {
  test.use({ viewport: { width: 393, height: 852 } });
  test("a doc fits the screen; wide tables and diagrams scroll inside their boxes", async ({ page }) => {
    await page.goto("/claims/docs/architecture");
    await expect(page.locator(".cd-body h2").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
});

for (const theme of ["light", "dark"] as const) {
  test(`a doc passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/claims/docs/kernel");
    await expect(page.locator(".cd-body h2").first()).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
}
