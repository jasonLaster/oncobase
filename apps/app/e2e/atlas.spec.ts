import { test, expect } from "@playwright/test";
import { useMarketingSite } from "./marketing";
useMarketingSite();
const path = "/claims/workbench/v2";
test("evidence, sibling results, filters and history", async ({ page }) => {
  await page.goto(path);
  const map = page.locator(".plot");
  await expect(map.getByText("Disputes")).toBeVisible();
  await page.getByRole("button", { name: /Reasoning/ }).click();
  await expect(page.locator(".tray")).toContainText("Indirectness");
  await map.getByText("GEICAM/CIBOMA", { exact: true }).click();
  await expect(page.locator("article")).toContainText(
    "Other results in this paper 16",
  );
  await page.getByRole("button", { name: "JSON" }).click();
  await expect(
    page.locator("pre b").filter({ hasText: "estimate" }).first(),
  ).toHaveAttribute("title", /Point estimate/);
  await map.locator("a").filter({ hasText: "Phase III Trial" }).click();
  await page
    .getByLabel("Filter Referenced by")
    .selectOption({ label: "Overall survival" });
  await expect(page).toHaveURL(/afterFilter=Overall/);
  await page.reload();
  await expect(map.getByText("Disease-free survival")).toHaveCount(0);
  await map.getByText("GEICAM/2003-11_CIBOMA/2004-01", { exact: true }).click();
  await expect(page.locator("article h1")).toContainText("GEICAM");
  await expect(map.locator("a .paper")).toHaveCount(3);
  await page.goBack();
  await expect(page.getByLabel("Filter Referenced by")).toHaveValue(
    "Overall survival",
  );
});
test("option selection, direct links and search", async ({ page }) => {
  await page.goto(
    path + "?node=decision:tnbc-residual/tnbc-residual-adjuvant-decision",
  );
  await page
    .getByText("Add adjuvant capecitabine", { exact: true })
    .first()
    .click();
  await expect(page.locator(".center")).toContainText(
    "Add adjuvant capecitabine",
  );
  await expect(page).toHaveURL(/option=opt-tnbc-adjuvant-capecitabine/);
  await page
    .getByLabel("Search Atlas")
    .fill("sacituzumab-adjuvant-effect-untested");
  await page
    .locator('.matches a[href*="claim%3Asacituzumab-adjuvant-effect-untested"]')
    .first()
    .click();
  await expect(page.locator("article")).toContainText(
    "Whether adjuvant sacituzumab",
  );
});

test("graph selection keeps the old view until data arrives and moves focus on the client", async ({
  page,
}) => {
  await page.goto(path);
  const center = page.locator(".center");
  await expect(center).toContainText(/capecitabine/i);
  const original = await page.locator(".atlas").elementHandle();
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  await page.route("**/api/query", async (route) => {
    if (route.request().postData()?.includes("getRevisionHistory")) await gate;
    await route.continue();
  });
  await page.evaluate(() => {
    const start = document.startViewTransition.bind(document);
    document.startViewTransition = (callback: any) => {
      const t = start(callback);
      t.ready.then(() => {
        document.body.dataset.moving = String(
          document
            .getAnimations()
            .some((a) =>
              (a.effect as KeyframeEffect).pseudoElement?.includes(
                "atlas-focus",
              ),
            ),
        );
      });
      return t;
    };
  });
  await page
    .locator(".plot")
    .getByText("GEICAM/CIBOMA", { exact: true })
    .click();
  await expect(page.locator("main")).toHaveAttribute("aria-busy", "true");
  await expect(center).toContainText(/capecitabine/i);
  unblock();
  await expect(center).toContainText("GEICAM/CIBOMA");
  await expect(page.locator("body")).toHaveAttribute("data-moving", "true");
  expect(await original?.evaluate((el) => el.isConnected)).toBe(true);
  await page.goBack();
  await expect(center).toContainText(/capecitabine/i);
});

test("archived trace follows graph links and both dividers persist", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(path + "?case=myeloma-bcma&node=claim:mm-karmma-pfs");
  await expect(page.locator(".ev-step").nth(10)).toContainText("get_claim");
  await expect(page.locator(".ev-read")).toHaveCount(2);
  for (const panel of ["sidebar", "footer"]) {
    const handle = page.getByRole("separator", { name: "Resize " + panel });
    const box = (await handle.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x - 64, y - 64, { steps: 6 });
    await page.mouse.up();
    const updated = (await handle.boundingBox())!;
    expect(
      panel === "sidebar" ? box.x - updated.x : box.y - updated.y,
    ).toBeGreaterThan(55);
  }
  await expect(page.locator(".arms button")).toHaveCount(0);
  await page.locator(".stack a").first().click();
  await expect(page.locator(".center")).toContainText("KarMMa");
  await expect(page).toHaveURL(/case=myeloma-bcma/);
  await page.reload();
  await expect(page.locator(".eval-body")).toBeVisible();
  expect((await page.locator("aside").boundingBox())!.width).toBeGreaterThan(
    480,
  );
  expect(
    (await page.locator(".eval-body").boundingBox())!.height,
  ).toBeGreaterThan(340);
});

test("a claim in the eval panel centers in the available graph space", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(
    path +
      "?node=entity%3Apaper-ciltacabtagene-autoleucel-multiple-myeloma-front-immunol-2022&case=myeloma-bcma",
  );
  const claim = page.locator('.ev-trace a[href*="mm-cartitude-pfs"]');
  await claim.click();
  const center = page.locator(".center");
  await expect(center).toHaveAttribute("data-record", "claim:mm-cartitude-pfs");
  const offset = () =>
    center.evaluate((el) => {
      const card = el.getBoundingClientRect(),
        viewport = el.closest(".map-scroll")!.getBoundingClientRect();
      return Math.abs(
        card.top + card.height / 2 - viewport.top - viewport.height / 2,
      );
    });
  await expect.poll(offset).toBeLessThan(2);
  await page.locator(".map-scroll").evaluate((el) => {
    el.scrollTop = 0;
  });
  await claim.click();
  await expect.poll(offset).toBeLessThan(2);
  await expect(page).toHaveURL(/case=myeloma-bcma/);
  await page.goBack();
  await expect(center).toHaveAttribute(
    "data-record",
    /^entity:paper-ciltacabtagene/,
  );
});

test("CARTITUDE-4 and its updated paper each occupy one side of the graph", async ({
  page,
}) => {
  const paper = "entity:paper-cartitude-4-os-lancet-oncol-2026";
  await page.goto(path + "?node=" + paper + "&case=myeloma-bcma");
  const trial = page.locator('.plot [data-record="entity:cartitude-4"]');
  await expect(trial).toHaveCount(1);
  await expect(page.locator(".branch:first-of-type .trial")).toHaveCount(1);
  await expect(page.locator(".branch:last-of-type .result")).toHaveCount(2);
  await trial.click();
  await expect(page.locator(".center")).toHaveAttribute(
    "data-record",
    "entity:cartitude-4",
  );
  await expect(
    page.locator('article a[href*="paper-cartitude-4-os-lancet-oncol-2026"]'),
  ).toHaveCount(1);
});

test("reciprocal company and drug links appear once across all pages", async ({
  page,
}) => {
  await page.goto(path + "?node=entity:nct06577025&case=myeloma-bcma");
  await expect(page.locator(".center")).toHaveAttribute(
    "data-record",
    "entity:nct06577025",
  );
  await expect(page.locator(".branch:last-of-type")).toContainText(
    "No additional backlinks",
  );
  const ids = [];
  for (let i = 0; i < 4; i++) {
    if (i) await page.getByRole("button", { name: "Next References" }).click();
    await expect(page.locator(".branch:first-of-type .pager")).toContainText(
      4 * i + 1 + "–",
    );
    ids.push(
      ...(await page
        .locator(".branch:first-of-type .node")
        .evaluateAll((nodes) =>
          nodes.map((n) => n.getAttribute("data-record")),
        )),
    );
  }
  expect(ids).toHaveLength(13);
  expect(new Set(ids).size).toBe(13);
  expect(ids).toEqual(
    expect.arrayContaining([
      "entity:johnson-johnson",
      "entity:bortezomib",
      "entity:ciltacabtagene-autoleucel",
      "entity:daratumumab",
      "entity:lenalidomide",
      "entity:talquetamab",
      "entity:teclistamab",
    ]),
  );
  await expect(page.locator(".ev-step").nth(8)).toHaveAttribute(
    "data-match",
    "true",
  );
});

test("call 9 opens the requested claim separately from its trial evidence", async ({
  page,
}) => {
  await page.goto(path + "?node=entity%3Anct06577025&case=myeloma-bcma");
  const row = page.locator(".ev-step").filter({ hasText: /^#9\D/ });
  const center = page.locator(".center");
  await row.locator(".ev-target a").click();
  await expect(center).toHaveAttribute(
    "data-record",
    "claim:mm-no-bcma-head-to-head",
  );
  await expect(page).toHaveURL(/node=claim%3Amm-no-bcma-head-to-head/);
  await expect(row).toHaveAttribute("data-target", "true");
  await expect
    .poll(() =>
      center.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          v = el.closest(".map-scroll")!.getBoundingClientRect();
        return Math.hypot(
          r.x + r.width / 2 - v.x - v.width / 2,
          r.y + r.height / 2 - v.y - v.height / 2,
        );
      }),
    )
    .toBeLessThan(2);
  await expect(row).not.toContainText("NCT06577025");
  await expect(page.locator(".ev-tabs button")).toHaveText([
    "Question",
    "Trace",
    "Answer",
  ]);
});

test("guided trace shows search and decision inputs", async ({ page }) => {
  await page.goto(
    path +
      "?node=entity%3Anct06577025&case=myeloma-bcma&arm=bare&review=Compare",
  );
  const searches = page
    .locator(".ev-step")
    .filter({ hasText: "search_claims" });
  await expect(searches.nth(1)).toContainText("kind absence");
  await expect(searches.nth(1).locator("q")).toHaveText("myeloma BCMA");
  await expect(searches.nth(1)).not.toContainText("query");
  await expect(page.locator(".ev-tabs")).not.toContainText("Compare");
  const calls = page.locator(".ev-step");
  await expect(page.locator(".ev-index, .ev-phase")).toHaveCount(0);
  await expect(calls.nth(13)).toContainText("mm-cartitude");
  await calls.nth(13).locator("button").hover();
  await expect(calls.nth(13).getByRole("tooltip")).toBeVisible();
  await expect(calls.nth(16)).toContainText("PMID 41519141");
  await expect(calls.nth(16)).toContainText("PMID 37272512");
  await expect(calls.nth(21).locator(".ev-filter")).toHaveText(
    "Find in response option",
  );
  await expect(calls.nth(22).locator(".ev-filter")).toHaveText(
    "Input lookup prior",
  );
  await calls.nth(31).locator("summary").click();
  await expect(calls.nth(31)).toContainText(
    "bortezomib, daratumumab, lenalidomide",
  );
  await expect(calls.nth(31)).toContainText("age 66");
  const aligned = await page
    .locator(".ev-link")
    .evaluateAll(
      (links) =>
        links.length > 0 &&
        links.every(
          (a) =>
            Math.abs(
              a.querySelector("svg")!.getBoundingClientRect().top -
                a.querySelector("span")!.getBoundingClientRect().top,
            ) < 5,
        ),
    );
  expect(aligned).toBe(true);
});
test("claim evidence, eval tabs and markdown formatting work across cases", async ({
  page,
}) => {
  await page.goto(path + "?node=claim%3Amm-bcma-choice&case=myeloma-bcma");
  await expect(page.locator(".cs-gap")).toContainText(
    "no reported randomised comparison",
  );
  await expect(page.locator(".cs")).toContainText("HR 0.29");
  await expect(page.locator(".ev-tabs button")).toHaveText([
    "Question",
    "Trace",
    "Answer",
  ]);
  await expect(page.getByRole("button", { name: "Trace", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByRole("button", { name: "Question", exact: true }).click();
  await expect(page.locator(".ev-md p").first()).toContainText("BCMA drug");
  await expect(page.locator(".ev-md h4")).toHaveText("Synthetic patient chart");
  await expect(page.locator(".ev-md h5").first()).toHaveText(
    "Hematology history",
  );
  await page.getByRole("button", { name: "Answer", exact: true }).click();
  await expect(page.locator(".ev-md h3").first()).toContainText(
    "Reconciling your BCMA history",
  );
  await expect(page.locator(".ev-md table")).toHaveCount(1);
  await expect(page.locator(".ev-md")).not.toContainText("###");
  await page.getByRole("button", { name: "Trace", exact: true }).click();
  await expect(page.locator(".ev-trace")).toBeVisible();
  await page.goto(
    path +
      "?node=decision%3Atnbc-residual%2Ftnbc-residual-adjuvant-decision&case=plan-slot&review=Answer",
  );
  await expect(page.locator(".ev-md pre code")).toContainText('"contingent"');
  await page.goto(
    path + "?node=card%3Amyeloma-treatment-decision%2Fmm-cilta-cel",
  );
  await expect(page.locator(".cc")).toContainText("CARTITUDE-4");
  await page.locator(".cc summary").first().click();
  const cards = page.locator(".cc-picker>div a");
  await expect(cards).toHaveCount(11);
  await cards.filter({ hasText: /ide-cel/i }).first().click();
  await expect(page.locator(".cc")).toContainText("13.8 months");
  await expect(page.locator(".cc")).toContainText("no clear difference");
  await page.locator(".cc summary").nth(1).click();
  await expect(page.locator(".cc details[open]")).toContainText("interval");
  await page.reload();
  await expect(page.locator(".cc")).toContainText("13.8 months");
});

test("patient guide connects the case, three discussed options, findings and full model", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(path);
  await page.getByLabel("Eval runs").selectOption("myeloma-bcma");
  await expect(page.locator(".vr h1")).toContainText("BCMA");
  await expect(page.locator(".plot .node[data-record^='card:']")).toHaveCount(
    3,
  );
  await expect(page.locator(".vr")).toContainText("never received it");
  await page.getByRole("button", { name: "Evidence", exact: true }).click();
  await expect(page.locator(".plot")).toContainText("Model outputs 11");
  await page.locator("aside nav a").click();
  await page.locator(".plot .node[data-record^='card:']").nth(1).click();
  await expect(page.locator(".vr-back ~ h2")).toHaveText("Ide-cel");
  await expect(page.locator(".vr a[href*='node=card']")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to your report" }).click();
  await page.locator(".vr-compare a").filter({ hasText: "Cilta-cel" }).click();
  await expect(page.locator(".center")).toHaveAttribute(
    "data-record",
    /mm-cilta-cel$/,
  );
  await page.locator(".vr summary").first().click();
  await expect(page.locator(".vr-finding").first()).toContainText("0.29");
  await page.locator(".vr-finding").first().click();
  await expect(page.locator(".center")).toHaveAttribute(
    "data-record",
    "claim:mm-cartitude-pfs",
  );
  await page.goBack();
  await expect(page.locator(".vr-back ~ h2")).toHaveText("Cilta-cel");
  await page.reload();
  await expect(page.locator(".vr-back ~ h2")).toHaveText("Cilta-cel");
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await expect(page.locator("article pre")).toContainText("mm-cilta-cel");
  await page.locator("aside nav a").click();
  await expect(page.locator(".vr-back ~ h2")).toHaveText("Cilta-cel");
});

test("the patient guide comes first on a phone and links back from an option", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    path +
      "?case=myeloma-bcma&node=decision%3Amyeloma-treatment%2Fmyeloma-treatment-decision",
  );
  await expect(page.locator(".vr h1")).toBeInViewport();
  expect((await page.locator(".vr").boundingBox())!.width).toBeGreaterThan(350);
  await page.locator(".vr-compare a").last().click();
  await expect(page.locator(".vr-back ~ h2")).toHaveText("Elranatamab");
  await page.getByText("Back to your report", { exact: false }).click();
  await expect(page.locator(".vr h1")).toBeInViewport();
  expect(
    await page
      .locator(".vr")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test("a different case cannot display the myeloma narrative", async ({
  page,
}) => {
  await page.goto(
    path +
      "?case=gastric-pdl1&node=decision%3Amyeloma-treatment%2Fmyeloma-treatment-decision",
  );
  await expect(page.locator(".center")).toHaveAttribute(
    "data-record",
    "decision:myeloma-treatment/myeloma-treatment-decision",
  );
  await expect(page.locator(".vr,aside nav a")).toHaveCount(0);
  await expect(page.locator("aside nav")).toContainText("Summary");
});

test("the visit explains its evidence inline and preserves chart navigation", async ({
  page,
}) => {
  await page.goto(
    path +
      "?case=myeloma-bcma&node=decision%3Amyeloma-treatment%2Fmyeloma-treatment-decision",
  );
  await expect(page.locator(".vr-compare a")).toHaveCount(3);
  await expect(page.getByText(/We found no reported randomized/)).toBeVisible();
  await expect(page.locator(".vr details")).toHaveCount(0);
  await page.locator(".vr-source").click();
  await expect(page.locator(".vr-chart")).toContainText("Transfer summary");
  await page.locator(".vr-back").click();
  await expect(page.locator(".vr-source")).toBeVisible();
  await page.goForward();
  await expect(page.locator(".vr-chart")).toBeVisible();
  await page.reload();
  await expect(page.locator(".vr-chart")).toContainText("Family research");
  await page.goBack();
  await expect(page.locator(".vr-source")).toBeVisible();
});

test("backlinks scroll independently and respect reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(path + "?node=entity:multiple-myeloma");
  const list = page.getByRole("region", { name: "Referenced by" });
  await expect(list).toBeVisible();
  const center = await page.locator(".center").boundingBox();
  await list.press("End");
  await expect(list.locator("a").last()).toBeInViewport({ ratio: 0.95 });
  await list.press("Home");
  await expect(list.locator("a").first()).toBeInViewport({ ratio: 0.95 });
  await expect(list.locator(".node").nth(4)).not.toHaveCSS("opacity", "1");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(list).toHaveCSS("scroll-behavior", "auto");
  await expect(list.locator(".node").nth(4)).toHaveCSS("opacity", "1");
  expect(await page.locator(".center").boundingBox()).toEqual(center);
});
