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
  await expect(page.locator("#estimates button[aria-pressed=true]")).toContainText("CREATE-X");
  await page.getByRole("button", { name: "Translation" }).click();
  await expect(page.locator("#estimates button[aria-pressed=true]")).toHaveCount(0);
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
  await expect(page.locator("#certainty .ce-tier")).toHaveText(["High", "Moderate", "Low"]);
  await menu.selectOption("capecitabine");
  await expect(page.locator(".ce-sources")).toContainText("CREATE-X");
  await expect(page.getByLabel("Outcome", { exact: true })).toHaveValue("os");
  await page.goBack();
  await expect(menu).toHaveValue("carboplatin");
});

test("follow a disputed subgroup across sections without double-counting its trial", async ({ page }) => {
  await page.goto("/claims");
  const outcome = page.getByLabel("Outcome", { exact: true });
  await expect(page.locator('[data-node="result"]')).toHaveCount(3);
  await outcome.selectOption("dfs");
  await expect(page.locator('[data-node="result"]')).toHaveCount(4);
  await page.locator("#graph").getByRole("button", { name: /Preoperative subgroup/ }).click();
  await expect(page.getByRole("link", { name: "Read paper" })).toHaveAttribute("href", /PMC6968797\/#f3$/);
  await expect(page.locator("#estimate-notes")).toContainText("interval includes 1");
  await expect(page.locator(".ce-estimates button[aria-pressed=true]")).toHaveAccessibleName(/1.006/);
  await expect(page.locator("#node-notes")).toContainText("also count in the full trial");
  await expect(page.locator("#certainty .ce-tier")).toHaveText(["High", "Moderate", "Low", "Very low"]);
  await expect(page).toHaveURL(/result=geicam-ciboma-dfs-hr-neoadjuvant/);
  await outcome.selectOption("os");
  await expect(page).toHaveURL(/result=geicam-ciboma-os-hr-itt/);
  await expect(page.locator("#estimates button[aria-pressed=true]")).toHaveAccessibleName(/Full trial/);
  await expect(page.locator("#certainty")).toContainText("overall survival");
});

test("a selected source opens its actual impact report and matching command", async ({ page }) => {
  await page.goto("/claims");
  await page.getByLabel("Outcome", { exact: true }).selectOption("dfs");
  await page.locator("#graph").getByRole("button", { name: /^SYSUCC-001/ }).click();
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
    const sections = page.locator("#graph, #estimates, #certainty");
    await expect(sections.locator("h2")).toHaveText(["Evidence graph", "Trial estimates", "Certainty"]);
    const bounds = await sections.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
    expect(bounds[0].bottom).toBeLessThan(bounds[1].top);
    expect(bounds[1].bottom).toBeLessThan(bounds[2].top);
    await expect(page.getByRole("group", { name: "Evidence view" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "JSON" })).toHaveCount(0);
    await page.locator("#estimates button[aria-pressed]").first().click();
    await expect(graph.locator("[data-node][aria-pressed=true]")).toContainText("CREATE-X");
    await expect(page.locator("#estimate-notes")).toContainText("below 1");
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
    for (const path of ["/claims", "/claims?view=steps", "/claims/how-it-works"]) {
      await page.goto(path);
      await expect(page.locator("h1")).toBeVisible();
      await page.addScriptTag({ content: axe.source });
      await checkPage();
      if (path !== "/claims/how-it-works") {
        await page.getByLabel("Outcome", { exact: true }).selectOption("dfs");
        await page.locator("#estimates button[aria-pressed]").last().click();
        await page.getByLabel("Chemotherapy with pembrolizumab").check();
      } else {
        await page.getByRole("checkbox").first().check();
      }
      await checkPage();
    }
  });
}

test("the question and saved grade follow the example and outcome", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/claims");
  const context = page.locator(".ce-scenario");
  const picker = page.getByLabel("Choose a Claims example");
  await expect(page.locator("#estimate-notes")).toContainText("confidence interval");
  await expect(context).toContainText("without immunotherapy");
  await expect(context).toContainText("live longer?");
  await expect(page.locator(".ce-node .ce-tier")).toHaveText("Very low certainty");
  await page.getByLabel("Outcome", { exact: true }).selectOption("dfs");
  await expect(context).toContainText("recurrence or a second cancer");
  await expect(page.locator('[data-node="claim"]')).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(context).toContainText("recurrence or a second cancer");
  await picker.selectOption("olaparib");
  await expect(context).toContainText("BRCA1 or BRCA2");
  await expect(context).toContainText("placebo");
  await picker.selectOption("carboplatin");
  await expect(context).toContainText("before surgery");
  await expect(context).toContainText("event-free survival");
  await expect(page.locator(".ce-node .ce-tier")).toHaveText("Low certainty");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

test("a disputed estimate stays selected through the model, checks, impact and graph", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/claims");
  await page.getByLabel("Outcome", { exact: true }).selectOption("dfs");
  await page.locator("#graph").getByRole("button", { name: /Preoperative subgroup/ }).click();
  const line = page.getByRole("link", { name: "Evidence line" });
  const guide = page.getByRole("link", { name: "Technical walkthrough" }).first();
  const path = "/claims/how-it-works?example=capecitabine&result=geicam-ciboma-dfs-hr-neoadjuvant";
  await expect(guide).toHaveAttribute("href", path);
  await expect(line).toHaveAttribute("href", path + "#graph");
  await line.click();
  await expect(page.locator("#graph-title")).toBeInViewport();
  const code = page.locator(".ce-model code");
  await expect(code).toContainText("geicam-ciboma-dfs-hr-neoadjuvant");
  await expect(code).toContainText("disputes");
  await expect(page.locator("#validate legend")).toContainText("Preoperative subgroup");
  await expect(page.locator("#impact select")).toHaveValue("geicam-ciboma-dfs-hr-neoadjuvant");
  await page.getByLabel("Change the claim to overall survival").check();
  await expect(page.locator(".ce-report")).toContainText("The result measures disease-free survival");
  await page.locator("#graph").getByRole("button", { name: /^SYSUCC-001/ }).click();
  await expect(code).toContainText("supports");
  await expect(page.locator(".ce-report")).toContainText("All three checks pass");
  await expect(page.locator(".ce-terminal code")).toContainText("sysucc-001-dfs-hr-fas-10y");
  await page.locator("#impact select").selectOption("geicam-ciboma-os-hr-itt");
  await expect(code).toContainText("geicam-ciboma-os-hr-itt");
  await expect(page.getByLabel("Outcome", { exact: true })).toHaveValue("os");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await page.getByRole("link", { name: "Explore the graph" }).click();
  await expect(page.locator('[data-node][aria-pressed="true"]')).toContainText("GEICAM/CIBOMA");
  await expect(page.locator(".ce-scenario")).toContainText("live longer?");
});

test("the header holds only the site links, and section anchors keep one example in view", async ({ page }) => {
  await page.setViewportSize({ width: 890, height: 850 });
  await page.goto("/claims?example=olaparib");
  const links = page.getByRole("navigation", { name: "Main navigation" });
  await expect(links.getByRole("link")).toHaveText(["Knowledge Base", "Claims Engine"]);
  await expect(links.getByRole("link", { name: "Claims Engine" })).toHaveAttribute("aria-current", "page");
  for (const id of ["estimates", "certainty", "graph"]) {
    await page.evaluate((hash) => { location.hash = hash; }, id);
    await expect(page.locator(`#${id}-title`)).toBeInViewport();
    await expect(page.locator("#graph, #estimates, #certainty")).toHaveCount(3);
    await expect(page.getByLabel("Choose a Claims example")).toHaveValue("olaparib");
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
});

test("step by step connects a paper to the claim before revealing the graph", async ({ page }) => {
  await page.goto("/claims");
  await page.getByRole("link", { name: "Step by step" }).click();
  await expect(page.locator(".ft-hero")).toContainText("large randomized");
  await expect(page.locator("#argument")).toContainText("Ask your care team");
  await expect(page.locator(".ce-steps > li")).toHaveCount(6);
  await expect(page.locator("#question")).toContainText("live longer?");
  const result = page.locator("#result");
  await expect(result).toContainText("Hazard ratio 0.52");
  await expect(result.getByRole("link", { name: /CREATE-X/ })).toHaveAttribute("href", /28564564/);
  await expect(result.locator(".ce-evidence > b")).toHaveText("supports");
  await page.getByLabel("Outcome", { exact: true }).selectOption("dfs");
  await expect(page.locator("#question")).toContainText("recurrence or a second cancer");
  await expect(result).toContainText("Hazard ratio 0.58");
  await page.locator("#estimates").getByRole("button", { name: /Preoperative subgroup/ }).click();
  await page.getByRole("link", { name: /See step 2/ }).click();
  await expect(result.locator("h2")).toBeInViewport();
  await expect(result.locator(".ce-evidence > b")).toHaveText("disputes");
  await expect(result).toContainText("Hazard ratio 1.006");
  await expect(page.locator("#argument button[aria-pressed=true]")).toHaveAccessibleName(/Preoperative subgroup/);
  await page.getByRole("link", { name: "Evidence line" }).click();
  await expect(page.locator(".ce-model")).toContainText("geicam-ciboma-dfs-hr-neoadjuvant");
  await page.getByRole("link", { name: "Explore the graph" }).click();
  await expect(page.locator(".ce-steps #result")).toContainText("Hazard ratio 1.006");
  await page.getByRole("link", { name: "Graph first" }).click();
  await expect(page.locator(".ce-steps")).toHaveCount(0);
  await expect(page.locator("#graph button[aria-pressed=true]")).toHaveAccessibleName(/Preoperative subgroup/);
});

test("the numbered flow adapts to each example and fits narrow screens", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 790 });
  await page.goto("/claims?view=steps");
  for (const [id, estimate] of [["olaparib", "0.72"], ["carboplatin", "0.57"], ["capecitabine", "0.52"]]) {
    await page.getByLabel("Choose a Claims example").selectOption(id);
    await expect(page.locator("#result")).toContainText("Hazard ratio " + estimate);
    await expect(page).toHaveURL(/view=steps/);
    await expect(page.locator(".ce-steps #scope")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
  for (const width of [881, 960, 1101, 1151]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.getByRole("banner").getByRole("link", { name: "GitHub" })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  }
});

test("study context is available by hover or keyboard without changing the result", async ({ page, browserName }) => {
  await page.goto("/claims?view=steps");
  const info = page.locator("#result").getByRole("button", { name: "About CREATE-X" });
  const tip = page.getByRole("tooltip");
  await info.hover();
  await expect(tip).toContainText("910 people in the full trial");
  await expect(tip).toContainText("triple-negative subgroup");
  await tip.hover();
  await expect(tip).toBeVisible();
  await page.locator("#result h2").hover();
  await expect(tip).toHaveCount(0);
  await page.locator("#result a").first().focus();
  // Option+Tab includes buttons with the default macOS WebKit keyboard settings.
  await page.keyboard.press(browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab");
  await expect(info).toBeFocused();
  await expect(tip).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(page).toHaveURL(/claims\?view=steps$/);
});

test.describe("trial notes on a phone", () => {
  test.use({ hasTouch: true, viewport: { width: 320, height: 750 }, colorScheme: "dark" });
  test("a tap opens the right trial and leaves the graph and paper link alone", async ({ page }) => {
    await page.goto("/claims?view=steps");
    const tip = page.getByRole("tooltip");
    for (const [id, name, count] of [
      ["#result", "CREATE-X", "910"], ["#estimates", "SYSUCC-001", "443"], ["#certainty", "GEICAM/CIBOMA", "876"],
      ["#graph", "OlympiA", "1,836"], ["#graph", "BrighTNess", "634"],
    ]) {
      if (id === "#graph") await page.getByLabel("Choose a Claims example").selectOption(name === "OlympiA" ? "olaparib" : "carboplatin");
      const trigger = page.locator(id).getByRole("button", { name: "About " + name }).first();
      const url = page.url();
      await trigger.tap();
      await expect(tip).toContainText(name + " · " + count);
      await expect(tip).toBeInViewport({ ratio: 1 });
      expect(page.url()).toBe(url);
      expect(page.context().pages()).toHaveLength(1);
      await page.touchscreen.tap(6, 100);
      await expect(tip).toHaveCount(0);
      await trigger.tap();
      await trigger.tap();
      await expect(tip).toHaveCount(0);
    }
  });
});
