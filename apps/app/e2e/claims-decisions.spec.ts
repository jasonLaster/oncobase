import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";

useMarketingSite();

const results = (page: Page, status: "applies" | "undetermined") =>
  page.locator(`.cd-results .cd-card[data-status=${status}] > strong`);

async function axeViolations(page: Page) {
  return page.evaluate(async () => {
    const checker = (window as unknown as { axe: typeof axe }).axe;
    const report = await checker.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      resultTypes: ["violations"],
    });
    return report.violations.map(({ id, nodes }) => [id, nodes.map((node) => node.target)]);
  });
}

test("answer the stage III lung aid with the keyboard and take the questions to clinic", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/claims/decisions");
  await expect(page).toHaveTitle("Where the claims meet your options | Oncobase");
  await expect(page.locator("h1")).toHaveText("Where the claims meet your options.");
  await expect(page.getByRole("navigation", { name: "Claims engine pages" }).getByRole("link", { name: "Decisions" })).toHaveAttribute("aria-current", "page");
  const checklist = page.locator(".cd-checklist ol");

  // The starting answers leave PD-L1 unknown: two durvalumab options wait on it.
  await expect(results(page, "undetermined")).toHaveText([
    /within the NICE indication/,
    /below the European tumour staining threshold/,
  ]);
  await expect(page.locator(".cd-results .cd-depends").first()).toHaveText("Waiting on: PD-L1 tumour proportion score");
  await expect(checklist.locator("li").first()).toHaveText("What is my PD-L1 tumour proportion score? It decides 2 options.");

  // Arrow keys move within a radio group; the result regroups from the compiled table.
  const pdl1 = page.getByRole("group", { name: "PD-L1 tumour proportion score" });
  await pdl1.getByLabel("Not known yet").focus();
  await page.keyboard.press("ArrowUp");
  await expect(pdl1.getByLabel("Below 1%")).toBeChecked();
  await expect(results(page, "undetermined")).toHaveCount(0);
  await expect(results(page, "applies")).toContainText([/below the European tumour staining threshold/]);
  await expect(checklist.locator("li").first()).not.toContainText("What is my");

  const driver = page.getByRole("group", { name: "EGFR or ALK result" });
  await driver.getByLabel("EGFR exon 19 deletion or L858R").check();
  await expect(results(page, "applies")).toContainText([/Osimertinib after definitive platinum chemoradiotherapy/]);

  // A stated safety fact flags the osimertinib option and adds a clinic question.
  await page.getByLabel("History of interstitial lung disease or pneumonitis").press("Space");
  await expect(page.locator(".cd-results .cd-alert")).toContainText("Review first: osimertinib after lung inflammation (ild-labelled)");
  await expect(checklist).toContainText("Should that be reviewed before osimertinib?");

  // The trial summary opens from the keyboard, inside the list, with its source.
  const summary = page.locator(".cd-card summary").first();
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".cd-card details[open]").first()).toContainText("For.");

  const copy = page.getByRole("button", { name: "Copy the questions" });
  await copy.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("Should that be reviewed before osimertinib?");
  expect(copied).toContain("EGFR or ALK result: EGFR exon 19 deletion or L858R");

  await page.getByRole("button", { name: "Clear my answers" }).press("Enter");
  await expect(pdl1.getByLabel("Not known yet")).toBeChecked();
  await expect(page.getByLabel("History of interstitial lung disease or pneumonitis")).not.toBeChecked();
  await expect(results(page, "undetermined")).toHaveCount(2);

  // The local guidance section answers "Below 1%" in the aid for the reader.
  await page.getByRole("button", { name: "Answer “Below 1%” in the aid" }).click();
  await expect(pdl1.getByLabel("Below 1%")).toBeChecked();
  await expect(page.locator("#aid")).toBeInViewport();
});

test("every link on the decisions page resolves", async ({ page, request }) => {
  await page.goto("/claims/decisions");
  await expect(page.locator("h1")).toBeVisible();
  await page.locator("details").evaluateAll(nodes => nodes.forEach(node => ((node as HTMLDetailsElement).open = true)));
  const hrefs = await page.locator("a[href]").evaluateAll(nodes => nodes.map(node => (node as HTMLAnchorElement).href));
  expect(hrefs.length).toBeGreaterThan(25);
  const origin = new URL(page.url()).origin;
  for (const href of new Set(hrefs)) {
    const url = new URL(href);
    if (url.origin === origin) {
      if (url.hash && url.pathname === "/claims/decisions") {
        expect(await page.locator(`[id="${url.hash.slice(1)}"]`).count(), href).toBe(1);
        continue;
      }
      expect((await request.get(href)).status(), href).toBe(200);
      continue;
    }
    // External sources are not fetched in CI. Pin their shape instead.
    expect(url.protocol, href).toBe("https:");
    if (url.hostname === "github.com") expect(url.pathname, href).toMatch(/^\/jasonLaster\/(OnCo\/(blob|tree)\/(49af03d02432be8b8d74f305b08f19ea49f93534|36f4e04d47e05e76a63b8727974ad7c6ec5d7f08)(\/|$)|oncobase$)/);
    else if (url.hostname === "onco.jlast.io") expect(url.pathname, href).toMatch(/^\/(slices|tools)(\/|$)/);
    else expect(["pubmed.ncbi.nlm.nih.gov", "europepmc.org", "pmc.ncbi.nlm.nih.gov", "www.nice.org.uk", "www.ema.europa.eu", "onco.jlast.io", "doi.org"], href).toContain(url.hostname);
  }
});

test("the decisions page fits a 393 px phone", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/claims/decisions");
  await expect(page.locator("h1")).toBeVisible();
  await page.getByRole("group", { name: "EGFR or ALK result" }).getByLabel("EGFR exon 19 deletion or L858R").check();
  await page.getByLabel("History of interstitial lung disease or pneumonitis").check();
  await page.locator("details").evaluateAll(nodes => nodes.forEach(node => ((node as HTMLDetailsElement).open = true)));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

for (const theme of ["dark", "light"] as const) {
  test(`the decisions page passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/claims/decisions");
    await expect(page.locator("h1")).toBeVisible();
    await page.addScriptTag({ content: axe.source });
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole("group", { name: "PD-L1 tumour proportion score" }).getByLabel("Below 1%").check();
    await page.getByLabel("History of interstitial lung disease or pneumonitis").check();
    await page.locator("details").evaluateAll(nodes => nodes.forEach(node => ((node as HTMLDetailsElement).open = true)));
    expect(await axeViolations(page)).toEqual([]);
  });
}
