const appDir = new URL("..", import.meta.url).pathname;
const port = Number(process.env.PORT ?? 62006);
const origin = `http://127.0.0.1:${port}`;
const localGatePasswordHash =
  "sha256:1b2fc9341a16ae4e30082965d537ae47c21a0f27fd43eab78330ed81751ae6db";
const localGateSessionSecret = "wiki-vite-standalone-gate-secret";

async function runCommand(command: string[], env: Record<string, string | undefined> = {}) {
  const proc = Bun.spawn(command, {
    cwd: appDir,
    env: { ...process.env, ...env },
    stdout: "inherit",
    stderr: "inherit",
  });
  const exitCode = await proc.exited;
  if (exitCode !== 0) {
    throw new Error(`${command.join(" ")} failed with exit ${exitCode}`);
  }
}

async function waitForServer() {
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${origin}/api/wiki/session`);
      if (response.ok) return;
    } catch {
      // Keep polling until the standalone server is ready.
    }
    await Bun.sleep(250);
  }
  throw new Error(`Timed out waiting for ${origin}`);
}

await runCommand(["bun", "run", "build"]);

const server = Bun.spawn(["bun", "server/standalone.ts"], {
  cwd: appDir,
  env: {
    ...process.env,
    PORT: String(port),
    DIANA_WIKI_PASSWORD_HASH:
      process.env.DIANA_WIKI_PASSWORD_HASH || localGatePasswordHash,
    WIKI_GATE_SESSION_SECRET:
      process.env.WIKI_GATE_SESSION_SECRET || localGateSessionSecret,
    // No AI Gateway credentials here, so page recommendations would answer 503
    // and fail the browser smoke's same-origin 5xx check. Empty turns them off
    // (404), which the palette treats as "no recommendations".
    PALETTE_JEV_MODELS: process.env.PALETTE_JEV_MODELS ?? "",
  },
  stdout: "inherit",
  stderr: "inherit",
});

try {
  await waitForServer();

  const gatedResponse = await fetch(`${origin}/wiki/logistics/insurance`, {
    redirect: "manual",
  });
  if (gatedResponse.status !== 302) {
    throw new Error(`Standalone route gate smoke failed: ${gatedResponse.status}`);
  }
  const gatedLocation = gatedResponse.headers.get("location") ?? "";
  if (!gatedLocation.includes("/sign-in") || !gatedLocation.includes("redirect=%2Fwiki%2Flogistics%2Finsurance")) {
    throw new Error(`Standalone route gate redirected to unexpected location: ${gatedLocation}`);
  }
  if (
    gatedResponse.headers.get("cache-control") !== "private, no-store" ||
    !gatedResponse.headers.get("vary")?.includes("Cookie")
  ) {
    throw new Error("Standalone deep route gate did not use auth-safe cache headers");
  }

  // The agent-readable files are public on both sites.
  for (const publicPath of ["/features.md", "/compare.md", "/claims.md", "/claims-ingestion.md", "/claims-quality.md", "/claims-reasoning.md", "/claims-explorer.md", "/claims-decisions.md", "/llms.txt"]) {
    const publicResponse = await fetch(`${origin}${publicPath}`, { redirect: "manual", headers: { Host: "oncobase.io" } });
    if (publicResponse.status !== 200) {
      throw new Error(`Standalone ${publicPath} should be public, got ${publicResponse.status}`);
    }
  }

  // oncobase.io is a separate public site on the same deployment: its marketing pages need no password, and
  // there is no wiki or API there. On Diana's host the old Oncobase pages redirect to it.
  for (const marketingPath of ["/", "/features", "/claims", "/claims/how-it-works", "/claims/ingestion", "/claims/quality", "/claims/reasoning", "/claims/explorer", "/claims/decisions", "/claims/docs", "/claims/docs/kernel", "/compare"]) {
    const marketingResponse = await fetch(`${origin}${marketingPath}`, { redirect: "manual", headers: { Host: "oncobase.io" } });
    if (marketingResponse.status !== 200) {
      throw new Error(`oncobase.io${marketingPath} should be public, got ${marketingResponse.status}`);
    }
  }
  for (const gatedPath of ["/wiki/index", "/api/wiki/session"]) {
    const response = await fetch(`${origin}${gatedPath}`, { redirect: "manual", headers: { Host: "oncobase.io" } });
    if (response.status !== 404) throw new Error(`oncobase.io${gatedPath} should be 404, got ${response.status}`);
  }
  const moved = await fetch(`${origin}/features`, { redirect: "manual", headers: { Host: "diana-tnbc.com" } });
  if (moved.status !== 301 || moved.headers.get("location") !== "https://oncobase.io/features") {
    throw new Error(`Diana's /features should redirect to oncobase.io, got ${moved.status} ${moved.headers.get("location")}`);
  }

  // Signed-out visitors see the landing page at "/" instead of a redirect.
  const gatedRootResponse = await fetch(`${origin}/`, {
    redirect: "manual",
  });
  if (gatedRootResponse.status !== 200) {
    throw new Error(`Standalone root landing smoke failed: ${gatedRootResponse.status}`);
  }
  const gatedRootHtml = await gatedRootResponse.text();
  if (!gatedRootHtml.includes('name="wiki-reader-access" content="landing"')) {
    throw new Error("Standalone root did not serve the landing page");
  }
  if (
    gatedRootResponse.headers.get("cache-control") !== "private, no-store" ||
    !gatedRootResponse.headers.get("vary")?.includes("Cookie")
  ) {
    throw new Error("Standalone root gate did not use auth-safe cache headers");
  }

  const botMetadataResponse = await fetch(`${origin}/wiki/logistics/insurance`, {
    headers: {
      Accept: "text/html",
      "User-Agent": "Slackbot-LinkExpanding 1.0",
    },
    redirect: "manual",
  });
  if (!botMetadataResponse.ok) {
    throw new Error(`Standalone bot metadata smoke failed: ${botMetadataResponse.status}`);
  }
  const botMetadataHtml = await botMetadataResponse.text();
  if (
    !/<title>[^<]*Insurance/i.test(botMetadataHtml) ||
    !/property="og:title" content="[^"]*Insurance/i.test(botMetadataHtml)
  ) {
    throw new Error("Standalone bot metadata smoke did not inject page-specific title/OG tags");
  }
  if (
    botMetadataHtml.includes('rel="canonical"') ||
    botMetadataHtml.includes('property="og:url"')
  ) {
    throw new Error("Standalone bot metadata smoke exposed a canonical URL behind the password gate");
  }
  // Wiki pages carry a per-page share image (/api/share-image), so the card is
  // the large-image kind and the image itself must render for the bot.
  const twitterImage = botMetadataHtml.match(/name="twitter:image" content="([^"]+)"/)?.[1];
  if (
    !/name="twitter:card" content="summary_large_image"/.test(botMetadataHtml) ||
    !/name="twitter:title" content="[^"]*Insurance/i.test(botMetadataHtml) ||
    !twitterImage
  ) {
    throw new Error("Standalone bot metadata smoke did not inject Twitter card tags");
  }
  const shareImage = await fetch(twitterImage.replaceAll("&amp;", "&"), { headers: { "User-Agent": "Slackbot-LinkExpanding 1.0" } });
  if (shareImage.status !== 200 || !shareImage.headers.get("content-type")?.startsWith("image/")) {
    throw new Error(`Standalone share image failed: ${shareImage.status} ${shareImage.headers.get("content-type")}`);
  }
  if (!/name="robots" content="noindex,nofollow"/.test(botMetadataHtml)) {
    throw new Error(
      "Standalone bot metadata smoke did not include the share-preview robots tag",
    );
  }
  if (!botMetadataResponse.headers.get("cache-control")?.includes("no-store")) {
    throw new Error("Standalone bot metadata smoke did not use share-preview cache headers");
  }

  // Anonymous reads on the default site fall back to the public education
  // library; they must never include care-wiki pages and stay uncacheable.
  for (const pathname of ["/api/wiki/manifest", "/api/search?q=diagnosis&limit=3"]) {
    const response = await fetch(`${origin}${pathname}`);
    if (response.status !== 200) throw new Error(`Standalone education fallback failed for ${pathname}: ${response.status}`);
    if (response.headers.get("cache-control") !== "private, no-store" || !response.headers.get("vary")?.includes("Cookie")) {
      throw new Error(`Standalone education fallback used unsafe cache headers for ${pathname}`);
    }
    const body = await response.json() as { pages?: Array<{ slug: string }>; results?: Array<{ slug: string }> };
    const slugs = [...(body.pages ?? []), ...(body.results ?? [])].map(page => page.slug);
    const leaked = slugs.filter(slug => !slug.toLowerCase().startsWith("wiki/education/"));
    if (leaked.length) throw new Error(`Standalone education fallback exposed care-wiki pages for ${pathname}: ${leaked.join(", ")}`);
  }

  for (const pathname of [
    "/api/wiki/pages?slugs=wiki/logistics/insurance",
    "/api/download?type=markdown",
    "/api/file?path=sources/example.pdf",
  ]) {
    const response = await fetch(`${origin}${pathname}`);
    if (response.status !== 401) {
      throw new Error(`Standalone API gate failed for ${pathname}: ${response.status}`);
    }
    if (
      response.headers.get("cache-control") !== "private, no-store" ||
      !response.headers.get("vary")?.includes("Cookie") ||
      !response.headers.get("vary")?.includes("Host")
    ) {
      throw new Error(`Standalone API gate used unsafe cache headers for ${pathname}`);
    }
  }

  const loginResponse = await fetch(`${origin}/api/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password: "diana" }),
  });
  if (!loginResponse.ok || !loginResponse.headers.get("set-cookie")?.includes("authed=v2.")) {
    throw new Error(`Standalone login smoke failed: ${loginResponse.status}`);
  }
  const authCookie = loginResponse.headers.get("set-cookie")?.split(";")[0] ?? "";

  const sessionResponse = await fetch(`${origin}/api/wiki/session`, {
    headers: { Cookie: authCookie },
  });
  if (!sessionResponse.ok) {
    throw new Error(`Standalone session smoke failed: ${sessionResponse.status}`);
  }

  const searchResponse = await fetch(`${origin}/api/search?q=diagnosis&limit=3`, {
    headers: { Cookie: authCookie },
  });
  if (!searchResponse.ok) {
    throw new Error(`Standalone search smoke failed: ${searchResponse.status}`);
  }

  const searchBody = await searchResponse.json();
  if (!Array.isArray(searchBody.results) || searchBody.results.length === 0) {
    throw new Error("Standalone search smoke returned no results");
  }

  const toolResponse = await fetch(`${origin}/api/tools`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: authCookie,
    },
    body: JSON.stringify({ tool: "search_wiki", args: { query: "diagnosis" } }),
  });
  if (!toolResponse.ok) {
    throw new Error(`Standalone tools smoke failed: ${toolResponse.status}`);
  }

  const toolBody = await toolResponse.json();
  if (!Array.isArray(toolBody) || toolBody.length === 0) {
    throw new Error("Standalone tools smoke returned no search results");
  }

  const chatMethodResponse = await fetch(`${origin}/api/chat`, {
    headers: { Cookie: authCookie },
  });
  if (chatMethodResponse.status !== 405 || chatMethodResponse.headers.get("allow") !== "POST") {
    throw new Error(`Standalone chat method smoke failed: ${chatMethodResponse.status}`);
  }

  const htmlResponse = await fetch(`${origin}/wiki/logistics/insurance`, {
    headers: { Cookie: authCookie },
  });
  if (!htmlResponse.ok) {
    throw new Error(`Standalone authed HTML smoke failed: ${htmlResponse.status}`);
  }
  const authedHtml = await htmlResponse.text();
  if (!/<title>[^<]*Insurance/i.test(authedHtml)) {
    throw new Error("Standalone authed HTML smoke did not inject page title");
  }
  if (!htmlResponse.headers.get("cache-control")?.includes("no-store")) {
    throw new Error("Standalone authed HTML smoke did not use private no-store cache headers");
  }

  const fileErrorResponse = await fetch(`${origin}/api/file`, {
    headers: { Cookie: authCookie },
  });
  if (fileErrorResponse.status !== 400) {
    throw new Error(`Standalone file validation smoke failed: ${fileErrorResponse.status}`);
  }

  await runCommand(["bun", "run", "test:e2e:preview"], {
    PLAYWRIGHT_BASE_URL: origin,
    WIKI_VITE_SMOKE_PATH: "/wiki/logistics/insurance",
    WIKI_VITE_SMOKE_START_PATH: "/wiki/treatment",
    // The local stack has no chat identity provider, so skip the Ask wiki step.
    WIKI_VITE_SMOKE_SKIP_CHAT: "1",
    WIKI_VITE_SMOKE_COOKIE: authCookie,
  });
} finally {
  server.kill();
  await server.exited.catch(() => undefined);
}
