# Two sites: oncobase.io and diana-tnbc.com

One deployment (the `diana-tnbc-wiki-vite` Vercel project) serves two public sites and answers by host:

| Host | Site | Pages |
| --- | --- | --- |
| `oncobase.io` (and subdomains) | Oncobase, the open-source platform | `/` home, `/features`, `/compare`, `/design-guide`, plus `/features.md`, `/compare.md`, `/llms.txt`, `/robots.txt`, `/sitemap.xml` |
| everything else (`diana-tnbc.com`) | Diana's knowledge base | the landing page at `/`, `/sign-in`, `/education`, `/terms-and-conditions`, and the gated wiki and API |

Oncobase's pages used to live on Diana's domain. Splitting them gives each site its own story, header, and address: Diana's site is about a family and a diagnosis, and oncobase.io is for anyone deciding whether to use or build on Oncobase (`specs/features-page.md`, `specs/compare-page.md`).

## How the host decides

`src/site-host.ts` has `isOncobaseHost` (oncobase.io, its subdomains, and `oncobase.localhost`; the `ONCOBASE_SITE_HOSTS` environment variable adds comma-separated preview aliases on the server) and `siteOrigin` (the other site's origin as seen from here). The inline reader scripts copy the host pattern because they are serialized into the HTML head, and `site-host.test.ts` keeps the copies equal.

**Server** (`server/app-shell.ts`, `server/marketing-site.ts`). `createWikiViteHandler` checks the host first:

- On the marketing host the request goes to `handleMarketingRequest` and never reaches the password gate, the session code, or Convex. It serves the four pages (the built `index.html` with that page's share card, a canonical URL on `oncobase.io`, no `noindex`, and `<meta name="wiki-site" content="oncobase">`), built files (scripts, styles, images, and the markdown and text files for agents), `robots.txt` (open) and `sitemap.xml`. Everything else is a 404, including `/api/*`, `/wiki/*`, `/sign-in`, and `/education`. Methods other than GET and HEAD get a 405. On Vercel `/api/*` is rewritten to a separate function (`api-runtime/index.ts`, which never runs the page handler), so that function also returns 404 for the marketing host (`server/marketing-host.ts` is the tiny shared check, kept separate so the API function's startup budget doesn't grow).
- On any other host `/features`, `/compare`, and their `.md` twins redirect (301, five minute cache) to the same path on oncobase.io. Locally the target is `oncobase.localhost` on the same port.
- Vercel serves files in `dist` before the function, so `/features.md`, `/compare.md`, `/llms.txt`, images, and scripts are reachable on both hosts in production. That is fine: they are public, and the generated text points at oncobase.io.

**Client** (`src/root-route.ts`, `src/main.tsx`). `siteResponse()` reads the `wiki-site` marker the server sets. On the marketing site `rootRouteFor` returns `oncobase-home`, `features`, `compare`, `design-guide`, or `not-found` and never `reader`, so no reader module, session prefetch, startup-cache handling, or telemetry runs (`reader-telemetry.ts` also drops spans on this host, and the reader shortcut and preload head scripts return early).

**Links across** use `oncobaseUrl()` and `dianaUrl()` from `src/site-links.ts`, which keep the port on localhost and use the real domains elsewhere.

## Navigation and home pages

Oncobase home and the design guide use one header row with a disclosure menu on narrow screens. Features and Compare retain their section navigation. Diana has one row with her own section links and Sign in.

Oncobase introduces a private knowledge base for cancer care. A fictional visit note lets readers verify an answer in place. The family origin story comes before the three feature links, comparison, agent instructions and repository link.

## Maintaining the design guide

The footer links to [the public guide](https://oncobase.io/design-guide). Keep examples in `src/pages/DesignGuide.tsx` wired to the shared CSS variables, typography classes and `ExampleAnswer`. Make pattern changes alongside their specimens and check both themes. The guide is a marketing route, so it must work without a reader session, backend or patient data.

## Local development

Diana's site: `http://localhost:60377/` (the Vite dev server). Oncobase's site: `http://oncobase.localhost:60377/` (browsers send `*.localhost` to the loopback address). `scripts/dev-landing-plugin.ts` mirrors the host routing in dev: it marks `oncobase.localhost` pages, answers its `/api/*` with 404, and redirects `/features` and `/compare` on the Diana host. For the real server, `bun run local:stack serve` and send a `Host: oncobase.io` header. Playwright specs for the marketing site call `useMarketingSite()` from `e2e/marketing.ts`, which points them at `oncobase.localhost`.

## Going live (steps outside the code)

1. Attach `oncobase.io` (and `www.oncobase.io`, redirecting to the apex) to the `diana-tnbc-wiki-vite` project. The domain is registered with Vercel in the `jlasters-projects` team and uses Vercel nameservers, so no DNS changes are needed.
2. Deploy this change. Nothing else is required for the site to answer: the host check is built in.
3. For a preview deployment, set `ONCOBASE_SITE_HOSTS` to the preview alias you want to treat as the marketing site.
4. Submit `https://oncobase.io/sitemap.xml` to search consoles.

The theme preference and any other `localStorage` are per origin, so a visitor's theme choice does not carry between the two sites.

## Verification

`server/app-shell.test.ts` (marketing pages, no database, no API or wiki, built files, robots and sitemap, subdomains and aliases, Diana's redirects), `src/site-host.test.ts`, `src/root-route.test.ts`, `e2e/oncobase-site.spec.ts` (home, identical primary header, no reader or API requests, not-found pages, the redirect, overflow at five widths, axe), the features and compare specs (run on the marketing host), `e2e/journeys/public.spec.ts` (Diana's landing and header), and `scripts/local-smoke.ts` and `scripts/verify-standalone.ts` (both hosts on the real server).
