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
  await expect(page.locator(".cd-side > a")).toHaveText(["All docs", ...claimsDocs.map((doc) => doc.title)]);
  await expect(page.locator("footer .cd-pin")).toContainText(`Pinned to OnCo ${claimsDocsPin.commit}, with counts measured at ${claimsDocsPin.measuredAt}.`);
  await expect(page.locator("article .cd-pin")).toHaveCount(0);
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
    await expect(page.locator("footer .cd-pin a").last()).toHaveAttribute("href", `https://github.com/jasonLaster/OnCo/blob/${claimsDocsPin.commit}/${doc.source}`);
    await expect(page.locator("article .cd-pin")).toHaveCount(0);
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
  await page.locator(".cd-body a[href='/claims/docs/explorer#count-the-graph']").first().click();
  await expect(page).toHaveURL(/\/claims\/docs\/explorer#count-the-graph$/);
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

test("diagrams are color-coded, follow the theme, and open in a themed full-size modal", async ({ page }) => {
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/claims/docs/kernel");
    const figure = page.locator(".cd-diagram").first();
    await expect(figure).toBeVisible();
    await figure.scrollIntoViewIfNeeded();
    const shown = figure.locator(`img.cd-${theme}`);
    await expect(shown).toBeVisible();
    await expect(figure.locator(`img.cd-${theme === "light" ? "dark" : "light"}`)).toBeHidden();
    await expect.poll(() => shown.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
    // Color-coded legend renders inside the figure.
    await expect(figure.locator(".cd-diagram-legend li")).toHaveCount(5);
    // Fits the column: no sideways scrolling inside the card.
    expect(await figure.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    const open = figure.getByRole("link", { name: "Open the diagram full size" });
    const expectedSrc = theme === "light" ? "/claims-docs/kernel-1.svg" : "/claims-docs/kernel-1-dark.svg";
    await expect(open).toHaveAttribute("href", expectedSrc);
    const svgResponse = await page.request.get(expectedSrc);
    expect(svgResponse.status()).toBe(200);
    const svgText = await svgResponse.text();
    expect(svgText).toContain(theme === "light" ? "#e6f6f4" : "#112e2d");
    expect(svgText).toContain(theme === "light" ? "#fcecef" : "#331824");

    // Clicking opens a themed modal instead of leaving the page.
    await open.click();
    const dialog = page.getByRole("dialog", { name: /The reasoning kernel — full-size diagram/ });
    await expect(dialog).toBeVisible();
    const modalImg = dialog.locator(`img.cd-${theme}`);
    await expect(modalImg).toBeVisible();
    await expect(dialog.locator(`img.cd-${theme === "light" ? "dark" : "light"}`)).toBeHidden();
    // Modal matches the page's light/dark card color scheme.
    const modalBg = await dialog.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(modalBg).toBe(theme === "light" ? "rgb(255, 255, 255)" : "rgb(22, 22, 37)");
    // Zoom controls work and modal passes accessibility checks.
    await dialog.getByRole("button", { name: "150%" }).click();
    await expect(dialog.getByRole("button", { name: "150%" })).toHaveAttribute("aria-pressed", "true");
    expect(await axeViolations(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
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
    await expect(page.locator("#story-create-x")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Inspect source & graph" }).first().click();
    await expect(page.locator(".ca-insp")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("architecture renders the parts visual and linear ELI5 stories with pretty linked JSON and pseudocode", async ({ page }) => {
  await page.goto("/claims/docs/architecture");
  await expect(page.locator(".cd-body .cd-diagram")).toHaveCount(0);
  // Redundant parts table and moved sections (As built, Measured scale) are no longer on Architecture.
  await expect(page.locator(".cd-body .cd-table")).toHaveCount(0);
  await expect(page.locator("#as-built")).toHaveCount(0);
  await expect(page.locator("#measured-scale")).toHaveCount(0);

  // Both worked stories and all 5 steps flow linearly; JSON is the default tab with Overview toggle.
  await expect(page.locator(".ca-story-step")).toHaveCount(10);
  await expect(page.locator(".ca-pseudo-wrap .jh-bool").first()).toBeVisible();
  await expect(page.locator(".ca-pseudo-wrap .jh-key").first()).toBeVisible();
  await expect(page.locator(".cd-body")).toContainText("function gradeClaim");
  await expect(page.locator(".cd-body")).toContainText("function eligibilityOf");

  // JSON tab is selected by default on Evidence, Argument graph, and Decision compiler steps.
  const evidenceTabs = page.getByRole("tablist", { name: "create-x evidence IR view" });
  await expect(evidenceTabs.getByRole("tab", { name: "JSON" })).toHaveAttribute("aria-selected", "true");
  await evidenceTabs.getByRole("tab", { name: "Overview" }).click();
  await expect(page.locator(".ca-mini-card", { hasText: "Protocol envelope" })).toContainText("CrCl > 50 mL/min");

  const graphTabs = page.getByRole("tablist", { name: "create-x argument graph view" });
  await expect(graphTabs.getByRole("tab", { name: "JSON" })).toHaveAttribute("aria-selected", "true");

  const firstCode = page.locator(".ca-code-wrap").first();
  await expect(firstCode.locator(".jh-key").first()).toBeVisible();
  const stage1Link = firstCode.locator("a.jh-link").first();
  await stage1Link.hover();
  await expect(page.getByRole("tooltip")).toContainText("CREATE-X");

  const assumptionLink = page.locator(".ca-code-wrap a.jh-link", { hasText: '"ratio-holds-after-io"' }).first();
  await assumptionLink.scrollIntoViewIfNeeded();
  await assumptionLink.hover();
  const assumptionTip = page.getByRole("tooltip");
  await expect(assumptionTip.locator(".jh-tooltip-meta")).toContainText("effect-homogeneity");
  await expect(assumptionTip.locator(".jh-tooltip-meta")).toContainText("neoadjuvantImmunotherapy");
  await expect(assumptionTip.locator(".jh-tooltip-meta")).toContainText("relative-effect → no-effect");

  // Clicking a linked JSON value opens the Graph & Source Inspector with verbatim OnCo source and graph hops.
  await assumptionLink.click();
  const inspector = page.locator(".ca-insp");
  await expect(inspector).toBeVisible();
  await expect(inspector.locator(".ca-insp-src-file")).toContainText("claims-capecitabine.ts#L159–L168");
  await expect(inspector.locator(".ca-insp-src")).toContainText('carries: "relative-effect"');
  // Reference / Backlink cards combine DB + Source key-value rows and allow inline source peeking.
  const refCard = inspector.locator(".ca-obs-card").first();
  await expect(refCard.locator(".ca-obs-origin", { hasText: "DB" }).first()).toBeVisible();
  await expect(refCard.locator(".ca-obs-origin", { hasText: "SRC" }).first()).toBeVisible();
  await refCard.getByRole("button", { name: "Peek source" }).click();
  await expect(refCard.locator(".ca-obs-card-code")).toBeVisible();
  await inspector.getByRole("button", { name: /capecitabine-after-io-extrapolation-untested/ }).first().click();
  await expect(inspector.locator(".ca-insp-id")).toHaveText("capecitabine-after-io-extrapolation-untested");
  await expect(inspector.locator(".ca-insp-src-file")).toContainText("defeaters.ts#L85–L92");
  await inspector.getByRole("button", { name: "Back in graph history" }).click();
  await expect(inspector.locator(".ca-insp-id")).toHaveText("ratio-holds-after-io");
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();

  // Source file chips (paper-results JSON and TypeScript modules) also open directly in the slide-over.
  const paperResultsChip = page.locator(".ca-code-sources a", { hasText: "paper-results-tnbc-residual-2026-12.json" }).first();
  await paperResultsChip.scrollIntoViewIfNeeded();
  await paperResultsChip.click();
  await expect(inspector).toBeVisible();
  await expect(inspector.locator(".ca-insp-src-file")).toContainText("paper-results-tnbc-residual-2026-12.json#L181–L209");
  await page.keyboard.press("Escape");
  await expect(inspector).toBeHidden();

  await graphTabs.getByRole("tab", { name: "Overview" }).click();
  await expect(page.locator(".ca-mini-card", { hasText: "Typed assumption" })).toContainText("effect-homogeneity");

  const programLink = page.locator(".ca-code-wrap a.jh-link", { hasText: '"mdodmddoddmommdo"' });
  await programLink.scrollIntoViewIfNeeded();
  await expect(programLink).toHaveAttribute("href", "/claims/docs/compiler#decision-compiler");
  await programLink.hover();
  await expect(page.getByRole("tooltip")).toContainText("16-char m/d/o branch string");

  const lastCodeText = await page.locator(".ca-code-wrap pre").last().textContent();
  expect(lastCodeText).toContain('\n  "toolId": "nsclc-stage3-decision",\n  "space": 240,\n  "programBytes": 1618,');

  const compilerTabs = page.getByRole("tablist", { name: "pacific decision compiler view" });
  await expect(compilerTabs.getByRole("tab", { name: "JSON" })).toHaveAttribute("aria-selected", "true");
  await compilerTabs.getByRole("tab", { name: "Overview" }).click();
  await expect(page.locator(".cd-body")).toContainText("function runProgram");
  await expect(page.locator(".ca-mini-card", { hasText: "3 × 5 × 4 × 4 = 240 combinations" })).toBeVisible();

  // External links keep their arrow icon inline without line breaks.
  const extLink = page.locator(".ca-code-sources a").first();
  await extLink.scrollIntoViewIfNeeded();
  const [codeBox, iconBox] = await Promise.all([
    extLink.locator("code").evaluate((el) => el.getBoundingClientRect().toJSON()),
    extLink.locator("svg").evaluate((el) => el.getBoundingClientRect().toJSON()),
  ]);
  expect(Math.abs(iconBox.top - codeBox.top)).toBeLessThan(12);
  expect(iconBox.left).toBeGreaterThanOrEqual(codeBox.right - 2);

  // Markdown twin aligns with the simplified narrative Architecture page.
  const twin = await (await page.request.get("/claims-docs-architecture.md")).text();
  expect(twin).toContain("Story 1: CREATE-X");
  expect(twin).toContain("Story 2: PACIFIC");
  expect(twin).toContain("create-x-os-hr-tnbc");
  expect(twin).toContain("wave9h-pacific-os-hr");
  expect(twin).toContain("mdodmddoddmommdo");
});

test("kernel, compiler, and explorer subpages host their moved interactive visuals and scale sections", async ({ page }) => {
  await page.goto("/claims/docs/kernel");
  await expect(page.getByLabel("Reasoning kernel module architecture")).toBeVisible();

  await page.goto("/claims/docs/compiler");
  const compiler = page.getByLabel("Decision compiler pipeline and interactive EligibilityProgram evaluator");
  await expect(compiler.locator(".ca-eval-verdict")).toContainText("runProgram → undetermined");
  await compiler.getByRole("button", { name: "Witness (applies)" }).click();
  await expect(compiler.locator(".ca-eval-verdict")).toContainText("runProgram → applies");
  await compiler.getByRole("button", { name: "EGFR+ (ineligible)" }).click();
  await expect(compiler.locator(".ca-eval-verdict")).toContainText("runProgram → ineligible");

  await page.goto("/claims/docs/explorer");
  await expect(page.locator("#as-built")).toBeVisible();
  await expect(page.locator("#measured-scale")).toBeVisible();
});

test("sidebar TOC lists the active page's sections and updates on scroll", async ({ page }) => {
  await page.goto("/claims/docs/architecture");
  const toc = page.locator(".cd-side-toc");
  await expect(toc.locator("a")).toHaveText([
    "The parts",
    "Story 1: CREATE-X — abstract to TNBC card",
    "Story 2: PACIFIC — full text to Stage III lung aid",
    "Go deeper",
  ]);
  await expect(toc.locator('[aria-current="location"]')).toHaveText("The parts");

  await page.locator("#story-pacific").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(toc.locator('[aria-current="location"]')).toHaveText("Story 2: PACIFIC — full text to Stage III lung aid");

  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await expect(toc.locator('[aria-current="location"]')).toHaveText("Go deeper");
});
