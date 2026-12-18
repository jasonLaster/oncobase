import { expect, test } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";

useMarketingSite();

const path = "/claims/reasoning";

test("step through the argument and open each section", async ({ page }) => {
  await page.goto(path);
  await expect(page).toHaveTitle("Reasoning on imperfect evidence | Oncobase");
  await expect(page.locator("h1")).toContainText("evidence is imperfect");
  const steps = page.getByRole("group", { name: "Step through the argument" }).getByRole("button");
  await expect(steps).toHaveText(["1 Claims", "2 Assumptions", "3 Certainty", "4 Estimates", "5 Impact"]);
  await steps.nth(1).click();
  await expect(steps.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#graph-notes")).toContainText("typed assumption");
  await expect(page.locator('.cr-node[data-on="true"]')).toHaveCount(3);
  await page.locator(".cr-node", { hasText: "capecitabine-after-io-extrapolation-untested" }).click();
  await expect(page.locator("#graph-notes")).toContainText("Aimed at the assumption itself");
  await page.getByRole("link", { name: "Read step 2" }).click();
  await expect(page.locator("#transfer-title")).toBeInViewport();
});

test("resolving the aimed defeater lifts the grade, and each composed case moves the figure", async ({ page }) => {
  await page.goto(path + "#transfer");
  const verdict = page.locator("#transfer .ce-verdict");
  await expect(verdict).toContainText("Very low certainty");
  await page.getByLabel("Resolved (hypothetical)").check();
  await expect(verdict).toContainText("Low certainty");
  await expect(verdict).toContainText("indirectness −1");
  await page.getByLabel("Open, as recorded").check();
  await expect(verdict).toContainText("indirectness −2");

  const cases = page.locator(".cr-cases label");
  await expect(cases).toHaveCount(8);
  await cases.filter({ hasText: "ratio-holds-after-io" }).locator("input").check();
  await expect(page.locator(".cr-scale b")).toHaveCount(1);
  await cases.filter({ hasText: "ratio-reads-as-efs" }).locator("input").check();
  await expect(page.locator(".cr-scale u")).toHaveCount(1);
  await expect(page.locator(".cr-scale b")).toHaveCount(0);
  await expect(page.locator(".cr-table tbody tr")).toHaveCount(4);
  await expect(page.locator(".cr-proposal")).toContainText("Proposal.");
});

test("the impact picker shows each pinned report", async ({ page }) => {
  await page.goto(path + "#impact");
  const picker = page.locator("#impact select");
  await expect(page.locator(".ce-terminal code")).toHaveText("npx tsx scripts/reasoning/report.ts --impact create-x-dfs-hr-tnbc");
  await expect(page.locator("#impact dd").nth(3).locator("code")).toHaveText(["tnbc-card-capecitabine-dfs", "capecitabine-rcb2-efs-36m-composed"]);
  await picker.selectOption("mhrpos-tropics-os");
  await expect(page.locator(".ce-terminal code")).toContainText("--impact mhrpos-tropics-os");
  await expect(page.locator("#impact dd").nth(2)).toHaveText("None linked");
});

test("works with the keyboard alone", async ({ page }) => {
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
  const step = page.getByRole("button", { name: "3 Certainty" });
  await step.focus();
  await page.keyboard.press("Enter");
  await expect(step).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.locator(".cr-node").first()).toBeFocused();
  await page.keyboard.press("Space");
  await expect(page.locator("#graph-notes")).toContainText("CREATE-X");
  const tip = page.getByRole("button", { name: "More about Kinds and bindings" });
  await tip.focus();
  await expect(page.locator("[role=tooltip]", { hasText: "CLAIM_KINDS" })).toBeVisible();
  await page.getByLabel("Resolved (hypothetical)").focus();
  await page.keyboard.press("Space");
  await expect(page.locator("#transfer .ce-verdict")).toContainText("Low certainty");
  await page.locator("#impact select").focus();
  // Native select arrow behavior varies by platform. Type ahead to TROPiCS-02.
  await page.keyboard.press("t");
  await expect(page.locator(".ce-terminal code")).toContainText("--impact mhrpos-tropics-os");
});

test("fits a 393px phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto(path);
  for (const id of ["graph", "kinds", "transfer", "certainty", "compose", "impact"]) {
    await page.locator(`#${id}`).scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  const nodes = await page.locator(".cr-node").evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
  for (const r of nodes) {
    expect(r.left).toBeGreaterThanOrEqual(0);
    expect(r.right).toBeLessThanOrEqual(393);
    expect(r.height).toBeGreaterThanOrEqual(44);
  }
});

test("every link resolves", async ({ page, request }) => {
  await page.goto(path);
  await expect(page.locator("h1")).toBeVisible();
  const hrefs = await page.locator("a[href]").evaluateAll(els => [...new Set(els.map(el => (el as HTMLAnchorElement).href))]);
  expect(hrefs.length).toBeGreaterThan(20);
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
    // External sources: OnCo files at the pinned commit, PubMed records and the header's repository link.
    expect(href, href).toMatch(/^https:\/\/(github\.com\/jasonLaster\/OnCo\/blob\/33085788ae81cb294c227434490a7b5d82313398\/|pubmed\.ncbi\.nlm\.nih\.gov\/\d+\/$|github\.com\/jasonLaster\/oncobase$)/);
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
    await page.getByRole("button", { name: "4 Estimates" }).click();
    await page.getByLabel("Resolved (hypothetical)").check();
    await page.locator(".cr-cases input").nth(3).check();
    await check();
  });
}
