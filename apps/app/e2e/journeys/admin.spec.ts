import crypto from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { createBackendClient } from "../../server/backend-client";
import { createPasswordSalt, hashPassword } from "../../server/user-auth";
import { api } from "../../convex/_generated/api";
import { passGate, READER, requireLocalStack } from "./helpers";

// Real backend, no route mocks. The local stack's site owner (owner@local.test)
// is an admin. Fixtures (users and a role) are created through the same service
// client the stack seeds with, and removed afterwards.
requireLocalStack();

const SITE = "diana";
const ADMIN = {
  email: process.env.LOCAL_STACK_ADMIN_EMAIL ?? "owner@local.test",
  password: process.env.LOCAL_STACK_ADMIN_PASSWORD ?? "local-admin-password",
};
const NONCE = `${Date.now().toString(36)}${crypto.randomBytes(2).toString("hex")}`;
const ROLE_NAME = `E2E role ${NONCE}`;
const targetPassword = crypto.randomUUID();
const targets = ["One", "Two", "Three"].map((label) => ({
  name: `E2E ${NONCE} ${label}`,
  email: `e2e-${NONCE}-${label.toLowerCase()}@playwright.invalid`,
}));

async function signIn(page: Page, user: { email: string; password: string }) {
  await page.goto("/?reader-action=signin");
  const dialog = page.getByRole("dialog", { name: "Sign in", exact: true });
  await dialog.getByLabel("Email", { exact: true }).fill(user.email);
  await dialog.getByLabel("Password", { exact: true }).fill(user.password);
  await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}

test.describe("admin (real backend)", () => {
  // Fixtures are shared and mutated in order, so the tests run serially.
  test.describe.configure({ mode: "serial" });
  const backend = () => createBackendClient(process.env.NEXT_PUBLIC_CONVEX_URL!);
  let roleId = "";

  test.beforeAll(async () => {
    if (!process.env.NEXT_PUBLIC_CONVEX_URL) return;
    const client = backend();
    roleId = String(await client.mutation(api.access.createRole, {
      siteSlug: SITE, name: ROLE_NAME, includePathPatterns: ["private/*"],
    }));
    for (const target of targets) {
      const passwordSalt = createPasswordSalt();
      await client.mutation(api.users.create, {
        siteSlug: SITE, email: target.email, name: target.name,
        passwordSalt, passwordHash: hashPassword(targetPassword, passwordSalt),
      });
    }
  });

  test.afterAll(async () => {
    if (!process.env.NEXT_PUBLIC_CONVEX_URL) return;
    const client = backend();
    try {
      const users = await client.query(api.access.listUsersWithRoles, { siteSlug: SITE });
      const ids = users.filter((user) => targets.some((t) => t.email === user.email)).map((user) => user._id);
      if (ids.length) await client.mutation(api.access.deleteUsers, { siteSlug: SITE, userIds: ids });
      if (roleId) await client.mutation(api.access.deleteRole, { siteSlug: SITE, roleId: roleId as never });
    } catch {
      // Best-effort cleanup on a disposable local stack.
    }
  });

  test.beforeEach(async ({ page }) => passGate(page));

  const roleSelect = (page: Page, name: string) => page.getByRole("combobox", { name: `Role for ${name}`, exact: true });
  async function chooseRole(page: Page, label: string) {
    await page.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: ROLE_NAME, exact: true }).click();
  }

  test("an admin changes a user's role in the users table and it persists after reload", async ({ page }) => {
    await signIn(page, ADMIN);
    await page.goto("/admin/users");
    await expect(page.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();

    const select = roleSelect(page, targets[0].name);
    await expect(select).toBeVisible();
    await expect(select).not.toHaveText(ROLE_NAME);
    await chooseRole(page, `Role for ${targets[0].name}`);

    // Autosave: wait for the write to land on the server before reloading.
    await expect.poll(async () => {
      const users = await backend().query(api.access.listUsersWithRoles, { siteSlug: SITE });
      return users.find((user) => user.email === targets[0].email)?.roleIds.map(String);
    }).toEqual([roleId]);

    await page.reload();
    await expect(roleSelect(page, targets[0].name)).toHaveText(ROLE_NAME);
  });

  test("a PDF access request reaches the admin users pane once without granting access", async ({ page }) => {
    const reader = targets[1];
    await signIn(page, { email: reader.email, password: targetPassword });
    const path = "private/lab-report.pdf";
    const pdfUrl = `/api/file?path=${encodeURIComponent(path)}`;
    await page.goto(pdfUrl);
    const requestUrl = "/api/wiki/pdf-access-requests";
    const origin = new URL(page.url()).origin;
    expect((await page.request.post(requestUrl, {
      headers: { Origin: "https://other.example" }, data: { path },
    })).status()).toBe(403);
    expect((await page.request.post(requestUrl, {
      headers: { Origin: origin }, data: { path: "../report.pdf" },
    })).status()).toBe(400);
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(page.getByRole("heading", { name: "PDF access required" })).toBeVisible();
      await page.getByRole("button", { name: "Request access", exact: true }).click();
      await expect(page.getByText("Access request sent to the site admins.")).toBeVisible();
      await page.reload();
    }
    expect((await page.request.get(pdfUrl)).status()).toBe(404);
    expect((await page.request.get("/api/admin/access?view=users")).status()).toBe(401);

    await page.request.post("/api/auth/signout");
    await signIn(page, ADMIN);
    await page.goto("/admin/users");
    const requests = page.getByRole("region", { name: "PDF access requests" });
    const row = requests.getByRole("row").filter({ hasText: reader.email });
    await expect(row).toHaveCount(1);
    await expect(row.getByRole("link", { name: path })).toHaveAttribute("href", `/tools/pdf-viewer?path=${encodeURIComponent(path)}`);
  });

  test("an admin bulk-assigns a role to several users and deletes them", async ({ page }) => {
    await signIn(page, ADMIN);
    await page.goto("/admin/users");
    const [, second, third] = targets;
    await expect(page.getByLabel(`Select ${second.name}`, { exact: true })).toBeVisible();

    await page.getByLabel(`Select ${second.name}`, { exact: true }).check();
    await page.getByLabel(`Select ${third.name}`, { exact: true }).check();
    await expect(page.getByText("2 selected")).toBeVisible();
    await chooseRole(page, "Role for selected users");
    await page.getByRole("button", { name: "Assign role" }).click();

    await page.reload();
    await expect(roleSelect(page, second.name)).toHaveText(ROLE_NAME);
    await expect(roleSelect(page, third.name)).toHaveText(ROLE_NAME);

    await page.getByLabel(`Select ${second.name}`, { exact: true }).check();
    await page.getByLabel(`Select ${third.name}`, { exact: true }).check();
    await page.getByRole("button", { name: "Delete" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Delete selected users" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Delete" }).click();

    await expect(page.getByText(second.email)).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();
    await expect(page.getByText(second.email)).toHaveCount(0);
    await expect(page.getByText(third.email)).toHaveCount(0);
    // The first user (not selected) is still there.
    await expect(roleSelect(page, targets[0].name)).toBeVisible();
  });

  test("a non-admin cannot open the admin area", async ({ page }) => {
    await signIn(page, READER);
    await page.goto("/admin/users");
    // The admin page bounces non-admins to the reader home; the API refuses them too.
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("complementary", { name: "Admin" })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: /^Role for / })).toHaveCount(0);
    const api = await page.request.get("/api/admin/access?view=users");
    expect(api.ok(), "admin API for a non-admin").toBeFalsy();
  });
});
