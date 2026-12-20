import { expect, test } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";
import snapshot from "../public/workbench/guided.json" with { type: "json" };

useMarketingSite();
const path = "/claims/workbench?trace=create-x";

test("trace links, pinned code, history and matrix", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 930 });
  await page.goto(path);
  const note = page.getByRole("article");
  await expect(note.locator("h2")).toHaveText("Does the effect carry over?");
  await note.getByText("[[Untested extrapolation]]", { exact: true }).click();
  await note.locator(".wb-code summary").first().click();
  await expect(note.locator("pre").first()).toContainText('status: "open"');
  await page.goBack();
  await expect(note.locator("h2")).toHaveText("Does the effect carry over?");
  await page.getByRole("button", { name: "PACIFIC", exact: true }).click();
  await note.getByText("[[ILD warning]]", { exact: true }).click();
  await expect(note).toContainText("ild-checkpoint");
  await page.getByRole("button", { name: "Matrix", exact: true }).click();
  await page.reload();
  await expect(note.locator("pre").first()).toBeVisible();
  await page.getByRole("searchbox").fill("35108059");
  await page.locator('[data-node="wave9h-pacific-os-hr"]').click();
  await expect(note).toContainText("35108059/wave9h-pacific-os-hr");
  await expect(note.locator("blockquote")).toContainText("Updated OS was consistent");
  const theme = page.getByRole("button", { name: "Dark theme" });
  const before = await theme.getAttribute("aria-pressed");
  await theme.click();
  await expect(theme).not.toHaveAttribute("aria-pressed", before!);
});

test("records stay reachable on mobile", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(path);
  await expect(page.locator(".wb")).toBeVisible();
  for (const trace of ["create-x", "pacific"]) {
    await page.getByRole("button", { name: trace.toUpperCase(), exact: true }).click();
    const entries = snapshot.records.filter((e) => e.trace === trace || e.trace === "shared");
    await expect(page.locator("[data-node]")).toHaveCount(entries.length);
    for (const e of entries) {
      await page.locator(`[data-node="${e.id}"]`).click();
      await expect(page.locator("article h2")).toHaveText(e.title);
      expect(await page.locator("article").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.getByText("↑ All layers").click();
    }
  }
});
for (const colorScheme of ["light", "dark"] as const)
  test(`workbench accessibility in ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(path);
    await expect(page.getByRole("article")).toBeVisible();
    await page.addScriptTag({ content: axe.source });
    const issues = await page.evaluate(async () =>
      (
        await (window as unknown as { axe: typeof axe }).axe.run(document, {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    );
    expect(issues).toEqual([]);
  });

test("expanded branches and field inspection survive overview switching", async ({ page }) => {
  await page.goto(path);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("Expand graph").click();
  await button("Expand Untested extrapolation").click();
  await button("Overview").click();
  await page.locator("[data-point]").filter({ hasText: "Untested extrapolation" }).click();
  await button("JSON").click();
  await page.locator(".wj-key").first().hover();
  await expect(page.getByRole("tooltip")).toContainText("$.");
  await button("Graph").click();
  await expect(button("Collapse Untested extrapolation")).toBeVisible();
  await button("Reset").click();
  await expect(button("Expand Untested extrapolation")).toBeVisible();
});

test("a shared URL restores nested selection, output layers and branch state", async ({ page, context }) => {
  await page.goto(path);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Expand graph");
  await click("Expand Untested extrapolation");
  await click("Overview");
  await expect(page.locator(".wg-overview section")).toHaveCount(3);
  await click("+ Compiler");
  await page.locator("[data-point]").filter({ hasText: "Untested extrapolation" }).click();
  const shared = await context.newPage();
  await shared.goto(page.url());
  await expect(shared.locator("article h2")).toHaveText("Untested extrapolation");
  await expect(shared.locator(".wg-overview section")).toHaveCount(4);
  await expect(shared.getByRole("button", { name: "✓ Compiler" })).toHaveAttribute("aria-pressed", "true");
  await shared.getByRole("button", { name: "Graph", exact: true }).click();
  await expect(shared.getByRole("button", { name: "Collapse Untested extrapolation" })).toBeVisible();
  await shared.getByRole("button", { name: "Reset" }).click();
  await expect(shared).not.toHaveURL(/[?&](open|focus)=/);
  await shared.close();
});

test("inspector links preserve selection and JSON state in browser history", async ({ page }) => {
  await page.goto(path);
  await page.getByRole("button", { name: "Expand graph" }).click();
  const note = page.getByRole("article");
  await expect(note.getByRole("heading", { name: /Referenced by/ })).toBeVisible();
  const initial = page.url();
  await note.locator(".wi-refs").getByText("Survival without IO", { exact: true }).click();
  await expect(note.locator("h2")).toHaveText("Survival without IO");
  await note.getByRole("button", { name: "JSON", exact: true }).click();
  await expect(page).toHaveURL(/panel=json/);
  const selected = page.url();
  await note.locator(".wj-key").first().focus();
  await expect(page.getByRole("tooltip")).toContainText("$.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(initial);
  await expect(note.locator("h2")).toHaveText("Does the effect carry over?");
  await page.goForward();
  await expect(page).toHaveURL(selected);
  await expect(note.getByRole("button", { name: "JSON", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.reload();
  await expect(note.locator("h2")).toHaveText("Survival without IO");
  await expect(note.locator(".wj-key").first()).toBeVisible();
});
