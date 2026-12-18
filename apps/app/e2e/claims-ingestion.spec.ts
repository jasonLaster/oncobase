import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import hub from "../src/pages/claims-hub-snapshot.json" with { type: "json" };
import snapshot from "../src/pages/claims-ingestion-snapshot.json" with { type: "json" };
import { useMarketingSite } from "./marketing";

useMarketingSite();

const onco = "https://github.com/jasonLaster/OnCo/";
const pinned = snapshot.source.commit;
const num = (value: number) => value.toLocaleString("en-US");

async function axeViolations(page: Page) {
  await page.addScriptTag({ content: axe.source });
  return page.evaluate(async () => {
    const report = await (window as unknown as { axe: typeof axe }).axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
      resultTypes: ["violations"],
    });
    return report.violations.map(({ id, nodes }) => [id, nodes.map(node => node.target)]);
  });
}

test("the page shows the overview's counts, one paper in five steps and the record translation reads", async ({ page }) => {
  await page.goto("/claims/ingestion");
  await expect(page).toHaveTitle("From a paper to a verified result | Oncobase");
  // Same commit and counts as the /claims overview, each linked to its Explorer data.
  expect(pinned).toBe(hub.sourceCommit);
  const totals = page.locator(".ci-totals > div");
  await expect(totals.locator("dd:not(.ci-data)")).toHaveText([
    num(hub.figures.find(f => f.id === "full-text-papers")!.value),
    num(hub.figures.find(f => f.id === "results")!.value),
    num(hub.counts["ledger-runs"]),
  ]);
  for (const link of await totals.locator("a").all()) await expect(link).toHaveAttribute("href", /^https:\/\/onco\.jlast\.io\/(catalog\?kind=paper|ingest)$/);
  const steps = page.locator("#steps tbody tr");
  await expect(steps.locator("th")).toHaveText(["1Select", "2Read", "3Extract", "4Verify", "5Audit"]);
  await expect(steps.nth(2)).toContainText(`${snapshot.values.results} results`);
  await expect(steps.nth(3)).toContainText(`${snapshot.values.verify_matched} of ${snapshot.values.verify_spans} found`);
  for (const row of await steps.all()) await expect(row.locator("td a").first()).toHaveAttribute("href", /^https:\/\/github\.com\/jasonLaster\/OnCo\//);
  const fields = page.locator("#record tbody tr");
  await expect(fields).toHaveCount(4);
  await expect(fields.first()).toContainText(`${snapshot.record.n} men`);
});

test("break a verified quote with the keyboard, and nothing else on the page moves", async ({ page }) => {
  await page.goto("/claims/ingestion");
  const verdict = page.locator(".ci-verdict");
  await expect(verdict).toContainText("matched-supplement");
  const toggle = page.getByRole("button", { name: "Change 0.802 to 0.803" });
  await toggle.focus();
  const box = await page.locator(".ci-check").boundingBox();
  await page.keyboard.press("Enter");
  await expect(verdict).toContainText("NO MATCH");
  await expect(page.locator(".ci-check mark")).toHaveText("0.803");
  await expect(page.getByRole("button", { name: "Restore 0.802" })).toHaveAttribute("aria-pressed", "true");
  expect(await page.locator(".ci-check").boundingBox()).toEqual(box);
  await page.keyboard.press("Enter");
  await expect(verdict).toContainText("matched-supplement");
});

test("fits a 393px phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto("/claims/ingestion");
  await expect(page.locator("#steps tbody tr")).toHaveCount(5);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  expect((await page.locator(".ci-check button").boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

for (const theme of ["light", "dark"] as const) {
  test(`passes accessibility checks in ${theme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.goto("/claims/ingestion");
    await expect(page.locator("h1")).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Change 0.802 to 0.803" }).click();
    expect(await axeViolations(page)).toEqual([]);
  });
}

test("every link resolves: site pages answer and source links are pinned", async ({ page, request }) => {
  const hrefs = new Set<string>();
  await page.goto("/claims/ingestion");
  await expect(page.locator("#steps tbody tr")).toHaveCount(5);
  for (const href of await page.locator("a[href]").evaluateAll(els => els.map(el => (el as HTMLAnchorElement).href))) hrefs.add(href);
  const origin = new URL(page.url()).origin;
  const internal = [...hrefs].filter(h => h.startsWith(origin)).map(h => h.split("#")[0]);
  expect(internal).toContain(`${origin}/claims-ingestion.md`);
  for (const url of new Set(internal)) {
    const response = await request.get(url);
    expect(response.status(), url).toBe(200);
  }
  const external = [...hrefs].filter(h => !h.startsWith(origin));
  for (const href of external) {
    expect(href, href).toMatch(/^https:\/\//);
    if (href.startsWith(onco)) expect(href, href).toMatch(new RegExp(`/(blob|tree)/${pinned}/|/commit/[0-9a-f]{40}$`));
  }
  // Network checks of third-party links run on request, so a remote outage cannot fail CI.
  if (process.env.CLAIMS_CHECK_EXTERNAL_LINKS === "1") {
    // GitHub rate-limits its HTML pages; check each pinned file once through raw.githubusercontent and commits through the API.
    const checked = new Set<string>();
    for (const href of external) {
      const blob = href.match(/^https:\/\/github\.com\/jasonLaster\/OnCo\/(blob|tree|commit)\/([0-9a-f]{40})\/?([^#]*)/);
      if (blob) {
        const [, kind, sha, path] = blob;
        const url = kind === "commit" ? `https://api.github.com/repos/jasonLaster/OnCo/commits/${sha}`
          : kind === "tree" ? `https://api.github.com/repos/jasonLaster/OnCo/commits/${sha}`
          : `https://raw.githubusercontent.com/jasonLaster/OnCo/${sha}/${path}`;
        if (checked.has(url)) continue;
        checked.add(url);
        expect((await request.get(url)).status(), href).toBe(200);
        continue;
      }
      // NCBI refuses automated clients; confirm PubMed and PMC ids through Europe PMC instead.
      const ncbi = href.match(/ncbi\.nlm\.nih\.gov\/(?:articles\/(PMC\d+)|(\d+))\//);
      if (ncbi) {
        const query = ncbi[1] ? `PMCID:${ncbi[1]}` : `EXT_ID:${ncbi[2]} AND SRC:MED`;
        const found = await request.get(`https://www.ebi.ac.uk/europepmc/webservices/rest/search?format=json&query=${encodeURIComponent(query)}`);
        expect((await found.json()).hitCount, href).toBe(1);
        continue;
      }
      // A DOI resolves when doi.org redirects; publishers often refuse automated fetches of the article page.
      const doi = href.startsWith("https://doi.org/");
      const response = await request.get(href, { maxRedirects: doi ? 0 : 5, timeout: 30_000 });
      if (doi) expect(response.status(), href).toBeGreaterThanOrEqual(300);
      expect(response.status(), href).toBeLessThan(400);
    }
  }
});
