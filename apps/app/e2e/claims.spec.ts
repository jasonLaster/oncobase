import { expect, test } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";

useMarketingSite();

test("the Features tour opens a public claim with a source and a technical walkthrough", async ({ page }) => {
  await page.goto("/features");
  await page.getByRole("link", { name: "Explore the Claims engine" }).click();
  await expect(page).toHaveTitle(/Claims engine/);
  await page.getByRole("link", { name: "Explore the graph" }).click();
  await expect(page.locator("#graph-title")).toBeInViewport();
  await page.locator('[data-node="result"]').first().press("Enter");
  await expect(page.locator("#node-notes")).toContainText("0.52");
  await expect(page.getByRole("link", { name: "Read paper" })).toHaveAttribute("href", "https://pubmed.ncbi.nlm.nih.gov/28564564/");
  await page.getByRole("button", { name: "JSON" }).click();
  const fields = page.getByRole("textbox", { name: "Selected JSON fields" });
  await expect(fields).toHaveValue(/create-x-os-hr-tnbc/);
  await page.getByRole("button", { name: "Translation" }).click();
  await expect(fields).toHaveValue(/capecitabine-os-residual-tnbc-without-io/);
  await page.getByRole("button", { name: "Graph", exact: true }).click();
  await expect(page.locator('[data-node="translation"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#node-notes")).toContainText("assumes the relative effect carries over");
  await page.getByLabel("Chemotherapy with pembrolizumab").check();
  await expect(page.locator(".ce-verdict")).toContainText("An assumption is required");
  await page.getByLabel("Chemotherapy alone").check();
  await expect(page.locator(".ce-verdict")).toContainText("Prior treatment matches");
  await page.getByRole("link", { name: "Technical walkthrough" }).first().click();
  await expect(page).toHaveURL(/\/claims\/how-it-works$/);
  await expect(page.locator(".ce-model")).toContainText("randomized-subgroup");
});

test("switch examples in place and keep the selection across pages", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/claims");
  const menu = page.getByRole("combobox", { name: "Choose a Claims example" });
  await expect(menu.locator("option")).toHaveText(["Capecitabine", "Olaparib", "Carboplatin"]);
  await menu.focus();
  // Native select arrow behavior varies by platform. Type ahead to Olaparib.
  await menu.press("o");
  await expect(page.locator(".ce-sources")).toContainText("OlympiA");
  await expect(page.locator("#graph")).not.toContainText("CREATE-X");
  await page.getByRole("link", { name: "Technical walkthrough" }).first().click();
  await expect(menu).toHaveValue("olaparib");
  await expect(page.locator(".ce-model")).toContainText("olympia-os-hr-itt-2026");
  await page.getByRole("checkbox").first().check();
  await menu.selectOption("carboplatin");
  await expect(page.locator(".ce-report")).toContainText("All three checks pass");
  await expect(page.locator(".ce-terminal")).toContainText("brightness-efs-hr");
  await page.getByRole("link", { name: "Explore the graph" }).click();
  await expect(menu).toHaveValue("carboplatin");
  await expect(page.locator(".ce-sources")).toContainText("BrighTNess");
  await page.getByLabel("Add carboplatin and veliparib").check();
  await expect(page.locator(".ce-verdict")).toContainText("Two drugs changed");
  await page.getByRole("button", { name: "Certainty" }).click();
  await expect(page.locator(".ce-tier")).toHaveText(["High", "Moderate", "Low"]);
  await menu.selectOption("capecitabine");
  await expect(page.locator(".ce-sources")).toContainText("CREATE-X");
  await expect(page.getByLabel("Outcome", { exact: true })).toHaveValue("os");
  await page.goBack();
  await expect(menu).toHaveValue("carboplatin");
});

test("follow a disputed subgroup across views without double-counting its trial", async ({ page }) => {
  await page.goto("/claims");
  const outcome = page.getByLabel("Outcome", { exact: true });
  await expect(page.locator('[data-node="result"]')).toHaveCount(3);
  await outcome.selectOption("dfs");
  await expect(page.locator('[data-node="result"]')).toHaveCount(4);
  await page.getByRole("button", { name: /Preoperative subgroup/ }).click();
  await expect(page.getByRole("link", { name: "Read paper" })).toHaveAttribute("href", /PMC6968797\/#f3$/);
  await page.getByRole("button", { name: "Estimates" }).click();
  await expect(page.locator(".ce-estimates button[aria-pressed=true]")).toContainText("1.006");
  await expect(page.locator("#node-notes")).toContainText("also count in the full trial");
  await page.getByRole("button", { name: "Certainty" }).click();
  await expect(page.locator(".ce-tier")).toHaveText(["High", "Moderate", "Low", "Very low"]);
  await page.getByRole("button", { name: "JSON" }).click();
  const fields = page.getByLabel("Selected JSON fields");
  await expect(fields).toHaveValue(/geicam-ciboma-dfs-hr-neoadjuvant/);
  await outcome.selectOption("os");
  await expect(fields).toHaveValue(/geicam-ciboma-os-hr-itt/);
});

test("a selected source opens its actual impact report and matching command", async ({ page }) => {
  await page.goto("/claims");
  await page.getByLabel("Outcome", { exact: true }).selectOption("dfs");
  await page.getByRole("button", { name: /SYSUCC-001/ }).click();
  await page.getByRole("link", { name: "Trace impact" }).click();
  await expect(page.locator("#impact-title")).toBeInViewport();
  const picker = page.locator("#impact select");
  await expect(picker).toHaveValue("sysucc-001-dfs-hr-fas-10y");
  await expect(page.locator(".ce-impact dd").first().locator("code")).toHaveCount(3);
  await expect(page.locator(".ce-terminal code")).toContainText("--impact sysucc-001-dfs-hr-fas-10y");
  await picker.selectOption("create-x-os-hr-tnbc");
  await expect(page.locator(".ce-impact dd").first().locator("code")).toHaveCount(1);
  await expect(page.locator(".ce-terminal code")).toContainText("--impact create-x-os-hr-tnbc");
});

test("the local checks are independent and reversible", async ({ page }) => {
  await page.goto("/claims/how-it-works");
  const report = page.locator(".ce-report");
  const toggles = page.getByRole("checkbox");
  await expect(report).toContainText("All three checks pass");
  for (const [index, message] of ["missing result", "endpoint difference", "already depends on it"].entries()) {
    await toggles.nth(index).check();
    await expect(report).toContainText(message);
    await expect(report.locator('[data-gap="true"]')).toHaveCount(index + 1);
  }
  for (const toggle of await toggles.all()) await toggle.uncheck();
  await expect(report).toContainText("All three checks pass");
  await page.getByRole("button", { name: "Copy command" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  await page.getByRole("link", { name: "Explore the graph" }).click();
  await expect(page.locator("#graph-title")).toBeVisible();
});

for (const width of [320, 393, 800, 801, 1440]) {
  test(`the evidence graph fits at ${width}px and stays clear of its explanation`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await page.goto("/claims");
    const graph = page.locator("#graph");
    await expect(graph).toBeVisible();
    const rects = await graph.locator(".ce-node, #node-notes").evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().toJSON()));
    expect(rects).toHaveLength(7);
    for (const [i, rect] of rects.entries()) {
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(width);
      expect(rect.height).toBeGreaterThanOrEqual(44);
      for (const other of rects.slice(i + 1)) {
        expect(Math.max(other.left - rect.right, rect.left - other.right,
          other.top - rect.bottom, rect.top - other.bottom)).toBeGreaterThanOrEqual(8);
      }
    }
    await page.locator('[data-node="option"]').click();
    await expect(page.locator("#node-notes")).toContainText("benefits, harms");
    await page.getByRole("button", { name: "JSON" }).click();
    await expect(page.getByLabel("Selected JSON fields")).toHaveValue(/opt-tnbc-adjuvant-capecitabine/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`Claims pages and demo states pass accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    async function checkPage() {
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
    for (const path of ["/claims", "/claims/how-it-works"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await page.addScriptTag({ content: axe.source });
      await checkPage();
      if (path === "/claims") {
        await page.getByLabel("Outcome", { exact: true }).selectOption("dfs");
        for (const name of ["Estimates", "Certainty"]) {
          await page.getByRole("button", { name, exact: true }).click();
          await checkPage();
        }
        await page.getByRole("button", { name: "JSON" }).click();
        await page.getByLabel("Chemotherapy with pembrolizumab").check();
      } else {
        await page.getByRole("checkbox").first().check();
      }
      await checkPage();
    }
  });
}
