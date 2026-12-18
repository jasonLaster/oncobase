import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";

useMarketingSite();

const PATH = "/claims/explorer";
const PINNED = "33085788ae81cb294c227434490a7b5d82313398";

async function expectNoAxeViolations(page: Page) {
  await page.addScriptTag({ content: axe.source });
  const issues = await page.evaluate(async () => {
    const checker = (window as unknown as { axe: typeof axe }).axe;
    const report = await checker.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      resultTypes: ["violations"],
    });
    return report.violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);
  });
  expect(issues).toEqual([]);
}

test("the Explorer page shows its pinned figures and the section links reach each section", async ({ page }) => {
  await page.goto(PATH);
  await expect(page).toHaveTitle("OnCo Explorer | Oncobase");
  await expect(page.locator("h1")).toContainText("Read the evidence");
  await expect(page.locator("#search")).toContainText("21 claims");
  await expect(page.locator("#search li")).toHaveText([
    "Cancer Breast cancer (all types)", "Subtype Triple-negative (TNBC)", "Drug Pembrolizumab", "Endpoint Overall survival (OS)",
  ]);
  await expect(page.locator("#editions dt").first()).toHaveText("#21");
  await expect(page.locator("#editions")).toContainText("152,693");
  await expect(page.locator("#research h3")).toHaveText("Will BR.36 publish randomized second-stage outcomes?");
  await expect(page.locator(".ex-odds strong")).toHaveText("65%");
  for (const [id, label] of [["editions", "Editions"], ["platform", "Platform"]] as const) {
    await page.getByRole("navigation", { name: "Main navigation" }).getByRole("link", { name: label }).click();
    await expect(page.locator(`#${id}-title`)).toBeInViewport();
  }
});

test("the explanations, grading switch and citation work from the keyboard", async ({ page }) => {
  await page.goto(PATH);
  const info = page.getByRole("button", { name: "How the question becomes filters" });
  await info.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("tooltip", { name: "How the question becomes filters" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip", { name: "How the question becomes filters" })).toBeHidden();

  const graph = page.locator("#evals tbody tr").last();
  await expect(graph.locator("td")).toHaveText(["18", "16"]);
  await page.getByLabel("Any record in the OnCo collection").focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByLabel("The task’s original allowlist")).toBeChecked();
  await expect(graph.locator("td")).toHaveText(["11", "8"]);

  const copy = page.getByRole("button", { name: "Copy citation" });
  await copy.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
});

test("fits a 393px phone with every screenshot loaded", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(PATH);
  for (const id of ["search", "sources", "editions", "research", "evals", "platform"]) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    await expect(page.locator(`#${id}-title`)).toBeVisible();
  }
  const images = page.locator("main img");
  await expect(images).toHaveCount(4);
  for (const image of await images.all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
    const box = await image.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(393);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Explorer page passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto(PATH);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(`img[src$="-${theme}.jpg"]`).first()).toBeVisible();
    await expectNoAxeViolations(page);
    await page.getByLabel("The task’s original allowlist").check();
    await expectNoAxeViolations(page);
  });
}

test("every link resolves: pages, anchors and files here, pinned sources elsewhere", async ({ page, request }) => {
  await page.goto(PATH);
  await expect(page.locator("#platform-title")).toBeAttached();
  const hrefs = await page.locator("a[href]").evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  const sources = await page.locator("main img").evaluateAll((imgs) => imgs.map((img) => img.getAttribute("src")!));
  const internal = [...new Set([...hrefs, ...sources].filter((href) => href.startsWith("/") || href.startsWith("#")))];
  const external = [...new Set(hrefs.filter((href) => /^[a-z]+:/i.test(href)))];
  expect(internal.length).toBeGreaterThan(5);
  expect(external.length).toBeGreaterThan(15);

  for (const href of internal) {
    const [path, hash] = href.split("#");
    if (path) {
      const response = await request.get(path);
      expect(response.status(), href).toBe(200);
    }
    if (hash && (!path || path === PATH)) await expect(page.locator(`[id="${hash}"]`), href).toHaveCount(1);
  }
  for (const href of external) {
    const url = new URL(href);
    expect(url.protocol, href).toBe("https:");
    expect(["github.com", "onco.jlast.io", "pubmed.ncbi.nlm.nih.gov", "clinicaltrials.gov"], href).toContain(url.hostname);
    if (url.hostname === "github.com" && url.pathname.startsWith("/jasonLaster/OnCo/")) {
      // Source links name the pinned OnCo commit (or a full commit SHA), never a moving branch.
      expect(url.pathname, href).toMatch(new RegExp(`^/jasonLaster/OnCo/(?:(?:blob|tree)/${PINNED}/|commit/[0-9a-f]{40}$)`));
    }
  }
  const markdown = await request.get("/claims-explorer.md");
  expect(markdown.status()).toBe(200);
  expect(await markdown.text()).toContain("edition 21");
});
