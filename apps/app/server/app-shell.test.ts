import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { getFunctionName, type FunctionReference } from "convex/server";
import { createWikiGateSession } from "@oncobase/wiki-content/gate-session";
import { createAppShellHandler, createWikiViteHandler } from "./app-shell";
import { GATE_CACHE_TTL_MS } from "./reader-access";

const TEST_GATE_SECRET = "app-shell-test-gate-secret";
const TEST_GATE_HASH = "sha256:app-shell-test-password";
const INDEX_HTML =
  "<!doctype html><html><head><link rel=\"icon\" type=\"image/svg+xml\" href=\"/favicon.svg\" /><title>Diana Wiki</title></head><body><div id=\"root\"></div></body></html>";
const LONG_DESCRIPTION =
  "Overview of fall 2026 open enrollment options for 2027 plans focusing on supplemental insurance to mitigate future financial risks for breast cancer patients and their families.";
const TRUNCATED_DESCRIPTION =
  "Overview of fall 2026 open enrollment options for 2027 plans focusing on supplemental insurance to mitigate future financial risks for breast cancer...";

function request(pathname: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Host", "127.0.0.1");
  return new Request(`http://127.0.0.1${pathname}`, {
    ...init,
    headers,
  });
}

async function authenticatedHeaders(extraCookie = "") {
  const token = await createWikiGateSession({
    gateVersion: JSON.stringify([true, TEST_GATE_HASH]),
    secret: TEST_GATE_SECRET,
    siteSlug: "diana",
  });
  return {
    Cookie: `authed=${token}${extraCookie ? `; ${extraCookie}` : ""}`,
  };
}

function fakeClient({ canAccessSensitive = true, passwordGate = true } = {}) {
  return {
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      switch (getFunctionName(ref)) {
        case "sites:gate":
          return { passwordGate, passwordHash: TEST_GATE_HASH, piiPatterns: [] };
        case "sites:getBySlug":
          return {
            slug: args.slug,
            config: {
              passwordGate,
              passwordHash: TEST_GATE_HASH,
            },
          };
        case "documents:listManifestPage":
          return {
            page: [{ slug: "wiki/public" }],
            isDone: true,
            continueCursor: null,
          };
        case "documents:listPdfAssetPathsPage":
          return {
            page: [],
            isDone: true,
            continueCursor: null,
          };
        case "documents:getBySlug":
          if (args.slug === "search") return null;
          if (args.slug === "private/plan") {
            if (args.includeSensitive !== true) return null;
            return {
              slug: "private/plan",
              title: "Private Plan",
              content: "# Private Plan",
              description: "Sensitive treatment planning details.",
              sensitive: true,
            };
          }
          return {
            slug: args.slug,
            title:
              args.slug === "index"
                ? "Index"
                : args.slug === "about/About"
                  ? "About This Wiki"
                  : args.slug === "wiki/long"
                    ? "Long Article"
                  : "Public",
            description: args.slug === "wiki/long" ? LONG_DESCRIPTION : "Public page",
            content: `# ${String(args.slug)}`,
            contentHash: `hash:${String(args.slug)}`,
            sensitive: false,
          };
        case "documents:listByTagPage":
          return {
            page: Array.from({ length: 6 }, (_, index) => ({
              slug: `wiki/tagged-${index}`,
              title: `Tagged ${index}`,
            })),
            isDone: true,
            continueCursor: "",
          };
        case "users:getSessionUser":
          return { _id: "user-1" };
        case "access:canUserAccessSlug":
          return canAccessSensitive;
        default:
          throw new Error(`Unexpected query ${getFunctionName(ref)}`);
      }
    },
    async action(ref: FunctionReference<"action">) {
      throw new Error(`Unexpected action ${getFunctionName(ref)}`);
    },
  };
}

describe("wiki Vite app-shell password gate", () => {
  let distDir = "";

  beforeEach(async () => {
    process.env.WIKI_GATE_SESSION_SECRET = TEST_GATE_SECRET;
    distDir = await mkdtemp(path.join(tmpdir(), "wiki-vite-app-shell-"));
    await mkdir(path.join(distDir, "assets"));
    await writeFile(path.join(distDir, "index.html"), INDEX_HTML);
    await writeFile(path.join(distDir, "assets", "app-deadbeef.js"), "export {};");
    await writeFile(
      path.join(distDir, "favicon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    );
    await writeFile(path.join(distDir, "robots.txt"), "User-agent: *\nDisallow: /\n");
  });

  afterEach(async () => {
    delete process.env.WIKI_GATE_SESSION_SECRET;
    await rm(distDir, { recursive: true, force: true });
  });

  test("education pages and markdown aliases open without a password using a separate cache", async () => {
    const handler = createWikiViteHandler({ client: fakeClient() as never, distDir });
    for (const route of ["/wiki/education/guides/how-the-immune-system-fights-cancer/index", "/wiki/education/guides/how-the-immune-system-fights-cancer/index.md"]) {
      const response = await handler(request(route));
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const html = await response.text();
      expect(html).toContain('name="wiki-reader-access" content="education"');
      expect(html).toContain('"publicAccessPartition":"education"');
      expect(html).toContain('"publicSessionVerified":true');
    }
    const route = "/wiki/education/guides/how-the-immune-system-fights-cancer/index";
    const hint = `wiki_reader_shell=${encodeURIComponent(JSON.stringify([route]))}`;
    const hinted = await handler(request(route, { headers: { Cookie: hint } }));
    expect((await hinted.text())).toContain('name="wiki-reader-access" content="education"');
    for (const route of ["/wiki/education-adjacent/index", "/private/plan", "/diagnostics", "/tools/dicom-viewer"]) {
      expect((await handler(request(route))).status).toBe(302);
    }
  });

  test("the dedicated education library is public even for a signed-in reader and has its own metadata", async () => {
    const handler = createWikiViteHandler({ client: fakeClient() as never, distDir });
    for (const headers of [{}, await authenticatedHeaders("wiki_user_session=test")]) {
      for (const route of ["/education", "/education/search?q=oncology", "/education/oncology-101/index", "/education/oncology-101/index.md"]) {
        const response = await handler(request(route, { headers }));
        expect(response.status).toBe(200);
        expect(response.headers.get("cache-control")).toBe("private, no-store");
        const html = await response.text();
        expect(html).toContain("Oncobase Education");
        expect(html).toContain('name="wiki-reader-access" content="education"');
        expect(html).toContain('name="wiki-reader-account" content="public"');
        expect(html).not.toContain('name="robots" content="noindex');
        expect(html).not.toContain('id="wiki-page-bootstrap"');
      }
    }
  });

  test("sensitive education pages cannot enter the dedicated public library with any cookie", async () => {
    const base = fakeClient();
    const client = { ...base, async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "documents:getBySlug" && String(args.slug).startsWith("wiki/education/private")) return null;
      return base.query(ref, args);
    } };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    for (const headers of [{}, await authenticatedHeaders("wiki_user_session=test")]) {
      expect((await handler(request("/education/private-case", { headers }))).status).toBe(404);
    }
    expect((await handler(request("/education/%252e%252e/care"))).status).toBe(404);
  });

  test("education directory aliases stay in education and preserve search and heading targets", async () => {
    const base = fakeClient();
    const client = { ...base, async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "documents:getBySlug" && args.slug === "wiki/education/oncology-101") return null;
      return base.query(ref, args);
    } };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const response = await handler(request("/education/oncology-101?q=immune"));
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("http://127.0.0.1/education/oncology-101/index?q=immune");
  });

  test("sensitive pages inside education retain the gate even with an account cookie", async () => {
    const base = fakeClient();
    const client = { ...base, async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "documents:getBySlug" && String(args.slug).startsWith("wiki/education/")) {
        return args.includeSensitive ? { slug: args.slug, content: "Private education case", sensitive: true } : null;
      }
      return base.query(ref, args);
    } };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const response = await handler(request("/wiki/education/private-case", { headers: { Cookie: "wiki_user_session=test" } }));
    expect(response.status).toBe(302);
    expect(await response.text()).not.toContain("Private education case");
  });

  test("a cached-route hint skips page payload work but preserves the gate and private HTML headers", async () => {
    const client = fakeClient();
    const lookup = spyOn(client, "query");
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const hint = `wiki_reader_shell=${encodeURIComponent(JSON.stringify(["/"]))}`;
    const anonymous = await handler(request("/", { headers: { Cookie: hint } }));
    const anonymousHtml = await anonymous.text();
    expect(anonymousHtml).toContain('<meta name="wiki-reader-access" content="landing" />');
    // Readable by the inline preload script at the top of the head, before the metas parse.
    expect(anonymousHtml).toContain('<html data-reader-access="landing" data-reader-start="false">');
    expect(anonymousHtml).not.toContain("wiki-page-bootstrap");
    lookup.mockClear();
    const response = await handler(request("/", { headers: await authenticatedHeaders(hint) }));
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(html).toContain('id="root"');
    expect(html).not.toContain('id="wiki-page-bootstrap"');
    expect(html).toContain('name="robots" content="noindex, nofollow"');
    expect(html).toContain('name="wiki-reader-account" content="public"');
    expect(html).not.toContain("user-1");
    expect(response.headers.has("X-Wiki-Reader-Account")).toBe(false);
    expect(lookup.mock.calls.some(([ref]) => getFunctionName(ref) === "documents:getBySlug")).toBe(false);
    const signedIn = await handler(request("/", { headers: await authenticatedHeaders(`${hint}; wiki_user_session=session-token`) }));
    expect(await signedIn.text()).toMatch(/name="wiki-reader-account" content="[a-f0-9]{64}"/);
    const full = await handler(request("/?readerCache=0", { headers: await authenticatedHeaders(hint) }));
    expect(await full.text()).toContain('id="wiki-page-bootstrap"');
    lookup.mockRestore();
  });

  test("legacy deployment flags cannot enable HTML handoff", async () => {
    const saved = [process.env.WIKI_HTML_FIRST, process.env.WIKI_HTML_FIRST_EXPERIMENT];
    process.env.WIKI_HTML_FIRST = "1";
    process.env.WIKI_HTML_FIRST_EXPERIMENT = "1";
    try {
      const handler = createWikiViteHandler({ client: fakeClient() as never, distDir });
      expect((await handler(request("/wiki/public"))).status).toBe(302);
      for (const pathname of ["/", "/?html-first=on", "/search", "/chat"]) {
        const response = await handler(request(pathname, { headers: await authenticatedHeaders() }));
        const body = await response.text();
        expect(response.status).toBe(200);
        expect(body).toContain('id="root"');
        expect(body).not.toContain('id="wiki-html-first"');
        expect(body.includes('id="wiki-page-bootstrap"')).toBe(pathname.startsWith("/?") || pathname === "/");
      }
    } finally {
      for (const [i, key] of ["WIKI_HTML_FIRST", "WIKI_HTML_FIRST_EXPERIMENT"].entries()) {
        if (saved[i] === undefined) delete process.env[key]; else process.env[key] = saved[i];
      }
    }
  });

  test("CSR supplies redacted public page data after the gate without another document lookup", async () => {
    const base = fakeClient();
    let bodyReads = 0;
    const client = { ...base, async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      const value = await base.query(ref, args);
      if (getFunctionName(ref) === "sites:gate") return { passwordGate: true, passwordHash: TEST_GATE_HASH,
        piiPatterns: [JSON.stringify({ pattern: "synthetic@example.com", replacement: "[redacted]" })] };
      if (getFunctionName(ref) === "documents:getBySlug" && value && typeof value === "object" && "content" in value) {
        bodyReads++;
        return { ...value, content: "Contact synthetic@example.com" };
      }
      return value;
    } };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    // Anonymous visitors get the landing page with no wiki data.
    const blocked = await handler(request("/"));
    const blockedHtml = await blocked.text();
    expect(blockedHtml).toContain('<meta name="wiki-reader-access" content="landing" />');
    expect(blockedHtml).not.toContain("wiki-page-bootstrap");
    expect(bodyReads).toBe(0);
    bodyReads = 0;
    const response = await handler(request("/", { headers: await authenticatedHeaders() }));
    const html = await response.text();
    expect(bodyReads).toBe(1);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(html).toContain('id="wiki-page-bootstrap"');
    expect(html).toContain("Contact [redacted]");
    expect(html).not.toContain("synthetic@example.com");
    expect(html).not.toContain('id="wiki-html-first"');
    const restricted = await handler(request("/private/plan", { headers: await authenticatedHeaders("wiki_user_session=session-token") }));
    expect(await restricted.text()).not.toContain('id="wiki-page-bootstrap"');
  });

  test("a cached render is not served after its document becomes restricted", async () => {
    let visible = true;
    const base = fakeClient();
    const client = { ...base, async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "documents:getBySlug") {
        return visible ? { slug: "index", title: "Home", content: "PUBLIC_RENDER_CACHE_BODY", contentHash: "same-hash", sensitive: false } : null;
      }
      return base.query(ref, args);
    } };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const headers = await authenticatedHeaders();
    expect(await (await handler(request("/", { headers }))).text()).toContain("PUBLIC_RENDER_CACHE_BODY");
    visible = false;
    const restricted = await (await handler(request("/", { headers }))).text();
    expect(restricted).not.toContain("PUBLIC_RENDER_CACHE_BODY");
    expect(restricted).not.toContain('id="wiki-page-bootstrap"');
  });

  test("a PII policy refresh invalidates cached HTML and its payload even at the same source hash", async () => {
    const originalNow = Date.now();
    let offset = 0;
    const clock = spyOn(Date, "now").mockImplementation(() => originalNow + offset);
    let replacement = "FIRST_REDACTION";
    const base = fakeClient();
    const client = { ...base, async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "documents:getBySlug") return {
        slug: "index", title: "Home", content: "PERSON_LITERAL", contentHash: "unchanged", sensitive: false,
      };
      if (getFunctionName(ref) === "sites:gate") return { passwordGate: true, passwordHash: TEST_GATE_HASH,
        piiPatterns: [JSON.stringify({ pattern: "PERSON_LITERAL", replacement })] };
      return base.query(ref, args);
    } };
    try {
      const headers = await authenticatedHeaders();
      const handler = createWikiViteHandler({ client: client as never, distDir });
      expect(await (await handler(request("/", { headers }))).text()).toContain("FIRST_REDACTION");
      replacement = "UPDATED_REDACTION";
      // Site policy is shared across requests for the gate cache window.
      offset = GATE_CACHE_TTL_MS + 1;
      const html = await (await handler(request("/", { headers }))).text();
      expect(html).toContain("UPDATED_REDACTION");
      expect(html).not.toContain("FIRST_REDACTION");
      expect(html).not.toContain("PERSON_LITERAL");
    } finally { clock.mockRestore(); }
  });

  describe("signed-in documents carry the API's own answers", () => {
    const identity = { siteSlug: "diana", scope: "session", authenticated: true, cacheVersion: "v1", cacheKey: "diana:session:abc:v1", userHash: "abc" };
    const restricted = { slug: "private/plan", title: "Private Plan", content: "# Private Plan", contentHash: "h", sensitive: true, tags: [], size: 14 };
    function dispatcher(pages: { pages: unknown[]; unavailable?: unknown[] }) {
      const seen: Request[] = [];
      const dispatch = async (inner: Request) => {
        seen.push(inner);
        const { pathname } = new URL(inner.url);
        if (pathname === "/api/wiki/session") return Response.json(identity);
        if (pathname === "/api/wiki/pages") return Response.json({ siteSlug: "diana", scope: "session", generatedAt: "", isDone: true, continueCursor: null, ...pages });
        return null;
      };
      return { dispatch, seen };
    }
    const payloadOf = (html: string) => JSON.parse(html.match(/<script id="wiki-page-bootstrap" type="application\/json">(.*?)<\/script>/s)?.[1] ?? "null");

    test("an allowed restricted page streams with the session identity, read with this request's cookies", async () => {
      const { dispatch, seen } = dispatcher({ pages: [restricted] });
      const shell = createAppShellHandler({ client: fakeClient() as never, distDir, dispatch });
      const headers = await authenticatedHeaders("wiki_user_session=session-token");
      const response = await shell(request("/private/plan", { headers }));
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const html = await response.text();
      expect(html).toContain('data-reader-start="true" data-reader-payload="session"');
      expect(payloadOf(html)).toMatchObject({ version: 2, scope: "session", identity, page: { slug: "private/plan", content: "# Private Plan", sensitive: true } });
      expect(html).toContain('id="wiki-navigation-bootstrap"');
      expect(seen.map(inner => `${new URL(inner.url).pathname}${new URL(inner.url).search}`).sort())
        .toEqual(["/api/wiki/pages?scope=session&slugs=private%2Fplan", "/api/wiki/session?scope=session"]);
      for (const inner of seen) expect(inner.headers.get("cookie")).toBe(headers.Cookie);
    });

    test("a page the API withholds is not inlined, and nothing restricted reaches the document", async () => {
      const { dispatch } = dispatcher({ pages: [], unavailable: [{ ...restricted, content: undefined, reason: "restricted" }] });
      const shell = createAppShellHandler({ client: fakeClient({ canAccessSensitive: false }) as never, distDir, dispatch });
      const html = await (await shell(request("/private/plan", { headers: await authenticatedHeaders("wiki_user_session=session-token") }))).text();
      expect(html).not.toContain("wiki-page-bootstrap");
      expect(html).not.toContain("# Private Plan");
      expect(html).not.toContain("wiki-navigation-bootstrap");
    });

    test("signed out, or with an explicit public scope, the session is never asked in-process", async () => {
      const { dispatch, seen } = dispatcher({ pages: [restricted] });
      const shell = createAppShellHandler({ client: fakeClient() as never, distDir, dispatch });
      const gated = await (await shell(request("/wiki/public", { headers: await authenticatedHeaders() }))).text();
      expect(payloadOf(gated)).toMatchObject({ version: 1, scope: "public" });
      expect(gated).toContain('data-reader-payload="public"');
      const explicit = await (await shell(request("/wiki/public?scope=public", { headers: await authenticatedHeaders("wiki_user_session=session-token") }))).text();
      expect(payloadOf(explicit)).toMatchObject({ version: 1, scope: "public" });
      expect(seen).toEqual([]);
    });
  });

  test("malformed percent-encoding is a client error, never a 500", async () => {
    const handler = createWikiViteHandler({ client: fakeClient() as never, distDir });
    for (const pathname of ["/wiki/%E0%A4%A", "/assets/%zz.js", "/%"]) {
      const response = await handler(request(pathname, { headers: await authenticatedHeaders() }));
      expect(response.status).toBe(404);
    }
    const shell = createAppShellHandler({ client: fakeClient() as never, distDir });
    const response = await shell(request("/wiki/%E0%A4%A"));
    expect(response.status).toBe(400);
  });

  test("a missing file is never cacheable, and scanner paths end before any site lookup", async () => {
    let queries = 0;
    const counting = { query: async (...args: Parameters<ReturnType<typeof fakeClient>["query"]>) => { queries++; return fakeClient().query(...args); } };
    const handler = createWikiViteHandler({ client: counting as never, distDir });
    // The platform adds a one-year immutable header to /assets/* responses
    // that do not set their own. A chunk missing mid-deploy must not stick.
    for (const pathname of ["/assets/missing-chunk.js", "/apple-touch-icon-precomposed.png"]) {
      const response = await handler(request(pathname));
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
    queries = 0;
    for (const pathname of ["/.env", "/.git/config", "/wp-login.php", "/wp-admin/setup-config.php", "/.claude/settings.json"]) {
      const response = await handler(request(pathname));
      expect([pathname, response.status, response.headers.get("cache-control"), response.headers.get("location")])
        .toEqual([pathname, 404, "no-store", null]);
    }
    expect(queries).toBe(0);
  });

  test("the retired /__reader/ namespace is always a private 404", async () => {
    const handler = createWikiViteHandler({ client: fakeClient() as never, distDir });
    for (const pathname of ["/__reader/html/abc/def", "/__READER/x", "/%5f%5freader/x"]) {
      const response = await handler(request(pathname, { headers: await authenticatedHeaders() }));
      expect(response.status).toBe(404);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  test("shows signed-out visitors the landing page at the root without wiki data", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const response = await handler(request("/"));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(html).toContain('<meta name="wiki-reader-access" content="landing" />');
    expect(html).toContain("<title>Diana TNBC Knowledge Base</title>");
    expect(html).toContain('<meta property="og:image" content="http://127.0.0.1/landing/og-image.jpg" />');
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).not.toContain("wiki-page-bootstrap");
    expect(html).not.toContain("# index");
    // Signed-in readers get the wiki at the same URL, so it must stay private.
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toContain("Cookie");
    expect(response.headers.get("vary")).toContain("Host");

    const withToken = await handler(request("/?token=share"));
    expect(withToken.status).toBe(302);
    expect(withToken.headers.get("location")).toBe("http://127.0.0.1/sign-in?redirect=%2F");
  });

  test("sends anonymous deep links to the sign-in page with private redirects", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    for (const pathname of ["/wiki/public?view=compact", "/index"]) {
      const response = await handler(request(pathname));

      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(
        `http://127.0.0.1/sign-in?redirect=${encodeURIComponent(pathname)}`,
      );
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("vary")).toContain("Cookie");
      expect(response.headers.get("vary")).toContain("Host");
    }
  });

  test("gates standalone content APIs but accepts a signed gate cookie", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    for (const pathname of [
      "/api/wiki/pages?slugs=wiki/public",
      "/api/download?type=markdown",
      "/api/file?path=sources/public/source.pdf",
    ]) {
      const response = await handler(request(pathname));
      expect(response.status, pathname).toBe(401);
      expect(response.headers.get("cache-control"), pathname).toBe(
        "private, no-store",
      );
      expect(response.headers.get("vary"), pathname).toContain("Cookie");
      expect(response.headers.get("vary"), pathname).toContain("Host");
    }

    const authenticated = await handler(
      request("/api/wiki/pages?slugs=wiki/public", {
        headers: await authenticatedHeaders(),
      }),
    );
    expect(authenticated.status).toBe(200);
  });

  test("serves terms publicly with legal metadata while the wiki remains gated", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const response = await handler(request("/terms-and-conditions"));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(html).toContain("<title>Terms and Conditions — TNBC Knowledge Base</title>");
    expect(html).toContain(
      '<meta name="description" content="Terms and conditions for the Diana TNBC Knowledge Base." />',
    );
    expect(response.headers.get("location")).toBeNull();
  });

  describe("the oncobase.io marketing site", () => {
    // The marketing site never touches the wiki database, the gate, or a session.
    const noDatabase = {
      async query() {
        throw new Error("the marketing site must not query the database");
      },
    };
    const marketingRequest = (pathname: string, init: RequestInit = {}, host = "oncobase.io") => {
      const headers = new Headers(init.headers);
      headers.set("Host", host);
      return new Request(`https://${host}${pathname}`, { ...init, headers });
    };

    for (const [pathname, title, ogTitle] of [
      ["/", "Oncobase — an open-source knowledge base", "Oncobase: take control of your care"],
      ["/features", "Oncobase features", "Everything Oncobase can do"],
      ["/claims", "Claims engine | Oncobase", "Claims engine | Oncobase"],
      ["/claims/how-it-works", "Inside the Claims engine | Oncobase", "Inside the Claims engine | Oncobase"],
      ["/claims/ingestion", "From a paper to a verified result | Oncobase", "From a paper to a verified result | Oncobase"],
      ["/claims/quality", "Evals: how OnCo checks its claims | Oncobase", "Evals: how OnCo checks its claims | Oncobase"],
      ["/claims/reasoning", "Translating trials to your situation | Oncobase", "Translating trials to your situation | Oncobase"],
      ["/claims/workbench", "Evidence workbench | Oncobase", "Evidence workbench | Oncobase"],
      ["/claims/explorer", "The evidence under every claim | Oncobase", "The evidence under every claim | Oncobase"],
      ["/claims/decisions", "Where the claims meet your options | Oncobase", "Where the claims meet your options | Oncobase"],
      ["/claims/docs", "Claims engine docs | Oncobase", "Claims engine docs | Oncobase"],
      ["/claims/docs/kernel", "The reasoning kernel · Claims engine docs | Oncobase", "The reasoning kernel · Claims engine docs | Oncobase"],
      ["/design-guide", "Oncobase design guide", "Oncobase design guide"],
    ] as const) {
      test(`serves ${pathname} publicly, indexable, with its own share card and no gate`, async () => {
        const handler = createWikiViteHandler({ client: noDatabase as never, distDir });
        const response = await handler(marketingRequest(pathname));
        const html = await response.text();

        expect(response.status).toBe(200);
        expect(response.headers.get("location")).toBeNull();
        expect(html).toContain(`<title>${title}`);
        expect(html).toContain(`<meta property="og:title" content="${ogTitle}" />`);
        expect(html).toContain(`<meta property="og:image" content="https://oncobase.io/oncobase-og.jpg" />`);
        expect(html).toContain(`<link rel="canonical" href="https://oncobase.io${pathname}" />`);
        expect(html).toContain('<meta name="wiki-site" content="oncobase" />');
        expect(html).toContain('<meta name="wiki-reader-access" content="public" />');
        expect(html).toContain('<html data-wiki-site="oncobase">');
        expect(html).not.toContain("noindex");
        // No wiki page data rides along on a public marketing page.
        expect(html).not.toContain('id="wiki-page-bootstrap"');
      });
    }

    test("has no wiki, sign-in, education, or API", async () => {
      const handler = createWikiViteHandler({ client: noDatabase as never, distDir });
      for (const pathname of ["/wiki/index", "/sign-in", "/login", "/education", "/api/wiki/session", "/api/wiki/telemetry", "/tools/dicom-viewer"]) {
        const response = await handler(marketingRequest(pathname));
        expect(response.status, pathname).toBe(404);
      }
      const post = await handler(marketingRequest("/", { method: "POST" }));
      expect(post.status).toBe(405);
    });

    test("serves built files and the markdown and text files for agents", async () => {
      await mkdir(path.join(distDir, "landing"), { recursive: true });
      await writeFile(path.join(distDir, "landing", "x.webp"), "webp");
      await writeFile(path.join(distDir, "features.md"), "# Features");
      await mkdir(path.join(distDir, "features"), { recursive: true });
      await writeFile(path.join(distDir, "features", "shot.jpg"), "jpg");
      const handler = createWikiViteHandler({ client: noDatabase as never, distDir });
      const image = await handler(marketingRequest("/landing/x.webp"));
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/webp");
      const markdown = await handler(marketingRequest("/features.md"));
      expect(markdown.headers.get("content-type")).toContain("markdown");
      expect(await markdown.text()).toBe("# Features");
      // A folder that shares a page's name does not shadow the page.
      const page = await handler(marketingRequest("/features"));
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("Oncobase features");
      expect((await handler(marketingRequest("/index.html"))).status).toBe(404);
    });

    test("allows indexing and lists its pages", async () => {
      const handler = createWikiViteHandler({ client: noDatabase as never, distDir });
      expect(await (await handler(marketingRequest("/robots.txt"))).text()).toBe(
        "User-agent: *\nAllow: /\nSitemap: https://oncobase.io/sitemap.xml\n",
      );
      const sitemap = await (await handler(marketingRequest("/sitemap.xml"))).text();
      for (const page of ["https://oncobase.io/", "https://oncobase.io/features", "https://oncobase.io/claims", "https://oncobase.io/claims/how-it-works", "https://oncobase.io/claims/docs", "https://oncobase.io/claims/docs/compiler", "https://oncobase.io/design-guide"]) {
        expect(sitemap).toContain(`<loc>${page}</loc>`);
      }
      expect(sitemap).not.toContain("/compare");
    });

    test("/compare moved into the features page", async () => {
      const handler = createWikiViteHandler({ client: noDatabase as never, distDir });
      const response = await handler(marketingRequest("/compare"));
      expect(response.status).toBe(301);
      expect(response.headers.get("location")).toBe("https://oncobase.io/features#compare");
    });

    test("the API function treats the marketing host as having no API", async () => {
      const { isMarketingRequest } = await import("./marketing-host");
      expect(isMarketingRequest(marketingRequest("/api/wiki/session"))).toBe(true);
      expect(isMarketingRequest(new Request("https://diana-tnbc.com/api/wiki/session", { headers: { Host: "diana-tnbc.com" } }))).toBe(false);
    });

    test("subdomains and ONCOBASE_SITE_HOSTS aliases serve it too", async () => {
      const handler = createWikiViteHandler({ client: noDatabase as never, distDir });
      expect((await handler(marketingRequest("/", {}, "www.oncobase.io"))).status).toBe(200);
      const before = process.env.ONCOBASE_SITE_HOSTS;
      process.env.ONCOBASE_SITE_HOSTS = "oncobase-preview.vercel.app";
      try {
        const html = await (await handler(marketingRequest("/features", {}, "oncobase-preview.vercel.app"))).text();
        expect(html).toContain('<meta name="wiki-site" content="oncobase" />');
      } finally {
        if (before === undefined) delete process.env.ONCOBASE_SITE_HOSTS;
        else process.env.ONCOBASE_SITE_HOSTS = before;
      }
    });
  });

  test("Diana's site sends the Oncobase pages to oncobase.io", async () => {
    const handler = createWikiViteHandler({ client: fakeClient() as never, distDir });
    const features = await handler(new Request("https://diana-tnbc.com/features?ref=old", { headers: { Host: "diana-tnbc.com" } }));
    expect(features.status).toBe(301);
    expect(features.headers.get("location")).toBe("https://oncobase.io/features?ref=old");
    const compare = await handler(new Request("https://diana-tnbc.com/compare", { headers: { Host: "diana-tnbc.com" } }));
    expect(compare.headers.get("location")).toBe("https://oncobase.io/compare");
    // The markdown twins agents learned on this domain move too.
    const markdown = await handler(new Request("https://diana-tnbc.com/features.md", { headers: { Host: "diana-tnbc.com" } }));
    expect(markdown.status).toBe(301);
    expect(markdown.headers.get("location")).toBe("https://oncobase.io/features.md");
    // Locally the other site is oncobase.localhost on the same port.
    const local = await handler(new Request("http://localhost:3000/features", { headers: { Host: "localhost:3000" } }));
    expect(local.headers.get("location")).toBe("http://oncobase.localhost:3000/features");
    // Diana's own pages are untouched.
    const education = await handler(request("/education"));
    expect(education.status).not.toBe(301);
  });

  test("rejects the unsigned legacy gate cookie", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const response = await handler(
      request("/wiki/public", { headers: { Cookie: "authed=true" } }),
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "http://127.0.0.1/sign-in?redirect=%2Fwiki%2Fpublic",
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toContain("Cookie");
    expect(response.headers.get("vary")).toContain("Host");
  });

  test("exchanges ?token=<site password> for a gate session on the clean URL", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const before = process.env.DIANA_WIKI_PASSWORD_HASH;
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("diana")));
    process.env.DIANA_WIKI_PASSWORD_HASH = `sha256:${Array.from(digest, b => b.toString(16).padStart(2, "0")).join("")}`;
    let response: Response;
    try {
      response = await handler(request("/wiki/public?token=diana&view=compact"));
    } finally {
      if (before === undefined) delete process.env.DIANA_WIKI_PASSWORD_HASH;
      else process.env.DIANA_WIKI_PASSWORD_HASH = before;
    }

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "http://127.0.0.1/wiki/public?view=compact",
    );
    expect(response.headers.get("set-cookie")).toMatch(/^authed=[^;]+; HttpOnly; SameSite=Lax; Path=\//);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  test("ignores a wrong ?token= and strips it from the sign-in redirect", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const response = await handler(
      request("/wiki/public?token=wrong&view=compact"),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "http://127.0.0.1/sign-in?redirect=%2Fwiki%2Fpublic%3Fview%3Dcompact",
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  test("keeps authenticated login redirects on the current origin", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });
    const headers = await authenticatedHeaders();

    const local = await handler(
      request("/login?redirect=%2Fwiki%2Fpublic%3Fview%3Dcompact", { headers }),
    );
    expect(local.status).toBe(302);
    expect(local.headers.get("location")).toBe(
      "http://127.0.0.1/wiki/public?view=compact",
    );

    for (const redirect of ["https://evil.example/phish", "//evil.example/phish"]) {
      const unsafe = await handler(
        request(`/login?redirect=${encodeURIComponent(redirect)}`, { headers }),
      );
      expect(unsafe.status).toBe(302);
      expect(unsafe.headers.get("location")).toBe("http://127.0.0.1/");
    }
  });

  test("serves the sign-in page like login and sends signed-in readers onward", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const signedOut = await handler(request("/sign-in?redirect=%2Fwiki%2Fpublic"));
    expect(signedOut.status).toBe(200);
    const html = await signedOut.text();
    expect(html).toContain("<title>Sign in — Diana TNBC Knowledge Base</title>");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');

    const signedIn = await handler(
      request("/sign-in?redirect=%2Fwiki%2Fpublic", {
        headers: await authenticatedHeaders(),
      }),
    );
    expect(signedIn.status).toBe(302);
    expect(signedIn.headers.get("location")).toBe("http://127.0.0.1/wiki/public");
  });

  test("serves authenticated HTML privately while keeping hashed assets immutable", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    for (const pathname of ["/", "/wiki/public"]) {
      const response = await handler(
        request(pathname, { headers: await authenticatedHeaders() }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("vary")).toContain("Cookie");
      expect(await response.text()).toContain('<div id="root"></div>');
    }

    const asset = await handler(request("/assets/app-deadbeef.js"));
    expect(asset.status).toBe(200);
    expect(asset.headers.get("cache-control")).toBe(
      "public, max-age=31536000, immutable",
    );
  });

  test("only a private, session-verified response can bootstrap automatic public scope", async () => {
    for (const passwordGate of [true, false]) {
      const client = fakeClient({ passwordGate });
      const handler = createWikiViteHandler({ client: client as never, distDir });
      for (const signedIn of [false, true]) {
        const response = await handler(request("/wiki/public", { headers: await authenticatedHeaders(signedIn ? "wiki_user_session=session-token" : "") }));
        const html = await response.text();
        expect(html.includes('"publicSessionVerified":true')).toBe(passwordGate && !signedIn);
        if (html.includes('"publicSessionVerified":true')) expect(response.headers.get("cache-control")).toBe("private, no-store");
      }
    }
    const client = fakeClient();
    const query = client.query;
    client.query = async (ref, args) => {
      if (getFunctionName(ref) === "users:getSessionUser") throw new Error("Session lookup failed");
      return query(ref, args);
    };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const response = await handler(request("/wiki/public", { headers: await authenticatedHeaders("wiki_user_session=session-token") }));
    expect(await response.text()).not.toContain('"publicSessionVerified":true');
  });

  test("serves the favicon and a gate-aware robots policy outside the password gate", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const favicon = await handler(request("/favicon.svg"));
    expect(favicon.status).toBe(200);
    expect(favicon.headers.get("content-type")).toBe("image/svg+xml");
    expect(favicon.headers.get("cache-control")).toBe("no-cache");

    const robots = await handler(request("/robots.txt"));
    expect(robots.status).toBe(200);
    expect(robots.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(robots.headers.get("cache-control")).toBe("no-cache");
    expect(robots.headers.get("vary")).toBe("Host");
    expect(await robots.text()).toBe("User-agent: *\nDisallow: /\nAllow: /education\nSitemap: http://127.0.0.1/sitemap.xml\n");

    const publicHandler = createWikiViteHandler({
      client: fakeClient({ passwordGate: false }) as never,
      distDir,
    });
    const publicRobots = await publicHandler(request("/robots.txt"));
    expect(await publicRobots.text()).toBe("User-agent: *\nAllow: /\nSitemap: http://127.0.0.1/sitemap.xml\n");

    // A gated site lists only its public education library; an open site lists its public pages.
    const listing = (passwordGate: boolean) => ({
      async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
        if (getFunctionName(ref) === "documents:listManifestPage") {
          return { page: [{ slug: "index" }, { slug: "wiki/public" }, { slug: "wiki/education/cells & <signals>" }, { slug: "wiki/education/index" }], isDone: true, continueCursor: null };
        }
        return fakeClient({ passwordGate }).query(ref, args);
      },
    });
    const gatedSitemap = await createWikiViteHandler({ client: listing(true) as never, distDir })(request("/sitemap.xml"));
    expect(gatedSitemap.status).toBe(200);
    expect(gatedSitemap.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(gatedSitemap.headers.get("cache-control")).toBe("public, max-age=3600");
    const gatedXml = await gatedSitemap.text();
    expect(gatedXml.match(/<loc>[^<]*<\/loc>/g)).toEqual([
      "<loc>http://127.0.0.1/education</loc>",
      "<loc>http://127.0.0.1/education/cells%20%26%20%3Csignals%3E</loc>",
      "<loc>http://127.0.0.1/education/index</loc>",
    ]);
    expect(gatedXml).not.toContain("wiki/public");
    const openXml = await (await createWikiViteHandler({ client: listing(false) as never, distDir })(request("/sitemap.xml"))).text();
    expect(openXml).toContain("<loc>http://127.0.0.1/</loc>");
    expect(openXml).toContain("<loc>http://127.0.0.1/wiki/public</loc>");

    const shell = await handler(
      request("/", { headers: await authenticatedHeaders() }),
    );
    expect(await shell.text()).toContain(
      '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />',
    );
  });

  test("keeps every password-gated shell out of indexes without exposing canonicals", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    for (const pathname of ["/", "/index", "/about/About", "/search"]) {
      const response = await handler(
        request(pathname, { headers: await authenticatedHeaders() }),
      );
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(html).not.toContain('rel="canonical"');
      expect(html).not.toContain('property="og:url"');
    }

    const home = await handler(request("/", { headers: await authenticatedHeaders() }));
    const homeHtml = await home.text();
    expect(homeHtml).toContain(
      '<meta name="twitter:title" content="TNBC Knowledge Base" />',
    );
    expect(homeHtml).toContain(
      '<meta property="og:title" content="Home" />',
    );

    const about = await handler(
      request("/about/About", { headers: await authenticatedHeaders() }),
    );
    expect(await about.text()).toContain(
      '<meta name="twitter:title" content="About This Wiki" />',
    );

    const login = await handler(request("/login?redirect=%2F"));
    const loginHtml = await login.text();
    expect(loginHtml).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(loginHtml).toContain(
      '<meta name="twitter:title" content="It takes a village" />',
    );
    expect(loginHtml).not.toContain('rel="canonical"');
  });

  test("renders route-specific titles, descriptions, and social metadata before hydration", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });
    const authenticated = { headers: await authenticatedHeaders() };
    const cases = [
      {
        path: "/",
        title: "Home — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "Home",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/index",
        title: "Home — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "Home",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/wiki/public",
        title: "Public — TNBC Knowledge Base",
        description: "Public page",
        openGraphTitle: "Public",
        twitterTitle: "Public",
      },
      {
        path: "/tags/summary",
        title: "Tag: summary — TNBC Knowledge Base",
        description: '6 pages tagged "summary"',
        openGraphTitle: "Tag: summary",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/search",
        title: "Search — TNBC Knowledge Base",
        description: "Search across all wiki pages",
        openGraphTitle: "Search",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/comments",
        title: "Comments — TNBC Knowledge Base",
        description: "Recent comments and discussions",
        openGraphTitle: "Comments",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/chat/thread-1",
        title: "Chat — TNBC Knowledge Base",
        description: "Ask questions about TNBC research and treatment",
        openGraphTitle: "Chat",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/diagnostics",
        title: "Diagnostics — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "TNBC Knowledge Base",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/diagnostics/imaging",
        title: "Diagnostic Imaging — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "TNBC Knowledge Base",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/diagnostics/cellularity",
        title: "Tumor-Bed Cellularity — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "TNBC Knowledge Base",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/tools/dicom-viewer",
        title: "DICOM Viewer — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "TNBC Knowledge Base",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/tools/dicom-compare",
        title: "DICOM Comparison — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "TNBC Knowledge Base",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/tools/medical-deduction",
        title: "Medical Expense Deduction Calculator — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "TNBC Knowledge Base",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/admin/users",
        title: "Admin Users — TNBC Knowledge Base",
        description: "Breast cancer research and treatment knowledge base",
        openGraphTitle: "TNBC Knowledge Base",
        twitterTitle: "TNBC Knowledge Base",
      },
    ];

    for (const route of cases) {
      const response = await handler(request(route.path, authenticated));
      const html = await response.text();
      const escapedDescription = route.description.replace(/"/g, "&quot;");

      expect(html).toContain(`<title>${route.title}</title>`);
      if (route.path === "/wiki/public") {
        expect(html).toContain('<meta property="og:image" content="http://127.0.0.1/api/share-image?path=%2Fwiki%2Fpublic" />');
        expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
      }
      expect(html).toContain(
        `<meta name="description" content="${escapedDescription}" />`,
      );
      expect(html).toContain(
        `<meta property="og:title" content="${route.openGraphTitle}" />`,
      );
      expect(html).toContain(
        `<meta name="twitter:title" content="${route.twitterTitle}" />`,
      );
    }

    const article = await handler(request("/wiki/long", authenticated));
    const articleHtml = await article.text();
    expect(articleHtml).toContain(
      `<meta name="description" content="${TRUNCATED_DESCRIPTION}" />`,
    );
    expect(articleHtml).toContain(
      `<meta name="twitter:description" content="${TRUNCATED_DESCRIPTION}" />`,
    );

    const login = await handler(request("/login?redirect=%2F"));
    const loginHtml = await login.text();
    expect(loginHtml).toContain("<title>Diana TNBC Knowledge Base</title>");
    expect(loginHtml).toContain(
      '<meta name="description" content="Diana’s records, scans, and research in one knowledge base, so everyone helping with her triple-negative breast cancer care can work from the same page." />',
    );
    expect(loginHtml).toContain(
      '<meta property="og:title" content="It takes a village" />',
    );
    // Link previews ignore relative images.
    expect(loginHtml).toContain(
      '<meta property="og:image" content="http://127.0.0.1/landing/og-image.jpg" />',
    );
    expect(loginHtml).toContain(
      '<meta name="twitter:card" content="summary_large_image" />',
    );
  });

  test("renders sensitive metadata only for an authorized user session", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });
    const authenticated = {
      headers: {
        Cookie: (await authenticatedHeaders("wiki_user_session=session-token")).Cookie,
      },
    };

    const authorized = await handler(request("/private/plan", authenticated));
    const authorizedHtml = await authorized.text();

    expect(authorized.status).toBe(200);
    expect(authorized.headers.get("cache-control")).toBe("private, no-store");
    expect(authorized.headers.get("vary")).toContain("Cookie");
    expect(authorizedHtml).toContain(
      "<title>Private Plan — TNBC Knowledge Base</title>",
    );
    expect(authorizedHtml).toContain(
      '<meta name="description" content="Sensitive treatment planning details." />',
    );
    expect(authorizedHtml).toContain(
      '<meta name="robots" content="noindex, nofollow" />',
    );
    expect(authorizedHtml).not.toContain('rel="canonical"');
    expect(authorizedHtml).not.toContain('property="og:url"');
  });

  test("does not expose sensitive metadata without per-slug session access", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient({ canAccessSensitive: false }) as never,
      distDir,
    });

    const anonymousHeaders: Array<Record<string, string>> = [
      await authenticatedHeaders(),
      await authenticatedHeaders("wiki_user_session=session-token"),
      { "User-Agent": "Slackbot-LinkExpanding 1.0" },
    ];
    for (const headers of anonymousHeaders) {
      const response = await handler(request("/private/plan", { headers }));
      const html = await response.text();

      expect(html).not.toContain("Private Plan");
      expect(html).not.toContain("Sensitive treatment planning details.");
      expect(html).not.toContain('rel="canonical"');
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  test("serves the same route metadata to preview bots without exposing canonicals", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });
    const botHeaders = { "User-Agent": "Slackbot-LinkExpanding 1.0" };
    const cases = [
      {
        // A shared bare domain opens the landing page for signed-out readers.
        path: "/",
        title: "Diana TNBC Knowledge Base",
        description:
          "Diana’s records, scans, and research in one knowledge base, so everyone helping with her triple-negative breast cancer care can work from the same page.",
        openGraphTitle: "It takes a village",
        twitterTitle: "It takes a village",
      },
      {
        path: "/wiki/long",
        title: "Long Article — TNBC Knowledge Base",
        description: TRUNCATED_DESCRIPTION,
        openGraphTitle: "Long Article",
        twitterTitle: "Long Article",
      },
      {
        path: "/tags/summary",
        title: "Tag: summary — TNBC Knowledge Base",
        description: '6 pages tagged "summary"',
        openGraphTitle: "Tag: summary",
        twitterTitle: "TNBC Knowledge Base",
      },
      {
        path: "/search",
        title: "Search — TNBC Knowledge Base",
        description: "Search across all wiki pages",
        openGraphTitle: "Search",
        twitterTitle: "TNBC Knowledge Base",
      },
    ];

    for (const route of cases) {
      const response = await handler(request(route.path, { headers: botHeaders }));
      const html = await response.text();
      const escapedDescription = route.description.replace(/"/g, "&quot;");

      expect(response.status).toBe(200);
      expect(html).toContain(`<title>${route.title}</title>`);
      expect(html).toContain(
        `<meta name="description" content="${escapedDescription}">`,
      );
      expect(html).toContain(
        `<meta property="og:title" content="${route.openGraphTitle}">`,
      );
      expect(html).toContain(
        `<meta name="twitter:title" content="${route.twitterTitle}">`,
      );
      expect(html).toContain('<meta name="robots" content="noindex,nofollow">');
      expect(html).not.toContain('rel="canonical"');
      expect(html).not.toContain('property="og:url"');
    }
  });

  test("serves markdown article aliases through the app shell", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    for (const pathname of ["/wiki/public.md", "/wiki/public.mdx"]) {
      const response = await handler(
        request(pathname, { headers: await authenticatedHeaders() }),
      );

      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(await response.text()).toContain(
        "<title>Public — TNBC Knowledge Base</title>",
      );
    }
  });

  test("canonical document requests reuse one indexed lookup, and never wait for the slice's listing", async () => {
    const client = fakeClient({ passwordGate: false });
    const query = client.query.bind(client);
    const calls: string[] = [];
    let releaseListing!: () => void;
    const listingHeld = new Promise<void>(resolve => { releaseListing = resolve; });
    client.query = async (ref, args) => {
      calls.push(getFunctionName(ref));
      if (getFunctionName(ref) === "documents:listManifestPage") await listingHeld;
      return query(ref, args);
    };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const response = await handler(request("/wiki/public"));
    expect(response.status).toBe(200);
    // The headers and the document head arrive while the listing is still held.
    const reader = response.body!.getReader();
    const head = new TextDecoder().decode((await reader.read()).value);
    expect(head).toContain("<title>Public — TNBC Knowledge Base</title>");
    expect(head).not.toContain('id="wiki-navigation-bootstrap"');
    releaseListing();
    let rest = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) rest += new TextDecoder().decode(chunk.value);
    expect(rest).toContain('id="wiki-page-bootstrap"');
    expect(rest).toContain('id="wiki-navigation-bootstrap"');
    expect(calls.filter(name => name === "documents:getBySlug")).toHaveLength(1);
    // The listing is cached: at most one read per cache lifetime, not per document.
    await (await handler(request("/wiki/public"))).text();
    expect(calls.filter(name => name === "documents:listManifestPage")).toHaveLength(1);
  });

  test("an indexed miss still resolves case-insensitive canonical redirects", async () => {
    const client = fakeClient({ passwordGate: false });
    const query = client.query.bind(client);
    client.query = async (ref, args) => {
      if (getFunctionName(ref) === "documents:getBySlug" && args.slug === "WIKI/PUBLIC") return null;
      return query(ref, args);
    };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const response = await handler(request("/WIKI/PUBLIC?view=compact"));
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://127.0.0.1/wiki/public?view=compact");
  });

  test("app routes skip the canonical page lookup and the site listing", async () => {
    const client = fakeClient({ passwordGate: false });
    const query = client.query.bind(client);
    const calls: string[] = [];
    client.query = async (ref, args) => {
      calls.push(getFunctionName(ref));
      return query(ref, args);
    };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    for (const pathname of ["/chat", "/admin", "/diagnostics", "/Search", "/tools/medical-deduction"]) {
      const response = await handler(request(pathname));
      expect(response.status).toBe(200);
      await response.text();
    }
    expect(calls).not.toContain("documents:listManifestPage");
    expect(calls).not.toContain("documents:getBySlug");
  });

  test("concurrent cold requests share one site listing", async () => {
    const client = fakeClient({ passwordGate: false });
    const query = client.query.bind(client);
    let listings = 0;
    client.query = async (ref, args) => {
      if (getFunctionName(ref) === "documents:listManifestPage" && !args.cursor) listings++;
      if (getFunctionName(ref) === "documents:getBySlug" && String(args.slug).startsWith("WIKI/")) return null;
      return query(ref, args);
    };
    const handler = createWikiViteHandler({ client: client as never, distDir });
    const responses = await Promise.all(["/WIKI/PUBLIC", "/WIKI/PUBLIC?a=1", "/WIKI/PUBLIC?a=2"].map(pathname => handler(request(pathname))));
    for (const response of responses) expect(response.status).toBe(307);
    expect(listings).toBe(1);
  });

  test("permanently removes trailing slashes while preserving query parameters", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const response = await handler(
      request("/wiki/public/?view=compact", {
        headers: await authenticatedHeaders(),
      }),
    );

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(
      "http://127.0.0.1/wiki/public?view=compact",
    );
  });

  test("normalizes anonymous URLs before the gate without bypassing protected pages", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    for (const method of ["GET", "HEAD"]) {
      for (const pathname of ["/login", "/terms-and-conditions", "/wiki/public"]) {
        const response = await handler(request(`${pathname}/?view=compact`, { method }));
        expect(response.status).toBe(308);
        expect(response.headers.get("location")).toBe(
          `http://127.0.0.1${pathname}?view=compact`,
        );
        const canonical = await handler(request(`${pathname}?view=compact`, { method }));
        expect(canonical.status).toBe(pathname === "/wiki/public" ? 302 : 200);
        if (pathname === "/wiki/public") {
          expect(canonical.headers.get("location")).toBe(
            "http://127.0.0.1/sign-in?redirect=%2Fwiki%2Fpublic%3Fview%3Dcompact",
          );
          expect(canonical.headers.get("cache-control")).toBe("private, no-store");
        }
      }
    }
  });

  test("preserves the explicit about directory canonical redirect", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const response = await handler(
      request("/about?view=compact", {
        headers: await authenticatedHeaders(),
      }),
    );

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://127.0.0.1/about/Index?view=compact",
    );
  });

  test("preserves legacy application route canonicals and query parameters", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });
    const headers = await authenticatedHeaders();

    const timeline = await handler(
      request("/timeline?studySet=follow-up", { headers }),
    );
    expect(timeline.status).toBe(307);
    expect(timeline.headers.get("location")).toBe(
      "http://127.0.0.1/diagnostics?studySet=follow-up",
    );

    const adminAccess = await handler(
      request("/admin/access?view=hidden", { headers }),
    );
    expect(adminAccess.status).toBe(307);
    expect(adminAccess.headers.get("location")).toBe(
      "http://127.0.0.1/admin/pages?view=hidden",
    );
  });

  test("serves a function-embedded shell when no static root index exists", async () => {
    await rm(path.join(distDir, "index.html"));
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
      indexHtml: INDEX_HTML,
    });

    const anonymous = await handler(request("/"));
    expect(anonymous.status).toBe(200);
    expect(await anonymous.text()).toContain('<meta name="wiki-reader-access" content="landing" />');

    const authenticated = await handler(
      request("/", { headers: await authenticatedHeaders() }),
    );
    expect(authenticated.status).toBe(200);
    expect(await authenticated.text()).toContain('<div id="root"></div>');
  });

  test("never caches login HTML across authentication state", async () => {
    const handler = createWikiViteHandler({
      client: fakeClient() as never,
      distDir,
    });

    const response = await handler(request("/login?redirect=%2F"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("vary")).toContain("Cookie");
  });

  test("the combined server lazily serves API requests with the same password gate", async () => {
    const handler = createWikiViteHandler({ client: fakeClient() as never, distDir });
    const denied = await handler(request("/api/wiki/pages?scope=public&slugs=wiki/public"));
    expect(denied.status).toBe(401);
    expect(denied.headers.get("cache-control")).toBe("private, no-store");
    // Public identity is an existing gate-exempt endpoint; content is not.
    const identity = await handler(request("/api/wiki/session?scope=public"));
    expect(identity.status).toBe(200);
    expect(await identity.json()).toMatchObject({ scope: "public", authenticated: false });
    const headers = await authenticatedHeaders();
    const responses = await Promise.all([1, 2].map(() => handler(request("/api/wiki/pages?scope=public&slugs=wiki/public", { headers }))));
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ siteSlug: "diana", scope: "public", pages: [{ slug: "wiki/public" }] });
    }
    const html = await handler(request("/wiki/public", { headers }));
    expect(html.status).toBe(200);
    expect(await html.text()).toContain('id="wiki-page-bootstrap"');
  });

});
