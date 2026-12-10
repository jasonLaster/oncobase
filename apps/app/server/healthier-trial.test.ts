import { describe, expect, it } from "bun:test";
import { handleMarketingRequest } from "./marketing-site";

const BASE = "https://oncobase.io";

function marketingReq(pathname: string, init?: RequestInit) {
  return new Request(`${BASE}${pathname}`, {
    ...init,
    headers: {
      host: "oncobase.io",
      ...(init?.headers ?? {}),
    },
  });
}

describe("oncobase.io/trial password-gated preview", () => {
  it("shows the password gate and hides trial content when locked", async () => {
    const res = await handleMarketingRequest(marketingReq("/trial"), { distDir: "/nonexistent" });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toContain("no-store");
    const html = await res.text();
    expect(html).toContain('name="password"');
    expect(html).toContain("The <em>Full Picture</em> Study");
    expect(html).not.toContain("$50,000 Personal Testing Fund");
  });

  it("gates /trial/vendors and preserves next=/trial/vendors", async () => {
    const res = await handleMarketingRequest(marketingReq("/trial/vendors"), { distDir: "/nonexistent" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('name="next" value="/trial/vendors"');
    expect(html).not.toContain("Personalis");
  });

  it("blocks /trial/images/* without a valid cookie", async () => {
    const res = await handleMarketingRequest(marketingReq("/trial/images/case-1-ctdna.jpg"), { distDir: "/nonexistent" });
    expect(res.status).toBe(401);
  });

  it("rejects wrong password with 401 and sets no cookie", async () => {
    const res = await handleMarketingRequest(
      marketingReq("/trial", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "password=wrongpass&next=/trial",
      }),
      { distDir: "/nonexistent" },
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(await res.text()).toContain("Incorrect password");
  });

  it("unlocks with password 'maximalist' and serves /trial, /trial/vendors, and images", async () => {
    const unlock = await handleMarketingRequest(
      marketingReq("/trial", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "password=maximalist&next=/trial/vendors",
      }),
      { distDir: "/nonexistent" },
    );
    expect(unlock.status).toBe(303);
    expect(unlock.headers.get("location")).toBe("/trial/vendors");
    const setCookie = unlock.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("oncobase_trial_gate=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    const cookieHeader = setCookie.split(";")[0]!;

    const mainRes = await handleMarketingRequest(
      marketingReq("/trial", { headers: { cookie: cookieHeader } }),
      { distDir: "/nonexistent" },
    );
    expect(mainRes.status).toBe(200);
    const mainHtml = await mainRes.text();
    expect(mainHtml).toContain("$50,000 Personal Testing Fund");
    expect(mainHtml).toContain("/trial/vendors");
    expect(mainHtml).toContain("/trial/images/case-1-ctdna.jpg");
    expect(mainHtml).toContain("Every test starts with a question.");
    expect(mainHtml).toContain("Eight ways patients use their $50,000 fund.");
    expect(mainHtml.match(/class="story-card"/g)?.length).toBe(8);
    expect(mainHtml).not.toMatch(/at-home|mobile phlebotomy/i);
    expect(mainHtml).not.toContain("budget-builder");
    expect(mainHtml).not.toContain("case-9-vaccine");
    expect(mainHtml).toContain("I'm an oncologist. How does the study work with my practice?");
    for (const image of ["case-7-spatial.jpg", "case-8-functional.jpg", "case-10-biopsy.jpg"]) {
      expect(mainHtml).toContain(`/trial/images/${image}`);
      const res = await handleMarketingRequest(
        marketingReq(`/trial/images/${image}`, { headers: { cookie: cookieHeader } }),
        { distDir: "/nonexistent" },
      );
      expect(res.status).toBe(200);
    }

    const vendorsRes = await handleMarketingRequest(
      marketingReq("/trial/vendors", { headers: { cookie: cookieHeader } }),
      { distDir: "/nonexistent" },
    );
    expect(vendorsRes.status).toBe(200);
    const vendorsHtml = await vendorsRes.text();
    expect(vendorsHtml).toContain("Personalis");
    expect(vendorsHtml).toContain("Signios Bio");
    expect(vendorsHtml).toContain("uEXPLORER");
    expect(vendorsHtml).toContain("Immune Monitoring");
    expect(vendorsHtml).not.toContain("vs. $8,250 list");
    expect(mainHtml).not.toContain("Up to 65% Off");
    expect(mainHtml.match(/40% partner discount/g)?.length).toBe(4);
    expect(vendorsHtml).toContain('id="join-form"');
    for (const removed of ["Kernis", "Serova", "PathAI", "Ataraxis", "HistoWiz", "Valius", "Noetik", "Palitra"]) {
      expect(vendorsHtml).not.toContain(removed);
    }
    expect(vendorsHtml).not.toMatch(/at-home|mobile phlebotomy/i);
    expect(vendorsHtml).toContain("/trial/images/case-4-proteomics.jpg");

    const imgRes = await handleMarketingRequest(
      marketingReq("/trial/images/case-1-ctdna.jpg", { headers: { cookie: cookieHeader } }),
      { distDir: "/nonexistent" },
    );
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers.get("content-type")).toBe("image/jpeg");
    const bytes = new Uint8Array(await imgRes.arrayBuffer());
    expect(bytes.length).toBeGreaterThan(100_000);
    expect(bytes[0]).toBe(0xff);
    expect(bytes[1]).toBe(0xd8);
  });

  it("prevents open redirects and unknown image paths", async () => {
    const unlock = await handleMarketingRequest(
      marketingReq("/trial", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: "password=maximalist&next=https://evil.example/phish",
      }),
      { distDir: "/nonexistent" },
    );
    expect(unlock.status).toBe(303);
    expect(unlock.headers.get("location")).toBe("/trial");

    const cookieHeader = (unlock.headers.get("set-cookie") ?? "").split(";")[0]!;
    const badImg = await handleMarketingRequest(
      marketingReq("/trial/images/not-allowed.jpg", { headers: { cookie: cookieHeader } }),
      { distDir: "/nonexistent" },
    );
    expect(badImg.status).toBe(404);
  });

  it("keeps /trial out of sitemap.xml and robots.txt", async () => {
    const sitemap = await (await handleMarketingRequest(marketingReq("/sitemap.xml"), { distDir: "/nonexistent" })).text();
    const robots = await (await handleMarketingRequest(marketingReq("/robots.txt"), { distDir: "/nonexistent" })).text();
    expect(sitemap).not.toContain("/trial");
    expect(robots).not.toContain("/trial");
  });
});
