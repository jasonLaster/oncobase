// bun scripts/atlas-eval.mjs <Atlas preview origin>
// Read-only end-to-end check against the archived public runs. No model calls.
import { chromium } from "playwright";
import cases from "../src/atlas/cases.json" with { type: "json" };
import assert from "node:assert/strict";
const origin = new URL(process.argv[2]).origin;
const browser = await chromium.launch();
const results = [];
try {
  async function review(group) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      reducedMotion: "reduce",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(15000);
    await page.goto(origin + "/claims/workbench/v2");
    await page.locator(".center").waitFor();
    for (const scenario of group) {
      await page.getByLabel("Eval runs").selectOption(scenario.id);
      await page
        .locator(".ev-heading strong")
        .filter({ hasText: scenario.title })
        .waitFor();
      const panel = page.locator(".eval-body");
      await panel.locator(".arms").waitFor();
      const arms = await panel.locator(".arms button").count();
      assert(arms >= 2);
      const records = [...scenario.claims, scenario.decision];
      assert.equal(
        await panel.locator(".ev-trace section:first-child a").count(),
        records.length,
      );
      await panel.getByText("Compare", { exact: true }).click();
      await panel.locator(".compare-arms").waitFor();
      assert.equal(await panel.locator(".compare-arms section").count(), 2);
      await panel.getByText("Trace", { exact: true }).click();
      let match = false;
      for (const key of records) {
        const link = panel.locator(
          'a[href*="node=' + encodeURIComponent(key) + '"]',
        );
        if ((await link.getAttribute("aria-current")) !== "page")
          await link.click();
        await page.locator('.center[data-record="' + key + '"]').waitFor();
        if (
          scenario.claims.includes(key) &&
          (await panel
            .locator(".match-summary")
            .innerText({ timeout: 400 })
            .catch(() => "")
            .then((s) => s.includes("#")))
        )
          match = true;
      }
      await panel.getByText("Answer", { exact: true }).click();
      await panel.locator(".marks").waitFor();
      const answer = await panel.locator(".ev-scroll p").innerText();
      assert(answer.length > 0);
      await panel.getByText("Records", { exact: true }).click();
      await panel.locator(".read-records").waitFor();
      const linked = await panel
        .locator(".read-records a:not([target])")
        .count();
      const unresolved = await panel.locator(".read-records a[target]").count();
      assert.equal(
        linked + unresolved,
        await panel.locator(".read-records a").count(),
      );
      const result = {
        id: scenario.id,
        arms,
        claims: scenario.claims.length,
        match,
        linked,
        unresolved,
      };
      results.push(result);
      console.log(JSON.stringify(result));
    }
    await page.close();
    assert.deepEqual(errors, []);
  }
  await Promise.all(
    Array.from(new Set(cases.map((c) => c.name)), (name) =>
      review(cases.filter((c) => c.name === name)),
    ),
  );
  console.log(
    "Cases",
    results.length,
    "with a shared paper",
    results.filter((r) => r.match).length,
  );
} finally {
  await browser.close();
}
