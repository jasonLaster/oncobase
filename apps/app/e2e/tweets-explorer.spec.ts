import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const assets = (file: string) => fileURLToPath(new URL(`../public/tweets/${file}`, import.meta.url));

test.beforeEach(async ({ page }) => {
  // Use the shipped archive without depending on the external site or model.
  await page.route("**/*", (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ path: assets("index.html") });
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
  await expect(page.locator("#mobileFilters [data-filter=author]")).toHaveValue("PTarantinoMD");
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
