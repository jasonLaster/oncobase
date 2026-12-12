import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { internal } from "../_generated/api";
import { journalText, yesterday } from "../journalDigest";

const modules = {
  "../journalDigest.ts": () => import("../journalDigest"),
  "../_generated/server.js": () => import("../_generated/server"),
};

test("Pacific yesterday across midnight, DST and New Year", () => {
  expect(yesterday(new Date("2027-01-01T16:00Z"))).toBe("2026-12-31");
  expect(yesterday(new Date("2026-03-09T07:01Z"))).toBe("2026-03-08");
  expect(yesterday(new Date("2026-11-02T07:59Z"))).toBe("2026-10-31");
});

test("only yesterday, including multiple topics and explicit years", () => {
  const journal = `## Tuesday, November 17th
Today
## Monday, November 16th
### First
See [[wiki/page|details]]
### Second
More
---
## 2026-11-15
Before
## Monday, November 16th, 2020
Old`;
  expect(journalText(journal, "2026-11-16")).toBe("First\nSee details\nSecond\nMore");
  expect(journalText(journal, "2026-11-15")).toBe("Before");
  expect(journalText(journal, "2026-11-14")).toBe("");
});

test("only verified readers with access get published text", async () => {
  const t = convexTest(schema, modules);
  const email = "reader@example.test";
  const day = "2026-11-16";
  const { user, doc } = await t.run(async ctx => {
    const siteId = await ctx.db.insert("sites", {
      slug: "diana", name: "Diana", domains: [], ownerEmail: "owner@example.test", status: "active",
      publishTokenHash: "fixture", createdAt: 1, updatedAt: 1,
      config: { passwordGate: false, enableChat: false, enableComments: false, enableDownloads: false },
      quotas: { monthlyOpenAITokens: 0, blobBytes: 0 },
    });
    const user = await ctx.db.insert("users", { siteId, email, createdAt: 1, updatedAt: 1 });
    const doc = await ctx.db.insert("documents", {
      siteId, slug: "about/Journal", title: "Journal", tags: [], updatedAt: 1,
      content: "## " + day + "\nReader copy", rawContent: "## " + day + "\nPrivate",
    });
    return { user, doc };
  });
  const read = () => t.query(internal.journalDigest.read, { day, email });
  await expect(read()).rejects.toThrow("verified");
  await t.run(ctx => ctx.db.patch(user, { emailVerifiedAt: 1 }));
  expect(await read()).toBe("Reader copy");
  await t.run(ctx => ctx.db.patch(doc, { sensitive: true }));
  await expect(read()).rejects.toThrow("unavailable");
  await t.run(ctx => ctx.db.patch(doc, { sensitive: false, deletedAt: 2 }));
  await expect(read()).rejects.toThrow("unavailable");
});

test("delivery is opt-in, skips empty days and retries with the same Resend key", async () => {
  const t = convexTest(schema, modules);
  const email = "reader@example.test";
  const day = yesterday(new Date());
  const doc = await t.run(async ctx => {
    const siteId = await ctx.db.insert("sites", {
      slug: "diana", name: "Diana", domains: [], ownerEmail: email, status: "active",
      publishTokenHash: "fixture", createdAt: 1, updatedAt: 1,
      config: { passwordGate: false, enableChat: false, enableComments: false, enableDownloads: false },
      quotas: { monthlyOpenAITokens: 0, blobBytes: 0 },
    });
    await ctx.db.insert("users", { siteId, email, emailVerifiedAt: 1, createdAt: 1, updatedAt: 1 });
    return ctx.db.insert("documents", {
      siteId, slug: "about/Journal", title: "Journal", tags: [], updatedAt: 1, content: "",
    });
  });
  const settings = {
    JOURNAL_DIGEST_ENABLED: "false", JOURNAL_DIGEST_TO: email,
    JOURNAL_DIGEST_FROM: "sender@example.test", RESEND_API_KEY: "fixture",
  };
  const saved = Object.keys(settings).map(k => [k, process.env[k]] as const);
  const transport = globalThis.fetch;
  const requests: Request[] = [];
  const send = () => t.action(internal.journalDigest.send, {});
  try {
    Object.assign(process.env, settings);
    globalThis.fetch = (async (input, init) => {
      requests.push(new Request(input, init));
      return new Response("{}", { status: requests.length === 1 ? 503 : 200 });
    }) as typeof fetch;
    expect(await send()).toBe("disabled");
    process.env.JOURNAL_DIGEST_ENABLED = "true";
    expect(await send()).toBe("no entry");
    expect(requests).toHaveLength(0);
    await t.run(ctx => ctx.db.patch(doc, { content: "## " + day + "\nYesterday" }));
    await expect(send()).rejects.toThrow("503");
    expect(await send()).toBe("accepted");
    expect(requests).toHaveLength(2);
    for (const request of requests) {
      expect(request.url).toBe("https://api.resend.com/emails");
      expect(request.headers.get("Idempotency-Key")).toBe("diana-journal/" + day);
      expect(await request.json()).toMatchObject({ to: [email], text: expect.stringContaining("Yesterday") });
    }
  } finally {
    globalThis.fetch = transport;
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
