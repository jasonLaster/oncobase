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
    expect(html).toContain("Healthier <em>Clarity</em> Studies");
    expect(html).not.toContain("Clarity-<em>ctDNA</em>");
  });

  it("gates study pages and preserves next for each", async () => {
    for (const page of ["/trial/vendors", "/trial/maximus", "/trial/ctdna", "/trial/single-cell", "/trial-v1", "/trial-v1/vendors"]) {
      const res = await handleMarketingRequest(marketingReq(page), { distDir: "/nonexistent" });
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).toContain(`name="next" value="${page}"`);
      expect(html).not.toContain("Personalis");
      expect(html).not.toContain("STUDIES");
    }
    const unknown = await handleMarketingRequest(marketingReq("/trial/not-a-study"), { distDir: "/nonexistent" });
    expect(unknown.status).toBe(404);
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

    const get = (page: string) =>
      handleMarketingRequest(marketingReq(page, { headers: { cookie: cookieHeader } }), { distDir: "/nonexistent" });

    // Umbrella page: four Clarity studies plus Clarity-Maximus, enrollment through a Healthier profile.
    const mainRes = await get("/trial");
    expect(mainRes.status).toBe(200);
    const mainHtml = await mainRes.text();
    expect(mainHtml).toContain('<body data-study="">');
    for (const slug of ["ctdna", "organoids", "proteomics", "single-cell", "maximus"]) {
      expect(mainHtml).toContain(`href="/trial/${slug}"`);
    }
    expect(mainHtml.match(/class="study-card( wide)?"/g)?.length).toBe(5);
    // The umbrella page is an index: enrollment cards render only on study pages.
    expect(mainHtml).not.toContain('data-title="Enroll through Healthier"');
    expect(mainHtml).toContain("Step up, step down, or change course.");
    expect(mainHtml).toContain("Why it's free: every test starts with a question.");
    expect(mainHtml).not.toContain('id="apply-form"');
    expect(mainHtml).not.toContain("/trial/vendors");
    expect(mainHtml).not.toMatch(/at-home|mobile phlebotomy/i);
    expect(mainHtml).toContain("I'm an oncologist. How do the studies work with my practice?");

    // Each Clarity study page is index.html stamped with its study key.
    for (const slug of ["ctdna", "organoids", "proteomics", "single-cell"]) {
      const res = await get(`/trial/${slug}`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain(`<body data-study="${slug}">`);
    }

    // Clarity-Maximus keeps the original $50k study, case studies, and vendor directory.
    const maxRes = await get("/trial/maximus");
    expect(maxRes.status).toBe(200);
    const maxHtml = await maxRes.text();
    expect(maxHtml).toContain("$50,000 Personal Testing Fund");
    expect(maxHtml).toContain("Clarity-Maximus");
    expect(maxHtml).not.toMatch(/Full Picture Study/);
    expect(maxHtml).toContain("Eight ways patients use their $50,000 fund.");
    expect(maxHtml.match(/class="story-card"/g)?.length).toBe(8);
    expect(maxHtml).toContain("/trial/vendors");
    expect(maxHtml).toContain('data-enroll="signup"');
    expect(maxHtml).not.toContain('id="apply-form"');
    expect(maxHtml).not.toContain("case-9-vaccine");
    expect(maxHtml.match(/40% partner discount/g)?.length).toBe(4);
    for (const image of ["case-7-spatial.jpg", "case-8-functional.jpg", "case-10-biopsy.jpg"]) {
      expect(maxHtml).toContain(`/trial/images/${image}`);
      expect((await get(`/trial/images/${image}`)).status).toBe(200);
    }

    // Last night's single-trial version stays available, frozen, at /trial-v1.
    expect(setCookie).toContain("Path=/trial-v1");
    const v1Html = await (await get("/trial-v1")).text();
    expect(v1Html).toContain("The Full Picture Study");
    expect(v1Html).toContain("Eight ways patients use their $50,000 fund.");
    expect(v1Html).toContain('id="apply-form"');
    expect(v1Html).toContain('href="/trial-v1/vendors"');
    expect(v1Html).not.toContain('"/trial/vendors');
    const v1Vendors = await (await get("/trial-v1/vendors")).text();
    expect(v1Vendors).toContain('href="/trial-v1"');
    expect(v1Vendors).toContain("Personalis");

    const vendorsRes = await get("/trial/vendors");
    expect(vendorsRes.status).toBe(200);
    const vendorsHtml = await vendorsRes.text();
    expect(vendorsHtml).toContain("Personalis");
    expect(vendorsHtml).toContain("Signios Bio");
    expect(vendorsHtml).toContain("uEXPLORER");
    expect(vendorsHtml).toContain("Immune Monitoring");
    expect(vendorsHtml).not.toContain("vs. $8,250 list");
    expect(maxHtml).not.toContain("Up to 65% Off");
    expect(vendorsHtml).toContain("/trial/maximus");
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
