import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { claimsDocs, claimsDocsPin } from "../src/claims-docs-routes";
import { claimsSections } from "../src/pages/claims-sections";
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
    // Every link leaves for a doc page, an anchor on this page, a diagram at full size or a file at the pinned commit: no relative repository paths.
    const hrefs = await body.locator("a").evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""));
    for (const href of hrefs) {
      expect(href, href).toMatch(/^(#[\w-]+|\/claims\/docs\/[\w-]+(#[\w-]+)?|\/claims-docs\/[\w-]+\.svg|https:\/\/github\.com\/jasonLaster\/OnCo\/(blob|tree)\/[0-9a-f]{40}\/\S+)$/);
      if (href.startsWith("#")) await expect(page.locator(href), href).toHaveCount(1);
    }
    // Each diagram shows the drawing for the current theme; the other stays hidden and unfetched.
    for (const image of await body.locator(".cd-diagram img.cd-light").all()) {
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

test("diagrams follow the theme and open full size", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/claims/docs/kernel");
    const figure = page.locator(".cd-diagram").first();
    await figure.scrollIntoViewIfNeeded();
    const shown = figure.locator(`img.cd-${theme}`);
    await expect(shown).toBeVisible();
    await expect(figure.locator(`img.cd-${theme === "light" ? "dark" : "light"}`)).toBeHidden();
    await expect.poll(() => shown.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    // Fits the column: no sideways scrolling inside the card.
    expect(await figure.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const open = figure.getByRole("link", { name: "Open the diagram full size" });
    await expect(open).toHaveAttribute("href", theme === "light" ? "/claims-docs/kernel-1.svg" : "/claims-docs/kernel-1-dark.svg");
    expect((await page.request.get((await open.getAttribute("href"))!)).status()).toBe(200);
  }
});

test.describe("on a 393px phone", () => {
  test.use({ viewport: { width: 393, height: 852 } });
  test("every Claims page starts its section strip with the current tab in view", async ({ page }) => {
    for (const { path, label } of claimsSections) {
      await page.goto(path);
      const strip = page.locator(".ce-sections ul");
      const tab = strip.locator('[aria-current="page"]');
      await expect(tab, path).toHaveText(label);
      const [box, link] = await Promise.all([strip.evaluate((el) => el.getBoundingClientRect().toJSON()), tab.evaluate((el) => el.getBoundingClientRect().toJSON())]);
      expect(link.left, path).toBeGreaterThanOrEqual(box.left);
      expect(link.right, path).toBeLessThanOrEqual(box.right + 1); // subpixel widths
    }
  });
  test("a doc's own strip starts at that doc", async ({ page }) => {
    await page.goto("/claims/docs/evals");
    const side = page.locator(".cd-side");
    const [box, link] = await Promise.all([side.evaluate((el) => el.getBoundingClientRect().toJSON()), side.locator('[aria-current="page"]').evaluate((el) => el.getBoundingClientRect().toJSON())]);
    expect(link.left).toBeGreaterThanOrEqual(box.left);
    expect(link.right).toBeLessThanOrEqual(box.right + 1); // subpixel widths
  });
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

  test(`architecture interactive visuals pass accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/claims/docs/architecture");
    await expect(page.locator("#intermediate-representations")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("architecture renders interactive React IR, kernel, and compiler visuals without static mermaid", async ({ page }) => {
  await page.goto("/claims/docs/architecture");
  await expect(page.locator(".cd-body .cd-diagram")).toHaveCount(0);

  // Switch between the two real worked examples and step through the 5 IR stages.
  const explorer = page.getByLabel("Interactive intermediate representation stage explorer");
  await expect(explorer).toContainText("paper-create-x-adjuvant-capecitabine-nejm-2017");
  await explorer.getByRole("tab", { name: /Kernel/ }).click();
  await expect(explorer).toContainText("capecitabine-os-residual-tnbc-without-io");
  await explorer.getByRole("tab", { name: "PACIFIC → Stage III NSCLC" }).click();
  await expect(explorer).toContainText("wave9h-pacific-os-hr-claim");
  await explorer.getByRole("tab", { name: /Compiler/ }).click();
  await expect(explorer).toContainText("mdodmddoddmommdo");

  // Exercise the live m/d/o EligibilityProgram evaluator for siii-pacific.
  const compiler = page.getByLabel("Decision compiler pipeline and interactive EligibilityProgram evaluator");
  await expect(compiler.locator(".ca-eval-verdict")).toContainText("runProgram → undetermined");
  await compiler.getByRole("button", { name: "Witness (applies)" }).click();
  await expect(compiler.locator(".ca-eval-verdict")).toContainText("runProgram → applies");
  await compiler.getByRole("button", { name: "EGFR+ (ineligible)" }).click();
  await expect(compiler.locator(".ca-eval-verdict")).toContainText("runProgram → ineligible");

  // Markdown twin aligns with the upgraded IR content and names the OnCo commit.
  const twin = await (await page.request.get("/claims-docs-architecture.md")).text();
  expect(twin).toContain("End-to-end IR trace: two real examples");
  expect(twin).toContain("create-x-os-hr-tnbc");
  expect(twin).toContain("wave9h-pacific-os-hr");
  expect(twin).toContain("mdodmddoddmommdo");
});
