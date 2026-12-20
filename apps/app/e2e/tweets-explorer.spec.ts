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

test("tab totals and replacement facet counts follow the active feed and search", async ({ page }) => {
  const archive = JSON.parse(gunzipSync(readFileSync(assets("corpus.json.gz"))).toString()).items as
    Array<{ k: string; a?: boolean; du?: string; tp?: number[]; dr?: number[]; m?: string[][] }>;
  const photos = archive.filter(item => item.k === "p" && item.m?.some(m => m[1] === "p"));
  const analyzed = archive.filter(item => item.k === "p" && item.a && item.du);
  const count = (n: number) => n.toLocaleString("en-US");
  const tabs = page.locator(".tab-count");
  await expect(tabs).toHaveText([archive, archive, archive, photos, analyzed].map(items => count(items.length)));
  const row = (index: number) => page.locator(`#facetList [data-facet-idx="${index}"]`);
  for (const [tab, items] of [["media", photos], ["analyzed", analyzed]] as const) {
    await page.locator(`[data-tab="${tab}"]`).click();
    await expect(row(0).locator(".cnt")).toHaveText(count(items.filter(item => item.tp?.includes(0)).length));
  }
  await row(0).click();
  const selected = analyzed.filter(item => item.tp?.includes(0));
  await expect(tabs.last()).toHaveText(count(selected.length));
  await expect(row(1).locator(".cnt")).toHaveText(count(analyzed.filter(item => item.tp?.includes(1)).length));
  await page.locator("#facetSeg [data-kind=drugs]").click();
  const matches = count(selected.filter(item => item.dr?.includes(0)).length);
  await expect(row(0).locator(".cnt")).toHaveText(matches);
  await expect(page.locator("[data-facet-select=drugs] option").nth(1)).toContainText("(" + matches + ")");
  await page.locator("#search").fill("noresultxyzzy");
  await expect(tabs).toHaveText(["0", "0", "0", "0", "0"]);
  await expect(row(0).locator(".cnt")).toHaveText("0");
});

test("calendar accepts either endpoint, inclusive ranges and rolling presets on mobile", async ({ page }) => {
  const { buildTweetsCalendar } = await import("../scripts/tweets-calendar-plugin");
  const body = Buffer.from(await buildTweetsCalendar());
  await page.route("**/tweets/calendar.js", route => route.fulfill({ body, contentType: "text/javascript" }));
  await page.clock.setFixedTime(new Date(2026, 11, 19, 12));
  await page.setViewportSize({ width: 320, height: 600 });
  await page.reload();
  await page.locator("#filterBtn").click();
  const trigger = page.locator("#mobileFilters .range-trigger");
  const panel = page.locator(".range-panel");
  const archive = JSON.parse(gunzipSync(readFileSync(assets("corpus.json.gz"))).toString()).items as Array<{ d: string }>;
  const check = (from = "", through = "") => expect(page.locator(".tab-count").first()).toHaveText(
    archive.filter(({ d }) => d >= from && (!through || d <= through)).length.toLocaleString("en-US"));
  await trigger.click();
  await expect(panel.getByText("Done")).toBeInViewport();
  await panel.locator('[data-day="2026-12-05"] button').click();
  await check("2026-12-05");
  await panel.locator('[data-day="2026-12-12"] button').click();
  await check("2026-12-05", "2026-12-12");
  await panel.getByLabel("Clear start").click();
  await check("", "2026-12-12");
  await panel.getByText("Done").click();
  await expect(trigger).toContainText("Through Dec 12, 2026");
  await trigger.click();
  await panel.getByText("Last 7 days").click();
  await check("2026-12-13", "2026-12-19");
  await page.locator(".sheet .filter-reset").click();
  await expect(trigger).toContainText("All time");
  await check();
});

test("topics combine without duplicates and author counts respect the other filters", async ({ page }) => {
  const { items, facets, authors } = JSON.parse(gunzipSync(readFileSync(assets("corpus.json.gz"))).toString()) as {
    items: Array<{ k: string; a?: boolean; du?: string; tp?: number[]; h: string }>;
    facets: { topics: Array<{ id: string }> };
    authors: Array<{ handle: string }>;
  };
  const topics = facets.topics;
  const indices = ["tnbc", "adc"].map(id => topics.findIndex(topic => topic.id === id));
  const analyzed = items.filter(item => item.k === "p" && item.a && item.du);
  const matching = analyzed.filter(item => item.tp?.some(idx => indices.includes(idx)));
  const count = (n: number) => n.toLocaleString("en-US");
  const rail = page.locator("#facetList");
  const checkTopics = async (pool: typeof items) => {
    const expected = topics.map((_, idx) => pool.filter(item => item.tp?.includes(idx)).length)
      .filter(n => n > 0).sort((a,b) => b - a).map(count);
    await expect(rail.locator(".cnt")).toHaveText(expected);
    await expect(page.locator("#mobileTopics .cnt")).toHaveText(expected);
  };
  await checkTopics(items);
  await page.locator("[data-tab=analyzed]").click();
  await checkTopics(analyzed);
  await rail.getByText("TNBC", { exact: true }).click();
  await page.locator("#search").fill("adc");
  await page.locator(".suggestion.topics").filter({ hasText: "ADCs" }).click();
  await expect(rail.locator('[aria-pressed=true]')).toHaveCount(2);
  const total = page.locator(".tab.active .tab-count");
  await expect(total).toHaveText(count(matching.length));
  const counts = authors.map(author => matching.filter(item => item.h === author.handle).length);
  await expect(page.locator("#desktopFilters .author-count")).toHaveText([...counts].sort((a,b) => b - a).map(count));
  const handle = matching[0]!.h;
  await page.locator(`#desktopFilters [data-author="${handle}"]`).click();
  await expect(total).toHaveText(count(matching.filter(item => item.h === handle).length));
  await checkTopics(analyzed.filter(item => item.h === handle));
  for (const author of authors) {
    const n = count(matching.filter(item => item.h === author.handle).length);
    await expect(page.locator(`[data-author="${author.handle}"] .author-count`)).toHaveText([n,n]);
  }
  await page.getByRole("button", { name: "Remove Topic TNBC" }).click();
  await expect(page.locator(".token[data-entity=topics]")).toHaveText(/ADCs/);
  await page.locator("#search").fill("noresultxyzzy");
  await expect(rail.locator(".facet-row")).toHaveCount(0);
  await expect(page.locator(".token")).toHaveCount(2);
  await page.locator("#clearSearch").click();
  await checkTopics(analyzed);
});

test("mobile topic buttons, pills and keyboard selection stay in sync", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#mobileBar").getByText("TNBC").click();
  await page.locator("#filterBtn").click();
  await page.locator("#topicLabel").click();
  const topics = page.locator("#mobileTopics");
  await topics.getByText("ADCs", { exact: true }).click();
  await expect(topics.locator("[aria-pressed=true]")).toHaveCount(2);
  await expect(page.locator("#topicLabel")).toHaveText("Match any of 2 topics");
  await page.locator("#sheetDone").click();
  await page.locator("#search").press("Backspace");
  await expect(page.locator(".token")).toHaveText(/TNBC/);
  await page.locator("#mobileBar").getByText("ADCs", { exact: true }).click();
  await expect(page.locator(".token")).toHaveCount(2);
  await page.locator("#filterBtn").click();
  await page.locator(".topic-picker [data-clear-topics]").click();
  await expect(page.locator(".token")).toHaveCount(0);
  await expect(page.locator("#topicLabel")).toHaveText("All topics");
});
