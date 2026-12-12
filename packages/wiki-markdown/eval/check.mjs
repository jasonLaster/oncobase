import { chromium } from "@playwright/test";
import assert from "node:assert/strict";
const browser = await chromium.launch();
try {
  for (const width of [1200, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 820 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    for (const variant of ["Proposal", "Ink", "Tide"]) {
      await page.goto(
        new URL("../../../.local/mermaid/index.html", import.meta.url).href,
      );
      const original = await page.waitForSelector(
        "section:last-of-type figure svg",
      );
      await page.getByRole("button", { name: variant, exact: true }).click();
      if (variant !== "Proposal")
        await page.waitForFunction((el) => !el.isConnected, original);
      for (const theme of ["light", "dark"]) {
        if (theme === "dark")
          await page.getByRole("button", { name: "Dark" }).click();
        await page.waitForFunction(
          (theme) =>
            document.querySelectorAll(
              'figure[data-scheme="' + theme + '"]>svg, figure .mermaid-error',
            ).length === window.corpus.samples.length,
          theme,
        );
        const issues = await page.evaluate(() => {
          const issues = [];
          if (document.documentElement.scrollWidth > innerWidth)
            issues.push("page overflow");
          document.querySelectorAll("figure").forEach((figure, i) => {
            const svg = figure.querySelector("svg");
            if (!svg?.getBoundingClientRect().height)
              issues.push([i + 1, "missing SVG"]);
            for (const el of figure.querySelectorAll("foreignObject")) {
              const box = el.firstElementChild;
              if (
                box.scrollWidth > el.clientWidth + 1 ||
                box.scrollHeight > el.clientHeight + 1
              )
                issues.push([i + 1, "label overflow"]);
            }
            let right = -Infinity;
            for (const label of figure.querySelectorAll(".grid .tick text")) {
              if (getComputedStyle(label).visibility === "hidden") continue;
              const box = label.getBoundingClientRect();
              if (box.left < right) issues.push([i + 1, "date overlap"]);
              right = box.right;
            }
          });
          return issues;
        });
        console.log(
          variant,
          width,
          theme,
          await page.locator("figure svg").count(),
          "diagrams",
          issues,
        );
        assert.deepEqual(issues, []);
      }
      await page.getByRole("button", { name: "Compare" }).click();
      await page.getByRole("button", { name: "Fit width" }).click();
      assert.equal(
        await page.locator("div.mermaid-diagram svg").count(),
        await page.evaluate(
          () => window.corpus.samples.filter((s) => s.alternative).length,
        ),
      );
      assert.deepEqual(errors, []);
    }
    await page.close();
  }
} finally {
  await browser.close();
}
