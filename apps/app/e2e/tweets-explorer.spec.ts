import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const assets = (file: string) => fileURLToPath(new URL(`../public/tweets/${file}`, import.meta.url));

test.beforeEach(async ({ page }) => {
  // Use the shipped archive without depending on the external site or model.
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.startsWith("/media/")) return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#458"/></svg>',
    });
    if (pathname === "/") return route.fulfill({ path: assets("index.html") });
    if (/^\/tweets\/avatars\/\w+\.jpg$/.test(pathname)) return route.fulfill({ path: assets(pathname.slice(8)) });
    if (pathname === "/tweets/corpus.json.gz") return route.fulfill({ path: assets("corpus.json.gz") });
    return route.abort();
  });
  await page.goto("https://tweets.local/");
  await expect(page.locator(".tweet")).toHaveCount(25);
});

test("people, aliases and trials work as editable search tokens on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const input = page.getByRole("combobox", { name: /Search people/ });
  await input.fill("ergun");
  await input.press("ArrowDown");
  await input.press("Enter");
  await expect(page.locator(".token")).toContainText("Ergün");
  await input.press("Backspace");
  await input.fill("@ptar");
  await page.getByRole("option", { name: /Paolo Tarantino/ }).click();
  await input.fill("tnbc");
  await page.getByRole("option", { name: /TNBC/ }).first().click();
  await input.fill("resistance keytruda");
  await page.getByRole("option", { name: /Keytruda/ }).click();
  await expect(input).toHaveValue("resistance ");
  await expect(page.locator(".token")).toHaveCount(3);
  await expect(page.locator(".token").last()).toContainText("Pembrolizumab");
  await expect(page.locator("#mobileFilters [data-author=PTarantinoMD]")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /Clear search/ }).click();
  await input.fill("keynote522");
  await page.getByRole("option", { name: /KEYNOTE-522/ }).click();
  await expect(page.locator(".token")).toHaveCount(1);
  await expect(page.locator(".tweet").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
});

test("ranked searches retain the tail and lazy append without duplicates", async ({ page }) => {
  let first = "";
  await page.route("**/api/tweets/jev-rank", (route) => {
    const { candidates } = route.request().postDataJSON();
    first = candidates.at(-1).id;
    return route.fulfill({ json: { results: candidates.reverse() } });
  });
  await page.locator("#search").fill("breast");
  const posts = page.locator(".tweet");
  await expect.poll(async () => Boolean(first) && (await posts.first().getAttribute("data-post")) === first).toBe(true);
  for (const size of [50, 75]) {
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await expect(posts).toHaveCount(size);
  }
  const ids = await posts.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-post")));
  expect(new Set(ids).size).toBe(75);
  await page.locator("#clearSearch").click();
  await expect(posts).toHaveCount(25);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test("discovery, recent, engagement, images and linked analysis have distinct feeds", async ({ page }) => {
  const tab = (name: string) => page.locator(`[data-tab="${name}"]`);
  const posts = page.locator(".tweet");
  await tab("newest").click();
  await page.route("**/api/tweets/jev-rank", (route) => {
    const { candidates } = route.request().postDataJSON();
    return route.fulfill({ json: { results: candidates.reverse() } });
  });
  const archive = JSON.parse(gunzipSync(readFileSync(assets("corpus.json.gz"))).toString()).items as
    Array<{ id: string; ts: number; l?: number; rt?: number }>;
  const ids = () => posts.evaluateAll(nodes => nodes.map(node => node.getAttribute("data-post")));
  expect(await ids()).toEqual(archive.sort((a,b) => b.ts - a.ts).slice(0,25).map(item => item.id));
  const request = page.waitForRequest("**/api/tweets/jev-rank");
  await tab("smart").click();
  const body = (await request).postDataJSON();
  expect(body.mode).toBe("discover");
  await expect(posts.first()).toHaveAttribute("data-post", body.candidates.at(-1).id);
  await tab("likes").click();
  await expect(posts).toHaveCount(25);
  const total = (item: typeof archive[number]) => (item.l || 0) + (item.rt || 0);
  const popular = archive.sort((a,b) => total(b) - total(a) || b.ts - a.ts);
  expect(await ids()).toEqual(popular.slice(0,25).map(item => item.id));
  await tab("media").click();
  await expect(page.locator(".tweet[data-post^='x:']:has(.photo-grid img)")).toHaveCount(25);
  await expect(page.locator(".tweet .photo-grid").first()).toBeVisible();
  await tab("analyzed").click();
  await expect(page.locator(".tweet[data-post^='x:'] a.diana[href^='https://diana-tnbc.com/']")).toHaveCount(25);
  await expect(page.locator("input[type=checkbox]")).toHaveCount(0);
});

test("date bounds are inclusive and avatars, post type and reset stay in sync", async ({ page }) => {
  const controls = page.locator("#desktopFilters");
  await page.locator("[data-tab=newest]").click();
  await expect.poll(() => controls.locator("img").evaluateAll(imgs =>
    imgs.filter(img => (img as HTMLImageElement).naturalWidth > 0).length)).toBe(7);
  await controls.getByRole("button", { name: "Posts" }).click();
  await expect(page.locator(".tweet[data-post^='x:']")).toHaveCount(0);
  await expect(page.locator(".tweet .article-card")).toHaveCount(25);
  await controls.getByRole("button", { name: "Tweets" }).click();
  await controls.locator("[data-filter=range]").selectOption("custom");
  await controls.locator("[data-filter=from]").fill("2026-12-19");
  await controls.locator("[data-filter=through]").fill("2026-12-19");
  await expect(page.locator(".tweet-date").first()).toHaveText("Dec 19");
  expect(new Set(await page.locator(".tweet-date").allTextContents())).toEqual(new Set(["Dec 19"]));
  await controls.getByRole("button", { name: "Naoto Ueno" }).click();
  await expect(page.locator(".token")).toContainText("Naoto Ueno");
  await page.locator(".side-card .filter-reset").click();
  await expect(page.locator(".token")).toHaveCount(0);
  await expect(controls.locator("[data-filter=range]")).toHaveValue("");
  await expect(page.locator(".tweet")).toHaveCount(25);
});
