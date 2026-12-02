import { expect, test } from "@playwright/test";
import { installWikiApiMocks } from "../fixtures";

// A complete two-page file: PDF.js must actually parse xref offsets and draw.
function samplePdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 4 0 R >>",
    "", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>", "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [index, number] of [[3, 1], [5, 2]]) {
    const text = `BT /F1 24 Tf 60 700 Td (Synthetic report page ${number}) Tj ET\n`;
    objects[index] = `<< /Length ${text.length} >>\nstream\n${text}endstream`;
  }
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  objects.forEach((object, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const start = pdf.length;
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  pdf += offsets.slice(1).map(offset => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  return Buffer.from(pdf + `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
}

for (const width of [393, 1440, 1920]) {
  test(`PDF viewer renders, navigates and downloads at ${width}px`, async ({ page, browserName }, info) => {
    await page.setViewportSize({ width, height: width === 393 ? 852 : 1000 });
    await installWikiApiMocks(page);
    const bytes = samplePdf();
    await page.route("**/api/file?**", route => route.fulfill({
      contentType: "application/pdf", body: bytes,
      headers: new URL(route.request().url()).searchParams.has("download")
        ? { "Content-Disposition": 'attachment; filename="synthetic.pdf"' } : {},
    }));
    await page.goto("/tools/pdf-viewer?path=sources%2Fsynthetic.pdf");
    const sheet = (number: number) => page.locator(`.pdf-viewer-paper[data-page="${number}"]`);
    await expect(sheet(1).locator(".textLayer")).toContainText("Synthetic report page 1");
    const canvas = page.getByRole("img", { name: "Page 1 of 2", exact: true });
    await expect(canvas).toBeVisible();
    const textBox = (await page.locator(".textLayer span").first().boundingBox())!;
    const pageBox = (await canvas.boundingBox())!;
    expect(textBox.width).toBeGreaterThan(pageBox.width * 0.25);
    expect(Math.abs(textBox.x - pageBox.x - pageBox.width * 60 / 612)).toBeLessThan(2);
    expect(await canvas.evaluate((node: HTMLCanvasElement) => {
      const pixels = node.getContext("2d")!.getImageData(0, 0, node.width, node.height).data;
      return pixels.some((value, index) => index % 4 !== 3 && value < 200);
    })).toBe(true);
    await expect(page.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(sheet(2).locator(".textLayer")).toContainText("Synthetic report page 2");
    await expect(sheet(2)).toBeInViewport({ ratio: 0.3 });
    await expect(page).toHaveURL(/#page=2$/);
    await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
    await page.getByRole("button", { name: "Previous page" }).click();
    await expect(sheet(1)).toBeInViewport({ ratio: 0.3 });
    await expect(page).toHaveURL(/#page=1$/);
    // Every page lives in one scrolling column: scrolling tracks the page number.
    await page.getByLabel("PDF pages").evaluate(node => { node.scrollTop = node.scrollHeight; });
    await expect(page.getByLabel("Page number")).toHaveValue("2");
    await expect(page).toHaveURL(/#page=2$/);
    await expect(sheet(2).locator(".textLayer")).toContainText("Synthetic report page 2");
    await page.getByLabel("PDF pages").evaluate(node => { node.scrollTop = 0; });
    await expect(page.getByLabel("Page number")).toHaveValue("1");
    // Thumbnails start open on wide screens and closed on phones; either way they jump to a page.
    const fitWidth = (await canvas.boundingBox())!.width;
    const rail = page.getByRole("navigation", { name: "Page thumbnails" });
    const toggle = page.getByRole("button", { name: "Page thumbnails" });
    await expect(rail).toBeVisible({ visible: width > 700 });
    if (width <= 700) await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(rail.getByRole("button", { name: "Go to page 1" })).toHaveAttribute("aria-current", "page");
    await expect.poll(() => rail.locator("canvas").first().evaluate((node: HTMLCanvasElement) => node.width)).toBeGreaterThan(0);
    await rail.getByRole("button", { name: "Go to page 2" }).click();
    await expect(sheet(2)).toBeInViewport({ ratio: 0.3 });
    await expect(page).toHaveURL(/#page=2$/);
    await expect(rail.getByRole("button", { name: "Go to page 2" })).toHaveAttribute("aria-current", "page");
    await rail.getByRole("button", { name: "Go to page 1" }).click();
    await expect(page.getByLabel("Page number")).toHaveValue("1");
    await toggle.click();
    await expect(rail).toBeHidden();
    if (width > 700) await toggle.click();
    // Toggling the rail refits the pages; wait for that before measuring zoom.
    await expect.poll(async () => (await canvas.boundingBox())!.width).toBeCloseTo(fitWidth, 0);
    const before = (await canvas.boundingBox())!.width;
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(before);
    await page.getByRole("button", { name: "Fit page width" }).click();
    await expect.poll(async () => (await canvas.boundingBox())!.width).toBeCloseTo(before, 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    for (const button of await page.locator(".pdf-viewer-toolbar button").all()) {
      const box = (await button.boundingBox())!;
      expect(Math.round(box.width)).toBeGreaterThanOrEqual(44);
      expect(Math.round(box.height)).toBeGreaterThanOrEqual(44);
    }
    await page.screenshot({ path: info.outputPath("toolbar.png") });
    const actions = page.getByRole("button", { name: "PDF actions" });
    await actions.focus();
    await actions.press("Enter");
    const menu = page.getByRole("menu", { name: "PDF actions" });
    await expect(menu).toBeVisible();
    for (const option of await menu.getByRole("menuitem").all()) {
      const icon = (await option.locator("svg").boundingBox())!;
      const label = (await option.locator("span").boundingBox())!;
      expect(label.x - (icon.x + icon.width)).toBeGreaterThanOrEqual(6);
      expect(Math.abs(icon.y + icon.height / 2 - (label.y + label.height / 2))).toBeLessThan(2);
    }
    await page.screenshot({ path: info.outputPath("actions.png") });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(actions).toBeFocused();
    await actions.click();
    await menu.getByRole("menuitem", { name: "Copy link" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Link copied" })).toBeVisible();
    if (browserName === "chromium") {
      const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
      expect(copied.pathname).toBe("/tools/pdf-viewer");
      expect(copied.searchParams.get("path")).toBe("sources/synthetic.pdf");
      expect(copied.hash).toBe("#page=1");
    }
    await expect(menu).toBeHidden();
    await actions.click();
    const download = page.waitForEvent("download");
    await menu.getByRole("menuitem", { name: "Download PDF" }).click();
    expect((await download).suggestedFilename()).toBe("synthetic.pdf");
  });
}

test("the compact toolbar fits a long filename at mobile widths and through the desktop breakpoint", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await installWikiApiMocks(page);
  await page.route("**/api/file?**", route => route.fulfill({ contentType: "application/pdf", body: samplePdf() }));
  await page.goto("/tools/pdf-viewer?path=sources%2Fa-long-synthetic-document-title-for-toolbar-reflow.pdf");
  const toolbar = page.getByRole("toolbar", { name: "PDF controls" });
  const find = toolbar.getByRole("button", { name: "Find in PDF" });
  await expect(find).toBeEnabled();
  for (const width of [320, 640, 641]) {
    await page.setViewportSize({ width, height: 700 });
    const bounds = (await toolbar.boundingBox())!;
    expect(bounds.height).toBeLessThanOrEqual(width <= 640 ? 105 : 57);
    for (const button of await toolbar.getByRole("button").all()) {
      const target = (await button.boundingBox())!;
      expect(target.x).toBeGreaterThanOrEqual(0);
      expect(target.x + target.width).toBeLessThanOrEqual(width);
    }
    await toolbar.getByRole("button", { name: "PDF actions" }).click();
    const menu = page.getByRole("menu", { name: "PDF actions" });
    await expect(menu).toBeVisible();
    const popup = (await menu.boundingBox())!;
    expect(popup.x).toBeGreaterThanOrEqual(0);
    expect(popup.x + popup.width).toBeLessThanOrEqual(width);
    if (width === 320) await page.screenshot({ path: info.outputPath("320-dark-actions.png") });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
});

test("a restricted PDF asks a password-only reader to sign in with an account, then opens", async ({ page }) => {
  await installWikiApiMocks(page);
  let signedIn = false;
  const bytes = samplePdf();
  await page.route("**/api/file?**", route => signedIn
    ? route.fulfill({ contentType: "application/pdf", body: bytes })
    : route.fulfill({ status: 404, body: "File not found" }));
  await page.route("**/api/auth/session", route => route.fulfill({ json: { user: signedIn ? { email: "care@example.test", name: "Care" } : null } }));
  await page.route("**/api/auth/signin", async route => {
    expect(route.request().postDataJSON()).toEqual({ email: "care@example.test", password: "account-password" });
    signedIn = true;
    return route.fulfill({ json: { ok: true, user: { email: "care@example.test", name: "Care" } } });
  });
  const reports: Record<string, unknown>[] = [];
  await page.route("**/api/client-errors", route => { reports.push(route.request().postDataJSON()); return route.fulfill({ status: 204 }); });
  await page.goto("/tools/pdf-viewer?path=private%2Freport.pdf");
  const alert = page.getByRole("alert");
  await expect(alert.getByRole("heading", { name: "Sign in to open this PDF" })).toBeVisible();
  await expect(alert).toContainText("Sign in with your wiki account");
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0]).toMatchObject({ source: "pdf-viewer", stage: "open", path: "private/report.pdf", context: { pdfjs: expect.any(String) } });
  // The download is the same restricted file, so it waits for sign-in too.
  const actions = page.getByRole("button", { name: "PDF actions" });
  await actions.click();
  const menu = page.getByRole("menu", { name: "PDF actions" });
  await expect(menu.getByRole("menuitem", { name: "Sign in to download" })).toBeDisabled();
  await expect(menu.getByRole("menuitem", { name: "Download PDF", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  await alert.getByRole("button", { name: "Sign in", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in", exact: true });
  await dialog.getByLabel("Email", { exact: true }).fill("care@example.test");
  await dialog.getByLabel("Password", { exact: true }).fill("account-password");
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("status").filter({ hasText: /^Page 1 of 2$/ })).toHaveCount(1);
  await actions.click();
  await expect(menu.getByRole("menuitem", { name: "Download PDF" })).toHaveAttribute("href", /download=1/);
});

test("Google sign-in returns to the requested PDF and page", async ({ page, browserName }) => {
  await installWikiApiMocks(page);
  let signedIn = false;
  const viewer = "/tools/pdf-viewer?path=private%2Freport.pdf&v=pdf-v1#page=2";
  await page.route("**/api/file?**", route => signedIn
    ? route.fulfill({ contentType: "application/pdf", body: samplePdf() })
    : route.fulfill({ status: 404, body: "File not found" }));
  await page.route("**/api/auth/session", route => route.fulfill({ json: {
    user: null, authProviders: { google: true, password: true },
  } }));
  await page.route("**/api/auth/google?**", route => {
    const returnTo = new URL(route.request().url()).searchParams.get("redirect");
    expect(returnTo).toBe(viewer);
    signedIn = true;
    // WebKit's request interception rejects synthetic HTTP redirects.
    if (browserName === "webkit") {
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><meta http-equiv="refresh" content="0;url=${viewer.replaceAll("&", "&amp;")}">`,
      });
    }
    return route.fulfill({ status: 302, headers: { Location: viewer } });
  });
  await page.goto(viewer);
  await page.getByRole("alert").getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await expect(page.locator('.pdf-viewer-paper[data-page="2"] .textLayer')).toContainText("Synthetic report page 2");
  await expect(page.locator('.pdf-viewer-paper[data-page="2"]')).toBeInViewport({ ratio: 0.3 });
  await expect(page).toHaveURL(/#page=2$/);
});

test("a signed-in reader without access is told so, not asked to sign in again", async ({ page }) => {
  await installWikiApiMocks(page);
  await page.route("**/api/file?**", route => route.fulfill({ status: 404, body: "File not found" }));
  await page.route("**/api/auth/session", route => route.fulfill({ json: { user: { email: "reader@example.test", name: "Reader" } } }));
  await page.route("**/api/client-errors", route => route.fulfill({ status: 204 }));
  await page.goto("/tools/pdf-viewer?path=private%2Freport.pdf");
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Your account doesn’t have access to this PDF");
  await expect(alert.getByRole("button", { name: "Request access" })).toBeEnabled();
  await expect(alert.getByRole("button", { name: "Sign in" })).toHaveCount(0);
  await expect(alert.getByRole("link", { name: "Source page" })).toHaveAttribute("href", "/private/report");
  await page.getByRole("button", { name: "PDF actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Download unavailable" })).toBeDisabled();
});
