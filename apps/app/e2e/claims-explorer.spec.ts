import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";
import hubSnapshot from "../src/pages/claims-hub-snapshot.json" with { type: "json" };
import snapshot from "../src/pages/claims-explorer-snapshot.json" with { type: "json" };

const hub = hubSnapshot.counts;
const { corpus, sourceCommit } = snapshot;

useMarketingSite();

const PATH = "/claims/explorer";
const n = (value: number) => value.toLocaleString("en-US");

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

test("the Evidence page shows the corpus counts the Claims overview shows", async ({ page }) => {
  // The overview's Evidence row and this page read the same Explorer edition.
  expect([corpus.papers, corpus.trials, corpus.evidenceRows]).toEqual([hub["explorer-papers"], hub["explorer-trials"], hub["explorer-evidence-rows"]]);
  await page.goto(PATH);
  await expect(page).toHaveTitle("The evidence under every claim | Oncobase");
  await expect(page.locator("h1")).toHaveText("The evidence under every claim.");
  await expect(page.getByRole("navigation", { name: "Claims engine pages" }).getByRole("link", { name: "Evidence" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("#corpus tbody th")).toHaveText(["Papers", "Results", "Trials", "Drugs", "Cancers", "Targets"]);
  await expect(page.locator("#corpus .ex-count")).toHaveText(
    [corpus.papers, corpus.results, corpus.trials, corpus.drugs, corpus.cancers, corpus.targets].map(n),
  );
  await expect(page.locator("#trace blockquote")).toContainText("86.6% (95% confidence interval [CI], 84.0 to 88.8)");
  await expect(page.locator("#start li")).toHaveCount(6);
});

test("the explanation opens from the keyboard and hovering moves nothing", async ({ page }) => {
  await page.goto(PATH);
  const info = page.getByRole("button", { name: "How the sentence is checked" });
  await info.focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("tooltip", { name: "How the sentence is checked" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip", { name: "How the sentence is checked" })).toBeHidden();

  const links = page.locator("#corpus td a, #start a");
  await expect(links).toHaveCount(12);
  const height = () => page.evaluate(() => document.documentElement.scrollHeight);
  const before = await height();
  for (const link of await links.all()) {
    await link.scrollIntoViewIfNeeded();
    const box = await link.boundingBox();
    await link.hover();
    expect(await link.boundingBox()).toEqual(box);
  }
  expect(await height()).toBe(before);
});

test("fits a 393px phone with every screenshot loaded", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(PATH);
  for (const id of ["corpus", "trace", "start"]) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    await expect(page.locator(`#${id}-title`)).toBeVisible();
  }
  const images = page.locator("main img");
  await expect(images).toHaveCount(2);
  for (const image of await images.all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBeGreaterThan(0);
    const box = await image.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(393);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  // The table stacks on a phone, so it never scrolls sideways.
  expect(await page.locator(".ex-table").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
});

for (const theme of ["light", "dark"] as const) {
  test(`the Evidence page passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto(PATH);
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(`img[src$="-${theme}.jpg"]`).first()).toBeVisible();
    await expectNoAxeViolations(page);
  });
}

test("every link resolves: pages, anchors and files here, pinned sources elsewhere", async ({ page, request }) => {
  await page.goto(PATH);
  await expect(page.locator("#start-title")).toBeAttached();
  const hrefs = await page.locator("a[href]").evaluateAll((links) => links.map((link) => link.getAttribute("href")!));
  const sources = await page.locator("main img").evaluateAll((imgs) => imgs.map((img) => img.getAttribute("src")!));
  const internal = [...new Set([...hrefs, ...sources].filter((href) => href.startsWith("/") || href.startsWith("#")))];
  const external = [...new Set(hrefs.filter((href) => /^[a-z]+:/i.test(href)))];
  expect(internal.length).toBeGreaterThan(5);
  expect(external.length).toBeGreaterThan(12);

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
    expect(["github.com", "onco.jlast.io", "pubmed.ncbi.nlm.nih.gov"], href).toContain(url.hostname);
    if (url.hostname === "github.com" && url.pathname.startsWith("/jasonLaster/OnCo/")) {
      // Source links name a full commit SHA, never a moving branch.
      expect(url.pathname, href).toMatch(/^\/jasonLaster\/OnCo\/(?:blob|tree)\/[0-9a-f]{40}(?:\/|$)/);
    }
  }
  expect(hrefs.some((href) => href.includes(sourceCommit))).toBe(true);
  const markdown = await request.get("/claims-explorer.md");
  expect(markdown.status()).toBe(200);
  expect(await markdown.text()).toContain("edition 23");
});
