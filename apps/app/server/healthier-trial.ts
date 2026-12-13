import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const COOKIE_NAME = "oncobase_trial_gate";
const DEFAULT_PASSWORD = "maximalist";
const TOKEN_PAYLOAD = "healthier-trial:v1";
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const ALLOWED_IMAGES = new Set([
  "case-1-ctdna.jpg",
  "case-2-organoids.jpg",
  "case-3-single-cell.jpg",
  "case-4-proteomics.jpg",
  "case-5-genomics.jpg",
  "case-6-imaging.jpg",
  "case-7-spatial.jpg",
  "case-8-functional.jpg",
  "case-10-biopsy.jpg",
]);

// Clarity study pages share index.html; the server stamps the study key on <body>.
// Last night's single-trial page (commit 60e2701bf), frozen at /trial-v1.
const V1_PREFIX = "/trial-v1";

const CLARITY_STUDY_SLUGS = new Set(["ctdna", "organoids", "proteomics", "single-cell"]);

function configuredPassword(): string {
  return process.env.HEALTHIER_TRIAL_PASSWORD || DEFAULT_PASSWORD;
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

function expectedToken(): string {
  const secret = process.env.HEALTHIER_TRIAL_COOKIE_SECRET || configuredPassword();
  return createHmac("sha256", secret).update(TOKEN_PAYLOAD, "utf8").digest("base64url");
}

function safeEqualString(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

function parseCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) === name) {
      return decodeURIComponent(trimmed.slice(eq + 1));
    }
  }
  return null;
}

function isUnlocked(request: Request): boolean {
  const provided = parseCookie(request.headers.get("cookie"), COOKIE_NAME);
  if (!provided) return false;
  return safeEqualString(provided, expectedToken());
}

function isSecureRequest(request: Request): boolean {
  const proto = request.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0]?.trim().toLowerCase() === "https";
  return new URL(request.url).protocol === "https:";
}

function safeNextPath(candidate: string | null | undefined): string {
  if (!candidate) return "/trial";
  if (candidate === "/trial" || candidate === V1_PREFIX || candidate === `${V1_PREFIX}/vendors`) return candidate;
  if (candidate.startsWith("/trial/") && !candidate.startsWith("//") && !candidate.includes("\\")) {
    return candidate;
  }
  return "/trial";
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function resolveAssetsDir(): string {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(moduleDir, "healthier-trial-assets"),
    path.join(process.cwd(), "apps/app/.vercel-functions/healthier-trial-assets"),
    path.join(process.cwd(), "apps/app/server/healthier-trial-assets"),
  ];
  for (const candidate of candidates) {
    if (existsSync(path.join(candidate, "index.html"))) {
      return candidate;
    }
  }
  throw new Error("Healthier trial assets directory not found");
}

function renderPasswordGateHtml({ error, nextPath }: { error?: string; nextPath: string }): string {
  const safeNext = escapeHtmlAttr(safeNextPath(nextPath));
  const errorBlock = error
    ? `<div class="error-banner" role="alert">${escapeHtmlAttr(error)}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Healthier — Clarity Studies</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500;600&family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg-page: #FAF9F6;
      --cobalt: #1E40C8;
      --cobalt-hover: #1734A8;
      --cobalt-tint: #EDF1FD;
      --cobalt-border: #CBD7F8;
      --rose-tint: #FCECEB;
      --rose-border: #F4D2CF;
      --rose-text: #B4342D;
      --ink: #161618;
      --ink-muted: #66635C;
      --ink-faint: #8C8880;
      --border: #E6E3DC;
      --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      --font-serif: 'Instrument Serif', Georgia, 'Times New Roman', serif;
      --font-mono: 'IBM Plex Mono', ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: var(--font-sans);
      color: var(--ink);
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background:
        radial-gradient(ellipse 60% 420px at 10% 0%, rgba(190, 216, 253, 0.72) 0%, rgba(190, 216, 253, 0) 72%),
        radial-gradient(ellipse 54% 440px at 90% 8%, rgba(247, 212, 178, 0.78) 0%, rgba(247, 212, 178, 0) 72%),
        var(--bg-page);
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: rgba(255, 255, 255, 0.96);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 36px 34px 32px;
      box-shadow: 0 12px 40px rgba(22, 22, 24, 0.06);
    }
    .brand-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 24px;
    }
    .wordmark {
      font-weight: 700;
      font-size: 21px;
      letter-spacing: -0.04em;
      color: var(--ink);
    }
    .badge {
      font-family: var(--font-mono);
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--cobalt);
      background: var(--cobalt-tint);
      border: 1px solid var(--cobalt-border);
      padding: 4px 9px;
      border-radius: 999px;
    }
    h1 {
      font-family: var(--font-serif);
      font-size: 36px;
      font-weight: 400;
      line-height: 1.08;
      letter-spacing: -0.015em;
      margin-bottom: 10px;
    }
    h1 em {
      font-style: italic;
      color: var(--cobalt);
    }
    .subtitle {
      font-size: 14.5px;
      color: var(--ink-muted);
      line-height: 1.55;
      margin-bottom: 24px;
    }
    label {
      display: block;
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      letter-spacing: 0.09em;
      text-transform: uppercase;
      color: var(--ink-muted);
      margin-bottom: 7px;
    }
    input[type="password"] {
      width: 100%;
      font-family: var(--font-sans);
      font-size: 15px;
      color: var(--ink);
      background: #FCFBF9;
      border: 1px solid #DDDAD2;
      border-radius: 11px;
      padding: 12px 14px;
      outline: none;
      margin-bottom: 16px;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }
    input[type="password"]:focus {
      border-color: var(--cobalt);
      background: #FFFFFF;
      box-shadow: 0 0 0 3px rgba(30, 64, 200, 0.12);
    }
    button[type="submit"] {
      width: 100%;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      background: var(--cobalt);
      color: #FFFFFF;
      font-family: var(--font-sans);
      font-size: 14.5px;
      font-weight: 600;
      padding: 12px 18px;
      border-radius: 11px;
      border: none;
      cursor: pointer;
      transition: background 0.15s ease, box-shadow 0.15s ease;
      box-shadow: 0 2px 6px rgba(30, 64, 200, 0.22);
    }
    button[type="submit"]:hover {
      background: var(--cobalt-hover);
      box-shadow: 0 5px 16px rgba(30, 64, 200, 0.26);
    }
    .error-banner {
      background: var(--rose-tint);
      border: 1px solid var(--rose-border);
      color: var(--rose-text);
      font-size: 13.5px;
      border-radius: 10px;
      padding: 10px 13px;
      margin-bottom: 16px;
    }
    .foot {
      margin-top: 20px;
      padding-top: 16px;
      border-top: 1px solid #EFECE6;
      font-family: var(--font-mono);
      font-size: 10.5px;
      color: var(--ink-faint);
      text-align: center;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand-row">
      <span class="wordmark">Healthier</span>
      <span class="badge">Preview Access</span>
    </div>
    <h1>Healthier <em>Clarity</em> Studies</h1>
    <p class="subtitle">Enter the preview password to view the Healthier Clarity study pages.</p>
    ${errorBlock}
    <form method="POST" action="/trial">
      <input type="hidden" name="next" value="${safeNext}" />
      <label for="trial-password">Password</label>
      <input id="trial-password" name="password" type="password" placeholder="Enter password" autocomplete="current-password" autofocus required />
      <button type="submit">Continue →</button>
    </form>
    <div class="foot">ONCOBASE.IO/TRIAL · PRIVATE PREVIEW</div>
  </main>
</body>
</html>`;
}

function htmlResponse(body: string, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      Vary: "Host, Cookie",
      ...extraHeaders,
    },
  });
}

async function parseSubmittedCredentials(request: Request): Promise<{ password: string; nextPath: string }> {
  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("application/json")) {
    try {
      const json = (await request.json()) as { password?: unknown; next?: unknown };
      return {
        password: typeof json.password === "string" ? json.password : "",
        nextPath: safeNextPath(typeof json.next === "string" ? json.next : "/trial"),
      };
    } catch {
      return { password: "", nextPath: "/trial" };
    }
  }
  const text = await request.text();
  const params = new URLSearchParams(text);
  return {
    password: params.get("password") ?? "",
    nextPath: safeNextPath(params.get("next")),
  };
}

export async function handleHealthierTrialRequest(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  if (request.method === "POST" && (pathname === "/trial" || pathname === "/trial/")) {
    const { password, nextPath } = await parseSubmittedCredentials(request);
    if (!safeEqualString(password.trim(), configuredPassword())) {
      return htmlResponse(
        renderPasswordGateHtml({ error: "Incorrect password. Please try again.", nextPath }),
        401,
      );
    }

    // One cookie per gated path prefix: Path=/trial does not cover /trial-v1.
    const headers = new Headers({
      Location: nextPath,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      Vary: "Host, Cookie",
    });
    for (const cookiePath of ["/trial", V1_PREFIX]) {
      const cookieParts = [
        `${COOKIE_NAME}=${encodeURIComponent(expectedToken())}`,
        `Path=${cookiePath}`,
        "HttpOnly",
        "SameSite=Lax",
        `Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
      ];
      if (isSecureRequest(request)) cookieParts.push("Secure");
      headers.append("Set-Cookie", cookieParts.join("; "));
    }

    return new Response(null, { status: 303, headers });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { Allow: "GET, HEAD, POST", Vary: "Host, Cookie" },
    });
  }

  // Normalize trailing slash on /trial/ -> /trial
  if (pathname === "/trial/") {
    return new Response(null, {
      status: 308,
      headers: { Location: "/trial", "Cache-Control": "private, no-store", Vary: "Host" },
    });
  }

  // Image requests under /trial/images/:file require an unlocked cookie
  if (pathname.startsWith("/trial/images/")) {
    if (!isUnlocked(request)) {
      return new Response("Unauthorized", {
        status: 401,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "private, no-store",
          "X-Robots-Tag": "noindex, nofollow",
          Vary: "Host, Cookie",
        },
      });
    }
    const filename = pathname.slice("/trial/images/".length);
    if (!ALLOWED_IMAGES.has(filename)) {
      return new Response("Not found", {
        status: 404,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store" },
      });
    }
    const filePath = path.join(resolveAssetsDir(), "images", filename);
    const bytes = await readFile(filePath);
    return new Response(request.method === "HEAD" ? null : bytes, {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Cache-Control": "private, max-age=3600",
        "X-Robots-Tag": "noindex, nofollow",
        Vary: "Host, Cookie",
      },
    });
  }

  const studySlug = pathname.startsWith("/trial/") ? pathname.slice("/trial/".length) : "";
  let assetFile: string | null = null;
  let studyKey = "";
  if (pathname === "/trial") {
    assetFile = "index.html";
  } else if (CLARITY_STUDY_SLUGS.has(studySlug)) {
    assetFile = "index.html";
    studyKey = studySlug;
  } else if (pathname === V1_PREFIX) {
    assetFile = "v1/index.html";
  } else if (pathname === `${V1_PREFIX}/vendors`) {
    assetFile = "v1/vendors.html";
  } else if (pathname === "/trial/maximus") {
    assetFile = "maximus.html";
  } else if (pathname === "/trial/vendors" || pathname === "/trial/vendors.html") {
    assetFile = "vendors.html";
  }

  if (!assetFile) {
    return new Response("Not found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex, nofollow",
      },
    });
  }

  if (!isUnlocked(request)) {
    // pathname is one of the known pages at this point, so it is a safe redirect target.
    const requestedNext = pathname === "/trial" ? safeNextPath(url.searchParams.get("next")) : pathname.replace(/\.html$/, "");
    const body = renderPasswordGateHtml({ nextPath: requestedNext });
    return htmlResponse(request.method === "HEAD" ? "" : body, 200);
  }

  let html = await readFile(path.join(resolveAssetsDir(), assetFile), "utf8");
  if (studyKey) html = html.replace('<body data-study="">', `<body data-study="${studyKey}">`);
  return htmlResponse(request.method === "HEAD" ? "" : html, 200);
}
