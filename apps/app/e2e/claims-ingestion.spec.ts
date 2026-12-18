import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { useMarketingSite } from "./marketing";

useMarketingSite();

const stages = ["selection", "reading", "extraction", "verification", "audit", "ledger"];
const onco = "https://github.com/jasonLaster/OnCo/";
const pinned = "33085788ae81cb294c227434490a7b5d82313398";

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

test("step through the pipeline with the keyboard and break a verified quote", async ({ page }) => {
  await page.goto("/claims/ingestion");
  await expect(page).toHaveTitle("From a paper to a verified result | Oncobase");
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(6);
  await tabs.first().focus();
  await expect(page.getByRole("tabpanel")).toContainText('"pool": "453"');
  for (const stage of stages.slice(1)) {
    await page.keyboard.press("ArrowRight");
    await expect(page).toHaveURL(new RegExp(`stage=${stage}`));
    await expect(page.getByRole("tab", { selected: true })).toBeFocused();
  }
  await page.keyboard.press("Home");
  await expect(page.getByRole("tab", { name: /Selection/ })).toHaveAttribute("aria-selected", "true");

  await page.goto("/claims/ingestion?stage=extraction");
  await page.getByLabel("Uncertainty").check();
  await expect(page.locator(".ci-line[data-on]").first()).toContainText("confidenceInterval");
  await page.getByLabel("Time origin").check();
  await expect(page.locator(".ci-line[data-on]")).toHaveCount(0);
  await expect(page.locator(".ci-field-note")).toContainText("has no clock");

  await page.getByRole("button", { name: "Next: Verification" }).click();
  const verdict = page.locator(".ci-verdict");
  await expect(verdict).toContainText("matched-supplement");
  const breakIt = page.getByRole("button", { name: "Change 0.802 to 0.803" });
  await breakIt.focus();
  await page.keyboard.press("Enter");
  await expect(verdict).toContainText("NO MATCH");
  await expect(page.locator(".ci-quote mark")).toHaveText("0.803");
  await page.keyboard.press("Enter");
  await expect(verdict).toContainText("matched-supplement");

  await page.goto("/claims/ingestion?stage=ledger");
  const slider = page.getByRole("slider", { name: "Wave" });
  await slider.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".ci-readout").first()).toContainText("w33");
  await page.keyboard.press("End");
  await expect(page.locator(".ci-readout").last()).toContainText("w74");
  await page.getByText("Show the data as a table").click();
  await expect(page.locator(".ci-table-wrap tbody tr")).toHaveCount(43);
});

test("fits a 393px phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  for (const stage of stages) {
    await page.goto(`/claims/ingestion?stage=${stage}`);
    await expect(page.getByRole("tabpanel")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    const small = await page.getByRole("tab").evaluateAll(els => els.filter(el => el.getBoundingClientRect().height < 44).length);
    expect(small).toBe(0);
  }
});

for (const theme of ["light", "dark"] as const) {
  test(`every stage passes accessibility checks in ${theme} mode`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    for (const stage of stages) {
      await page.goto(`/claims/ingestion?stage=${stage}`);
      await expect(page.locator("h1")).toBeVisible();
      for (const details of await page.locator("details").all()) await details.evaluate(el => { (el as HTMLDetailsElement).open = true; });
      expect(await axeViolations(page)).toEqual([]);
    }
  });
}

test("every link resolves: site pages answer and source links are pinned", async ({ page, request }) => {
  const hrefs = new Set<string>();
  for (const stage of stages) {
    await page.goto(`/claims/ingestion?stage=${stage}`);
    await expect(page.getByRole("tabpanel")).toBeVisible();
    for (const href of await page.locator("a[href]").evaluateAll(els => els.map(el => (el as HTMLAnchorElement).href))) hrefs.add(href);
  }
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
    if (href.startsWith(onco)) expect(href, href).toMatch(new RegExp(`/(blob|tree|commit)/(${pinned}|[0-9a-f]{40})`));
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
