import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import crypto from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  buildCompactTreeFromManifest,
  makePublicWikiSessionIdentity,
  WIKI_MANIFEST_SCHEMA_VERSION,
  type WikiManifest,
  type WikiManifestAsset,
  type WikiManifestPage,
  type WikiPageRecord,
  type WikiScope,
  WIKI_SESSION_CACHE_VERSION,
} from "@oncobase/wiki-content";
import {
  applyPiiRedactions,
  parseSitePiiPatterns,
  type PiiPattern,
} from "@oncobase/wiki-content/pii";
import { prepareDiagnosticTimeline } from "@oncobase/diagnostics/timeline";
import { PAGE_BOOTSTRAP_ID } from "../src/bootstrap/page-payload";
const { diagnosticStudiesSeed } = createRequire(import.meta.url)(
  "../scripts/fixtures/diagnostic-studies-seed.ts",
) as typeof import("../scripts/fixtures/diagnostic-studies-seed");
const { diagnosticTimelineSeed } = createRequire(import.meta.url)(
  "../scripts/fixtures/diagnostic-timeline-seed.ts",
) as typeof import("../scripts/fixtures/diagnostic-timeline-seed");

type FixturePage = {
  title: string;
  tags: string[];
  description?: string;
  content: string;
  sensitive?: boolean;
};

type MockOptions = {
  siteSlug?: string;
  sessionAuthenticated?: boolean;
  sessionCacheKey?: string;
  sessionUserHash?: string;
  manifestFailure?: boolean;
  manifestPartial?: boolean;
  pageDelays?: Partial<Record<string, number>>;
  pageFailures?: Partial<Record<string, number | true>>;
  pageOverrides?: Partial<Record<string, Partial<FixturePage>>>;
  piiPatterns?: string[] | null;
  /** Serve only `pageOverrides`, for captures of an authored sample vault. */
  omitBasePages?: boolean;
};

const generatedAt = "2026-05-09T12:00:00.000Z";
const defaultSiteSlug = "diana";

function repeatParagraph(label: string, count: number) {
  return Array.from(
    { length: count },
    (_, index) =>
      `${label} background note ${index + 1}. This paragraph gives the reader enough vertical space to exercise scroll restoration and hash navigation in the Vite reader.`,
  ).join("\n\n");
}

const basePages: Record<string, FixturePage> = {
  index: {
    title: "Diana Wiki Home",
    tags: ["home", "wiki"],
    description: "Local fixture home page for the Vite reader.",
    content: `# Diana Wiki Home

Welcome to the local Vite reader fixture.

- [[wiki/logistics/insurance|Insurance]]
- [[wiki/updates/week-5-april-12-to-18|Week 5 update]]
- [[wiki/examples/smart-table|Smart Table Examples]]
- [[wiki/media/image-theater|Image Theater Fixture]]
- [[sources/people/providers/stanford/telli|Telli source]]
`,
  },
  "wiki/logistics/insurance": {
    title: "Insurance",
    tags: ["logistics", "insurance"],
    description: "Insurance planning notes.",
    content: `# Insurance

This page covers authorization, coverage notes, and practical logistics.

## Prior authorization

Keep the current payer, oncology office, and imaging center aligned before scheduled care.

## Claims follow-up

Use this section to track follow-up calls and documents.
`,
  },
  "wiki/updates/week-5-april-12-to-18": {
    title: "Week 5: April 12 to 18",
    tags: ["updates", "timeline"],
    description: "A long update page used by navigation tests.",
    content: `# Week 5: April 12 to 18

This weekly update links to [BRCA terminology](/about/Terminology#brca), [radioligand therapy](/wiki/treatment/therapeutics/radioligand-therapy), and [the treatment note](#treatment-note).

${repeatParagraph("Opening", 16)}

## Saturday, April 12

This is the heading used by the migrated heading-anchor tests.

${repeatParagraph("Saturday", 16)}

## Treatment note

The treatment note is the same-page hash target.

${repeatParagraph("Treatment", 8)}
`,
  },
  "wiki/treatment/therapeutics/radioligand-therapy": {
    title: "Radioligand Therapy",
    tags: ["treatment", "therapeutics"],
    content: `# Radioligand Therapy

This page exists so cross-page markdown links can prove app navigation resets scroll without fetching server-rendered HTML.
`,
  },
  "about/About": {
    title: "About This Wiki",
    tags: ["about"],
    content: `# About This Wiki

The Vite prototype reads markdown from a local LiveStore cache and refreshes content in the background.
<redact label="the patient">Diana Laster</redact> keeps raw identifiers out of rendered pages.
Contact [[redacted email]](mailto:diana@example.com) for help.
Call [[redacted phone]](tel:+14155550123) for support.

## Reading goals

Reader parity should be measured with local navigation, headings, media, tables, and sidebar traversal.
`,
  },
  "about/Terminology": {
    title: "Terminology",
    tags: ["about", "terminology"],
    content: `# Terminology

${repeatParagraph("Terminology", 12)}

## BRCA

BRCA is the cross-page hash target.

${repeatParagraph("BRCA", 8)}

## Survival Endpoints

Survival endpoint definitions belong here.
`,
  },
  "wiki/examples/smart-table": {
    title: "Smart Table Examples",
    tags: ["tables", "examples"],
    content: `# Smart Table Examples

${repeatParagraph("Overview", 12)}

## Component API Scenarios

| Scenario | Column One | Column Two | Column Three | Column Four | Column Five | Column Six |
| --- | --- | --- | --- | --- | --- | --- |
| Compact row | A short value | Another value | Follow up | Owner | Status | Notes |
| Landscape row | This row is intentionally long enough to create horizontal overflow in the table wrapper | Wide value | Additional information | Care team | Open | Resize target |

${repeatParagraph("Trailing", 16)}

## Resize Performance Audit

| Target | Expected | Actual |
| --- | --- | --- |
| Resize handle | Responsive | Responsive |
| Expansion lane | Stable | Stable |

${repeatParagraph("Audit footnotes", 8)}
`,
  },
  "wiki/media/image-theater": {
    title: "Image Theater Fixture",
    tags: ["media"],
    content: `# Image Theater Fixture

![Pathology slide](/api/file?path=sources/images/pathology-slide.png)
`,
  },
  "wiki/diagnostics/diagnosis": {
    title: "Diagnosis",
    tags: ["diagnostics"],
    content: `# Diagnosis

Diagnosis content should render through the Vite shell without a source loading boundary.
Diana Laster has MRN 88855655 in raw source fixtures, which must not appear in the Vite reader.
`,
  },
  "sources/people/providers/stanford/telli": {
    title: "Telli 2016 HRD Platinum TNBC",
    tags: ["source", "stanford"],
    content: `# Telli 2016 HRD Platinum TNBC

This source page proves source routes render as markdown links in the same reader.

[[sources/people/providers/stanford/telli/telli-2016-hrd-platinum-tnbc.pdf|Open PDF]]
`,
  },
  "wiki/timeline/gantt": {
    title: "Timeline Gantt",
    tags: ["timeline"],
    content: `# Timeline Gantt

\`\`\`mermaid
gantt
  title Care Timeline
  dateFormat  YYYY-MM-DD
  section Treatment
  Chemo :done, 2026-04-01, 7d
\`\`\`
`,
  },
  "wiki/examples/handout-layout": {
    title: "Handout Layout Fixture",
    tags: ["examples"],
    content: `# Handout Layout Fixture

> [!summary] On the numbers, the two choices are close.
> Radiation covers the area either way.

:::columns{tone="benefit cost"}
### The case for removing it
Prevents local recurrence if cancer is still there.

### The case for leaving it in
Avoids delaying the next drug.
:::

| Option | Radiation | Added therapy |
| --- | --- | --- |
| One-cycle bridge | January 4–26 | Capecitabine December 14, resume February 1 |
| Radiation first | February 1–23 | Review options with the oncology team |

\`\`\`figure
type: bars
title: When recurrences happen (share of all)
orientation: vertical
unit: "%"
data:
  - { label: Year 1, value: 41, tone: cost }
  - { label: Year 2, value: 32, tone: cost }
  - { label: Year 3 after the first surgery and completion of the scheduled treatment course, value: 13 }
bracket: { from: 0, to: 1, label: 73% in the first 2 years, tone: cost }
caption: Share of all recurrences by year after surgery.
\`\`\`

> [!question] The one question to ask first
> When could radiation and the next drug actually start?

> [!note]- Foldable details
> Hidden until opened.

> [!tip]+ Open details
> Visible until closed.
`,
  },
  "private/plan": {
    title: "Private Plan",
    tags: ["sensitive"],
    sensitive: true,
    content: `# Private Plan

Sensitive session-only planning note.
`,
  },
};

const assets: WikiManifestAsset[] = [
  {
    kind: "pdf",
    path: "sources/people/providers/stanford/telli/telli-2016-hrd-platinum-tnbc.pdf",
    contentHash: "pdf-hash",
    size: 256,
  },
];

function hash(value: string) {
  return crypto.createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function pagesForOptions(options: MockOptions) {
  const pages: Record<string, FixturePage> = options.omitBasePages ? {} : { ...basePages };

  for (const [slug, override] of Object.entries(options.pageOverrides ?? {})) {
    if (!override) continue;
    const base = pages[slug];
    if (base) {
      pages[slug] = { ...base, ...override };
      continue;
    }

    if (
      typeof override.title !== "string" ||
      !Array.isArray(override.tags) ||
      typeof override.content !== "string"
    ) {
      throw new Error(`Fixture override for ${slug} must include title, tags, and content`);
    }

    pages[slug] = {
      title: override.title,
      tags: override.tags,
      content: override.content,
      ...(typeof override.description === "string"
        ? { description: override.description }
        : {}),
      ...(override.sensitive === true ? { sensitive: true } : {}),
    };
  }

  return pages;
}

function resolvePatterns(options: MockOptions): PiiPattern[] | undefined {
  if (options.piiPatterns === null) return [];
  if (Array.isArray(options.piiPatterns)) {
    return parseSitePiiPatterns(options.piiPatterns);
  }
  const siteSlug = options.siteSlug ?? defaultSiteSlug;
  return siteSlug === defaultSiteSlug ? undefined : [];
}

function pageRecord(slug: string, page: FixturePage, options: MockOptions): WikiPageRecord {
  const patterns = resolvePatterns(options);
  const content = applyPiiRedactions(page.content, { patterns });
  return {
    slug,
    title: page.title,
    content,
    tags: page.tags,
    contentHash: hash(`${slug}:${content}`),
    sensitive: page.sensitive === true,
    size: content.length,
  };
}

function visibleRecords(scope: WikiScope, options: MockOptions) {
  return Object.entries(pagesForOptions(options))
    .map(([slug, page]) => pageRecord(slug, page, options))
    .filter((page) => scope === "session" || !page.sensitive);
}

function manifest(scope: WikiScope, options: MockOptions, partial = false): WikiManifest {
  const siteSlug = options.siteSlug ?? defaultSiteSlug;
  const pageOptions = pagesForOptions(options);
  const pages: WikiManifestPage[] = visibleRecords(scope, options)
    .filter((page) => !partial || page.slug === "index")
    .map((page) => ({
      slug: page.slug,
      title: page.title,
      tags: page.tags,
      description: pageOptions[page.slug]?.description ?? null,
      contentHash: page.contentHash,
      sensitive: page.sensitive,
      size: page.size,
    }));
  const manifestAssets = partial ? [] : assets;
  const compactTree = buildCompactTreeFromManifest(pages, manifestAssets);
  const core = {
    schemaVersion: WIKI_MANIFEST_SCHEMA_VERSION,
    siteSlug,
    scope,
    compactTree,
    pages,
    assets: manifestAssets,
  };
  return {
    ...core,
    generatedAt,
    manifestHash: hash(JSON.stringify(core)),
  };
}

function scopeFromUrl(url: URL): WikiScope {
  return url.searchParams.get("scope") === "session" ? "session" : "public";
}

function json(body: unknown, status = 200) {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  };
}

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lp5y9wAAAABJRU5ErkJggg==",
  "base64",
);

const pageBootstrapPattern = new RegExp(
  `<script id="${PAGE_BOOTSTRAP_ID}"[^>]*>[\\s\\S]*?</script>(<script>document\\.getElementById\\("${PAGE_BOOTSTRAP_ID}"\\)[^<]*</script>)?`,
);

/** Removes what the app shell adds per request (the visitor's page data and
 * account hints) so a mocked spec sees the bare shell the dev server sends. */
export function bareReaderShell(html: string) {
  return html
    .replace(pageBootstrapPattern, "")
    .replace(/<meta name="wiki-reader-(?:account|access)"[^>]*>/g, "");
}

/** The reader HTML that the target server builds, with asset URLs that it
 * serves. Specs that rewrite the document start from this, not a local build. */
export async function readerShellHtml(page: Page) {
  const response = await page.request.get("/", { maxRedirects: 0 });
  expect(response.status(), "reader shell").toBe(200);
  return bareReaderShell(await response.text());
}

export async function installWikiApiMocks(page: Page, options: MockOptions = {}) {
  if (process.env.PLAYWRIGHT_BUILT_READER === "1") {
    const html = await readFile(new URL("../dist/index.html", import.meta.url), "utf8");
    await page.route("**/*", route => route.request().resourceType() === "document"
      ? route.fulfill({ contentType: "text/html", body: html }) : route.fallback());
  } else if (process.env.PLAYWRIGHT_BASE_URL) {
    // A deployed shell embeds real page data for the signed-in test account,
    // which would race these fixtures. Keep the server's own HTML and assets.
    await page.route("**/*", async route => {
      // Downloads navigate to /api/* too; let them stream untouched.
      if (route.request().resourceType() !== "document" ||
        new URL(route.request().url()).pathname.startsWith("/api/")) return route.fallback();
      const response = await route.fetch({ maxRedirects: 0 });
      // WebKit cannot fulfill a redirect, so let the browser follow those (and
      // any other non-HTML answer) itself.
      if (response.status() !== 200 || !response.headers()["content-type"]?.includes("text/html")) {
        return route.continue();
      }
      await route.fulfill({ response, body: bareReaderShell(await response.text()) });
    });
  }
  // Synthetic reader visits must never update real popularity statistics.
  // Prefetch-specific tests override this route explicitly.
  await page.route("**/api/wiki/prefetch**", route => route.fulfill({ json: { enabled: false, slugs: [] } }));
  // Jev recommendations are on by default: answer with none, so mocked specs never reach a real model.
  await page.route("**/api/wiki/palette-recommend**", route => route.fulfill({ json: { model: null, results: [] } }));
  await page.route("**/api/wiki/palette-pick**", route => route.fulfill({ status: 204 }));
  options.pageOverrides = { ...options.pageOverrides };
  const siteSlug = options.siteSlug ?? defaultSiteSlug;
  let manifestFailure = options.manifestFailure === true;
  let manifestPartial = options.manifestPartial === true;
  let sessionIdentityFailure = false;
  let manifestDelayMs = 0;
  const sessionState = {
    authenticated: options.sessionAuthenticated === true,
    cacheKey: options.sessionCacheKey ?? `${siteSlug}:session:e2e-user:e2e`,
    userHash: options.sessionUserHash ?? "e2e-user",
  };
  const pageFailures = new Map(
    Object.entries(options.pageFailures ?? {}).map(([slug, count]) => [
      slug,
      count === true ? Number.POSITIVE_INFINITY : count,
    ]),
  );
  const requests = {
    manifest: [] as string[],
    pages: [] as string[],
    files: [] as string[],
    downloads: [] as string[],
    sessionIdentities: [] as string[],
    setSessionAuthenticated(authenticated: boolean) {
      sessionState.authenticated = authenticated;
    },
    setSessionCacheKey(cacheKey: string, userHash = sessionState.userHash) {
      sessionState.cacheKey = cacheKey;
      sessionState.userHash = userHash;
    },
    setPageFailure(slug: string, count: number | true) {
      pageFailures.set(slug, count === true ? Number.POSITIVE_INFINITY : count);
    },
    setManifestFailure(failing: boolean) {
      manifestFailure = failing;
    },
    setSessionIdentityFailure(failing: boolean) {
      sessionIdentityFailure = failing;
    },
    setManifestPartial(partial: boolean) {
      manifestPartial = partial;
    },
    setManifestDelay(delayMs: number) {
      manifestDelayMs = Math.max(0, delayMs);
    },
    /** The manifest the mock would serve right now (chunked-manifest specs build roots from it). */
    currentManifest(scope: WikiScope = "public") {
      return manifest(scope, options, manifestPartial);
    },
    setPageOverride(slug: string, override: Partial<FixturePage>) {
      options.pageOverrides = {
        ...options.pageOverrides,
        [slug]: {
          ...options.pageOverrides?.[slug],
          ...override,
        },
      };
    },
  };

  await page.route("**/api/wiki/session**", async (route) => {
    const url = new URL(route.request().url());
    const requestedScope = scopeFromUrl(url);
    const scope = requestedScope === "session" && !sessionState.authenticated && url.searchParams.get("fallback") === "public"
      ? "public" : requestedScope;
    requests.sessionIdentities.push(url.toString());
    if (sessionIdentityFailure) {
      await route.fulfill(json({ error: "Fixture identity failure" }, 503));
      return;
    }
    if (scope === "session" && !sessionState.authenticated) {
      await route.fulfill(json({ error: "Session required" }, 401));
      return;
    }

    await route.fulfill(
      json(
        scope === "public"
          ? makePublicWikiSessionIdentity(siteSlug)
          : {
              siteSlug,
              scope,
              authenticated: true,
              cacheVersion: WIKI_SESSION_CACHE_VERSION,
              cacheKey: sessionState.cacheKey,
              userHash: sessionState.userHash,
            },
      ),
    );
  });

  await page.route("**/api/wiki/manifest**", async (route) => {
    const url = new URL(route.request().url());
    const scope = scopeFromUrl(url);
    requests.manifest.push(url.toString());
    if (manifestDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, manifestDelayMs));
    }
    if (manifestFailure) {
      await route.fulfill(json({ error: "Fixture manifest failure" }, 503));
      return;
    }
    const currentManifest = manifest(scope, options, manifestPartial);
    const etag = `W/"${currentManifest.manifestHash}"`;
    // WebKit's interception API cannot fulfill 304 responses. Returning the
    // current 200 representation is valid revalidation too; Chromium and the
    // server tests retain the actual 304 transport coverage.
    if (route.request().headers()["if-none-match"] === etag && page.context().browser()?.browserType().name() !== "webkit") {
      await route.fulfill({
        status: 304,
        headers: {
          ETag: etag,
          ...(manifestPartial ? { "X-Wiki-Manifest-Partial": "true" } : {}),
        },
      });
      return;
    }
    await route.fulfill({
      ...json(currentManifest),
      headers: {
        "Cache-Control": manifestPartial
          ? "no-store"
          : "public, max-age=60, stale-while-revalidate=3600",
        ETag: etag,
        ...(manifestPartial ? { "X-Wiki-Manifest-Partial": "true" } : {}),
      },
    });
  });

  await page.route("**/api/wiki/pages**", async (route) => {
    const url = new URL(route.request().url());
    const scope = scopeFromUrl(url);
    const records = visibleRecords(scope, options);
    requests.pages.push(url.toString());

    const slugs = (url.searchParams.get("slugs") ?? "")
      .split(",")
      .map((slug) => slug.trim())
      .filter(Boolean);
    if (slugs.length > 0) {
      const delayMs = Math.max(
        0,
        ...slugs.map((slug) => options.pageDelays?.[slug] ?? 0),
      );
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      const failedSlug = slugs.find((slug) => (pageFailures.get(slug) ?? 0) > 0);
      if (failedSlug) {
        const remaining = pageFailures.get(failedSlug) ?? 0;
        pageFailures.set(failedSlug, remaining - 1);
        await route.fulfill(json({ error: "Fixture markdown failure" }, 503));
        return;
      }

      await route.fulfill(
        json({
          siteSlug,
          generatedAt,
          scope,
          pages: slugs
            .map((slug) => records.find((pageRecord) => pageRecord.slug === slug))
            .filter(Boolean),
          isDone: true,
          continueCursor: null,
        }),
      );
      return;
    }

    const cursor = Number(url.searchParams.get("cursor") ?? 0);
    const limit = Number(url.searchParams.get("limit") ?? 25);
    const pageSlice = records.slice(cursor, cursor + limit);
    const nextCursor = cursor + pageSlice.length;
    await route.fulfill(
      json({
        siteSlug,
        generatedAt,
        scope,
        pages: pageSlice,
        isDone: nextCursor >= records.length,
        continueCursor: nextCursor >= records.length ? null : String(nextCursor),
      }),
    );
  });

  await page.route("**/api/timeline**", async (route) => {
    await route.fulfill(
      json(
        prepareDiagnosticTimeline(
          diagnosticTimelineSeed,
          undefined,
          diagnosticStudiesSeed.studies,
        ),
      ),
    );
  });

  await page.route("**/api/file**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.searchParams.get("path") ?? "";
    requests.files.push(path);
    if (path.endsWith(".png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: png,
      });
      return;
    }
    if (path.endsWith(".pdf")) {
      await route.fulfill({
        status: 200,
        contentType: "application/pdf",
        body: "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n",
      });
      return;
    }
    await route.fulfill(json({ error: "Unsupported fixture file" }, 400));
  });

  await page.route("**/api/page-copy**", async (route) => {
    const url = new URL(route.request().url());
    const slug = url.searchParams.get("slug") ?? "";
    const scope = scopeFromUrl(url);
    const record = visibleRecords(scope, options).find((pageRecord) => pageRecord.slug === slug);
    if (!record) {
      await route.fulfill({ status: 404, body: "Not found" });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "text/markdown; charset=utf-8",
      headers: {
        "Content-Disposition": `attachment; filename="${slug.split("/").at(-1) ?? "page"}.md"`,
        "X-Wiki-Cache-Scope": scope,
      },
      body: record.content,
    });
  });

  await page.route("**/api/download**", async (route) => {
    const url = new URL(route.request().url());
    requests.downloads.push(url.toString());
    const scope = scopeFromUrl(url);
    const body = visibleRecords(scope, options)
      .map((record) => `<!-- ${record.slug} -->\n\n${record.content}`)
      .join("\n---\n");
    await route.fulfill({
      status: 200,
      contentType: "text/markdown; charset=utf-8",
      headers: {
        "Content-Disposition": `attachment; filename="${siteSlug}-wiki.md"`,
        "X-Wiki-Cache-Scope": scope,
      },
      body,
    });
  });

  return requests;
}

export function documentArticle(page: Page) {
  return page.getByTestId("document-article").first();
}

export function viteErrorOverlay(page: Page) {
  return page.locator(
    "vite-error-overlay",
  );
}

export async function gotoWiki(page: Page, path = "/") {
  await page.goto(path, { waitUntil: "domcontentloaded" });
  // Cached first-frame HTML is intentionally read-only. Visible article text
  // alone is not proof that React has mounted its interactive controls.
  await expect(page.locator("#wiki-first-frame-snapshot").filter({ visible: true })).toHaveCount(0);
  const article = documentArticle(page);
  await expect(article).toBeVisible();
  await expect(article.getByText(/Loading markdown for/i)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 15_000 });
  await expect(article.locator("h1").first()).toBeVisible({ timeout: 15_000 });
}

export async function waitForPageTitle(page: Page, title: string | RegExp) {
  const article = documentArticle(page);
  await expect(article.getByText(/Loading markdown for/i)).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 15_000 });
  const heading = article.getByRole("heading", { level: 1 }).first();
  await expect(heading).toBeVisible({ timeout: 15_000 });
  await expect(heading).toContainText(title, {
    timeout: 15_000,
  });
}

/** A sidebar folder: a tree item named by its label (and badge, if any). */
export function treeDirectory(scope: Page | Locator, name: string) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Only branches carry aria-expanded: a folder and a page can share a name.
  return scope.getByRole("treeitem", { name: new RegExp(`^${escapedName}(\\s|$)`, "i") })
    .and(scope.locator("[aria-expanded]")).first();
}

export async function openDirectory(page: Page, name: string) {
  const directory = treeDirectory(page, name);
  await expect(directory).toBeVisible();
  if (await directory.getAttribute("aria-expanded") !== "true") {
    await directory.click();
  }
  await expect(directory).toHaveAttribute("aria-expanded", "true");
}

export function firstSmartTableShell(page: Page): Locator {
  return documentArticle(page).locator("[data-smart-table-shell]").first();
}

export function firstSmartTableToggle(page: Page): Locator {
  return firstSmartTableShell(page).getByRole("button", { name: "Expand table" });
}

export function skippedMigrationSpec(feature: string, reason: string, tests: string[]) {
  return { feature, reason, tests };
}
