import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { requestHost } from "./marketing-host";

const TWEETS_HOST_RE = /^tweets\.oncobase\.(io|localhost)$/;

function extraTweetsHosts(): string[] {
  return (process.env.TWEETS_SITE_HOSTS ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
}

/** Whether this request targets tweets.oncobase.io (or tweets.oncobase.localhost). */
export function isTweetsRequest(request: Request): boolean {
  const host = requestHost(request).trim().toLowerCase().split(":")[0] ?? "";
  if (!host) return false;
  return TWEETS_HOST_RE.test(host) || extraTweetsHosts().includes(host);
}

/**
 * tweets.oncobase.io serves the public Oncology Influencer Explorer (15,890 X posts,
 * Breakthrough newsletters, and Century of Biology essays) with client-side BM25 search
 * and live Jev decision-model ranking via /api/tweets/jev-rank.
 */
export async function handleTweetsRequest(
  request: Request,
  { distDir }: { distDir: string },
): Promise<Response> {
  const url = new URL(request.url);
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD", Vary: "Host" } });
  }

  if (url.pathname === "/robots.txt") {
    return new Response(
      request.method === "HEAD" ? null : "User-agent: *\nAllow: /\n",
      { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600", Vary: "Host" } },
    );
  }

  // Fallback static serving for local dev/standalone (Vercel CDN serves /tweets/* before rewrites).
  const portrait = /^\/tweets\/avatars\/([A-Za-z0-9_]+\.jpg)$/.exec(url.pathname);
  if (portrait) {
    const file = path.join(distDir, "tweets", "avatars", portrait[1]!);
    if (!existsSync(file)) return new Response(null, { status: 404 });
    return new Response(request.method === "HEAD" ? null : await readFile(file), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" },
    });
  }
  if (url.pathname === "/tweets/calendar.js" || url.pathname === "/tweets/corpus.json.gz") {
    const calendar = url.pathname.endsWith(".js");
    const filePath = path.join(distDir, "tweets", calendar ? "calendar.js" : "corpus.json.gz");
    if (existsSync(filePath) && statSync(filePath).isFile()) {
      const body = request.method === "HEAD" ? null : await readFile(filePath);
      return new Response(body, {
        headers: {
          "Content-Type": calendar ? "text/javascript" : "application/gzip",
          "Cache-Control": calendar ? "public, max-age=300" : "public, max-age=3600, s-maxage=86400",
          Vary: "Host",
        },
      });
    }
    return new Response("Not found", { status: 404, headers: { Vary: "Host" } });
  }

  const htmlPath = path.join(distDir, "tweets", "index.html");
  if (!existsSync(htmlPath) || !statSync(htmlPath).isFile()) {
    return new Response("Influencer Explorer not built", { status: 503, headers: { Vary: "Host" } });
  }
  const html = request.method === "HEAD" ? null : await readFile(htmlPath, "utf8");
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=300",
      Vary: "Host",
    },
  });
}
