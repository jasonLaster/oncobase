import { recordReaderDuration, recordReaderPhase } from "../reader-telemetry";
import { initialReaderPage } from "../bootstrap/initial-reader-data";
import { readerQuery, useInitialReaderData, useReaderQuery, EMPTY_READER_ROWS } from "../bootstrap/reader-queries";
import { DocumentComments } from "@oncobase/wiki-comments/wrapper";
import {
  MarkdownTitle,
  WikiMarkdown,
  type MarkdownTitleLinkProps,
  type WikiMarkdownLinkProps,
  type WikiMarkdownNotificationAdapter,
} from "@oncobase/wiki-markdown/browser";
import {
  openWikiAuthDialog,
  DocumentOutlineShell,
  WikiBreadcrumbs,
  WikiPageActionButton,
  WikiPageHeader,
  WikiSourceLinks,
  WikiStatusNotice,
  WikiTagList,
  type WikiBreadcrumbItem,
} from "@oncobase/wiki-shell";
import {
  WikiEmptyState,
  WikiPageLoading,
  WikiMarkdownBodySkeleton,
} from "@oncobase/wiki-shell/page-states";
import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { WikiMermaidGanttMarker } from "@oncobase/wiki-markdown/mermaid";
import { toast } from "@oncobase/ui/toast";
import { Link, useLocation, useNavigate, useNavigationType } from "react-router";
import { savedScrollPosition } from "../shell/scroll-memory";
import type {
  AssetIndexRow,
  MetricsPatch,
  MetricsStatus,
  PageContentRow,
  PageIndexRow,
} from "../types";
import {
  truncateWikiDescription,
  updateClientRouteMetadata,
  wikiDocumentTitle,
  WIKI_SITE_DESCRIPTION,
  WIKI_SITE_NAME,
} from "../document-title";
import {
  contentSlugFromRouteSlug,
  hrefForSlug,
  parseJsonArray,
  slugFromPath,
  storageSnapshot,
} from "../wiki-utils";
import { useWikiIdentityPending, useWikiScope, useWikiSession } from "../wiki-context";
import { assetFileName, assetHashesByPath, assetHref, relatedAssetsForSlug, versionedFileUrl } from "../wiki-assets";
import { AssetVersionsContext } from "./asset-versions-context";
import { VersionedWikiImage } from "./versioned-assets";
import { emit } from "../reader-bus";
import { useBrowserOnline } from "../shell/ReaderStatus";
import { PageTransferActivity as PageActivity } from "../shell/PageTransferActivity";
import { wikiViteSmartTableLayoutAdapter } from "../shell/smart-table-layout-adapter";
import { PageActions } from "./PageActions";
import { formatVersionDate, usePageVersion, versionIdFromSearch } from "./page-history";
import { NoteBundleNavigation } from "./NoteBundleNavigation";
import { ScopedErrorBoundary } from "../shell/ScopedErrorBoundary";

const UnavailablePage = lazy(() => import("./UnavailablePage"));

const WIKI_GANTT_MARKERS: WikiMermaidGanttMarker[] = [
  { date: "2026-07-14", label: "Phase 2 (12 weeks)" },
  { date: "2026-09-10", label: "Surgery" },
];

const WIKI_GANTT_REFERENCE_YEAR = 2026;

const MERMAID_FENCE_PATTERN = /^\s*```mermaid\s*$/m;

const LazyMermaidRenderer = lazy(() =>
  import("@oncobase/wiki-markdown/mermaid").then((module) => ({
    default: module.WikiMermaidRenderer,
  })),
);

function MermaidRendererSlot({ content }: { content: string }) {
  if (!MERMAID_FENCE_PATTERN.test(content)) return null;
  return (
    <Suspense fallback={null}>
      <LazyMermaidRenderer
        ganttAxisReferenceYear={WIKI_GANTT_REFERENCE_YEAR}
        ganttMarkers={WIKI_GANTT_MARKERS}
      />
    </Suspense>
  );
}

function routeLink({ href, children, ...props }: WikiMarkdownLinkProps) {
  return (
    <Link to={href ?? "#"} {...props}>
      {children}
    </Link>
  );
}

function openSignInDialog() {
  openWikiAuthDialog("signin");
}

function ArticleBodyError({ retry }: { retry: () => void }) {
  return (
    <WikiStatusNotice data-test-id="article-body-error">
      This part of the page couldn't be displayed.
      <WikiPageActionButton data-test-id="article-body-retry" onClick={retry}>
        Try again
      </WikiPageActionButton>
    </WikiStatusNotice>
  );
}

function titleLink({ href, children, ...props }: MarkdownTitleLinkProps) {
  return (
    <Link to={href} {...props}>
      {children}
    </Link>
  );
}

// Module constant: a fresh element each render defeated WikiMarkdown's memo.
const MARKDOWN_BODY_FALLBACK = <WikiMarkdownBodySkeleton data-test-id="page-loading" />;

function formatBreadcrumbLabel(part: string) {
  return part.replace(/-/g, " ");
}

function buildBreadcrumbItems({
  pageSlugs,
  slug,
  title,
}: {
  pageSlugs?: Set<string>;
  slug?: string;
  title?: string;
}): WikiBreadcrumbItem[] {
  const parts = slug?.split("/").filter(Boolean) ?? [];
  const items: WikiBreadcrumbItem[] = [{ href: "/", key: "home", label: "Home" }];

  parts.forEach((part, index) => {
    const path = parts.slice(0, index + 1).join("/");
    const isCurrent = index === parts.length - 1;
    const label = isCurrent && title ? title : formatBreadcrumbLabel(part);
    items.push({
      current: isCurrent,
      href: !isCurrent && pageSlugs?.has(path) ? hrefForSlug(path) : undefined,
      key: path,
      label,
    });
  });

  return items;
}

function Breadcrumbs(props: {
  pageSlugs?: Set<string>;
  slug?: string;
  title?: string;
}) {
  return (
    <WikiBreadcrumbs
      data-test-id="breadcrumbs"
      items={buildBreadcrumbItems(props)}
      renderLink={(item) => <Link to={item.href ?? "#"}>{item.label}</Link>}
    />
  );
}

/**
 * Receives only the sync fields it renders. Byte progress lives in the
 * transfer-progress store, so transfer ticks don't re-render the article.
 */
export const WikiPage = memo(function WikiPage({
  failedBodySlug,
  onPendingDocumentChange,
  onMetrics,
  syncStatus,
}: {
  failedBodySlug: string | null;
  onPendingDocumentChange: (route: { pathname: string; title: string } | null) => void;
  onMetrics: (patch: MetricsPatch) => void;
  syncStatus: MetricsStatus;
}) {
  const initial = useInitialReaderData();
  const location = useLocation();
  const navigate = useNavigate();
  const navigationType = useNavigationType();
  const scope = useWikiScope();
  const identity = useWikiSession();
  const identityPending = useWikiIdentityPending();
  const online = useBrowserOnline();
  const routeSlug = slugFromPath(location.pathname);
  const slug = contentSlugFromRouteSlug(routeSlug);
  // Keep the previous live query on screen until the destination has content
  // or a terminal result. Deferring a slug alone only delays a React render;
  // it cannot bridge an asynchronous body fetch and used to replace text with
  // a skeleton. Query the old slug rather than copying its content so access
  // revocation/deletion still takes effect during a pending navigation.
  const requestedPage = useReaderQuery(readerQuery.pageContentBySlug(slug), initialReaderPage(initial, slug)) as PageContentRow | null;
  const [displayedRouteSlug, setDisplayedRouteSlug] = useState(routeSlug);
  const displayedSlug = contentSlugFromRouteSlug(displayedRouteSlug);
  if (displayedRouteSlug !== routeSlug && (
    (requestedPage?.slug === slug && (requestedPage.content || requestedPage.missingAt ||
      ["deleted", "missing", "sensitive-unavailable"].includes(requestedPage.contentStatus))) ||
    failedBodySlug === slug || syncStatus === "error"
  )) setDisplayedRouteSlug(routeSlug);
  const routePending = displayedRouteSlug !== routeSlug;
  const previousDisplayedRoute = useRef(displayedRouteSlug);
  useLayoutEffect(() => {
    if (previousDisplayedRoute.current === displayedRouteSlug) return;
    previousDisplayedRoute.current = displayedRouteSlug;
    // Wait for the destination article, including delayed body fetches. Hash
    // links keep their heading target; startup and same-page updates keep position.
    if (!location.hash) {
      // Back and Forward return to where the reader was; a new visit starts at the top.
      const top = navigationType === "POP" ? savedScrollPosition(location.key) ?? 0 : 0;
      document.querySelector(".content-shell")?.scrollTo({ top, left: 0, behavior: "instant" });
    }
  }, [displayedRouteSlug, location.hash, location.key, navigationType]);
  const page = useReaderQuery(readerQuery.pageContentBySlug(displayedSlug), initialReaderPage(initial, displayedSlug)) as PageContentRow | null;
  const index = useReaderQuery(readerQuery.pageIndexBySlug(displayedSlug), initial?.pages.find(page => page.slug === displayedSlug) ?? null) as PageIndexRow | null;
  const pendingDocumentTitle = routePending ? page?.title ?? index?.title : undefined;
  useLayoutEffect(() => {
    // Keep the shell title with the retained article until the new body paints.
    if (!pendingDocumentTitle) return;
    onPendingDocumentChange({ pathname: location.pathname, title: pendingDocumentTitle });
    return () => onPendingDocumentChange(null);
  }, [location.pathname, onPendingDocumentChange, pendingDocumentTitle]);
  const routeIndex = useReaderQuery(readerQuery.pageIndexBySlug(slug), initial?.pages.find(page => page.slug === slug) ?? null) as PageIndexRow | null;
  const pageIndex = useReaderQuery(readerQuery.pageIndex, initial?.pages ?? EMPTY_READER_ROWS) as PageIndexRow[];
  const assets = useReaderQuery(readerQuery.assets, EMPTY_READER_ROWS) as AssetIndexRow[];
  // `?version=<id>` shows a past version of the page in place of the live body.
  const versionId = versionIdFromSearch(location.search);
  const pageVersion = usePageVersion(displayedSlug, routePending ? null : versionId);
  const readyRecorded = useRef(false);
  useEffect(() => {
    if (!readyRecorded.current && page?.contentStatus === "fresh" && !routePending) {
      readyRecorded.current = true;
      requestAnimationFrame(() => recordReaderPhase("reader-ready"));
    }
  }, [page?.contentStatus, routePending]);
  const stale = page?.contentStatus === "stale";
  const deleted = page?.contentStatus === "deleted";
  const failedCurrentFetch =
    !page?.content &&
    failedBodySlug === slug;
  const routeRenderRef = useRef<{
    hadContent: boolean;
    navigation: boolean;
    recorded: boolean;
    slug: string;
    start: number;
  }>({
    hadContent: false,
    navigation: false,
    recorded: false,
    slug: routeSlug,
    start: performance.now(),
  });
  if (routeRenderRef.current.slug !== routeSlug) {
    routeRenderRef.current = {
      hadContent: Boolean(page?.content && page.slug === slug),
      navigation: true,
      recorded: false,
      slug: routeSlug,
      start: performance.now(),
    };
  }
  const tags = parseJsonArray<string>(page?.tagsJson ?? index?.tagsJson ?? "[]");
  const pageAssetHashesJson = page?.slug === displayedSlug ? page.assetHashesJson : null;
  const assetHashes = useMemo(() => assetHashesByPath(assets, pageAssetHashesJson), [assets, pageAssetHashesJson]);
  const resolveAssetLink = useCallback((href: string | undefined) => versionedFileUrl(href, assetHashes), [assetHashes]);
  const relatedAssets = useMemo(
    () => relatedAssetsForSlug(displayedSlug, assets).slice(0, 6),
    [assets, displayedSlug],
  );
  const pageSlugs = useMemo(
    () => new Set(pageIndex.map((page) => page.slug)),
    [pageIndex],
  );
  const pageMatchesRoute = page?.slug === slug;
  const metadataPageAvailable = Boolean(routeIndex) || pageMatchesRoute;
  const rawMetadataPageTitle =
    routeIndex?.title ?? (pageMatchesRoute ? page.title : null);
  const metadataPageTitle =
    routeSlug.toLowerCase() === "about/index" &&
    rawMetadataPageTitle?.toLowerCase() === "index"
      ? "Index"
      : rawMetadataPageTitle;
  const metadataPageDescription = routeIndex?.description ?? null;
  const routeAdapter = useMemo(
    () => ({
      push: (href: string) => navigate(href),
    }),
    [navigate],
  );
  const notification = useMemo<WikiMarkdownNotificationAdapter>(
    () => ({
      success: (message) => { toast.success(message); },
      error: (message) => { toast.error(message); },
    }),
    [],
  );

  useEffect(() => {
    if (page?.content) {
      onMetrics({
        opfsBytes: null,
      });
      void storageSnapshot().then((storage) =>
        onMetrics({
          opfsBytes: storage.usage,
          storageQuotaBytes: storage.quota,
          storagePressure: storage.pressure,
        }),
      );
    }
  }, [onMetrics, page?.content, page?.size]);

  useEffect(() => {
    if (routeSlug !== "index" && !metadataPageAvailable && pageIndex.length === 0) {
      return;
    }

    if (routeSlug === "index") {
      updateClientRouteMetadata({
        description: WIKI_SITE_DESCRIPTION,
        openGraphDescription: WIKI_SITE_DESCRIPTION,
        openGraphTitle: "Home",
        openGraphType: "website",
        title: wikiDocumentTitle("Home"),
        twitterDescription: WIKI_SITE_DESCRIPTION,
        twitterTitle: WIKI_SITE_NAME,
      });
      return;
    }

    const title = metadataPageTitle ?? WIKI_SITE_NAME;
    const description = metadataPageAvailable
      ? truncateWikiDescription(metadataPageDescription ?? "") ||
        `${title} notes in ${WIKI_SITE_NAME}`
      : WIKI_SITE_DESCRIPTION;
    updateClientRouteMetadata({
      description,
      openGraphDescription: description,
      openGraphTitle: title,
      openGraphType: metadataPageAvailable ? "article" : "website",
      title: metadataPageAvailable ? wikiDocumentTitle(title) : WIKI_SITE_NAME,
      twitterDescription: description,
      twitterTitle: title,
    });
  }, [
    metadataPageAvailable,
    metadataPageDescription,
    metadataPageTitle,
    pageIndex.length,
    routeSlug,
  ]);

  useEffect(() => {
    const routeRender = routeRenderRef.current;
    if (
      !page?.content ||
      page.slug !== slug ||
      routeRender.recorded ||
      routeRender.slug !== routeSlug
    ) {
      return;
    }

    const elapsed = performance.now() - routeRender.start;
    routeRender.recorded = true;
    // Startup is covered by reader-ready; this is in-app navigation latency.
    if (routeRender.navigation) recordReaderDuration("route-render", elapsed, { cached: routeRender.hadContent });
    onMetrics({
      lastRouteRenderMs: elapsed,
      ...(routeRender.hadContent
        ? { warmRouteRenderMs: elapsed }
        : { coldRouteRenderMs: elapsed }),
    });
  }, [onMetrics, page?.content, page?.slug, routeSlug, slug]);

  const retryPage = identityPending ? undefined : () => emit("retry-page");
  const loadingPage = routeIndex && !routeIndex.sensitive ? (
    <DocumentOutlineShell
      articleClassName="page-shell"
      contentKey={`${slug}:loading`}
      documentSlug={slug}
      documentTitle={metadataPageTitle ?? routeIndex.title}
      mobileRail={false}
      pathname={location.pathname}
    >
      <div aria-busy="true" data-navigation-pending={routePending || undefined}>
        <WikiPageHeader
          // Reserve the eventual copy control so long titles keep their wrapping.
          actions={<span aria-hidden="true" style={{ display: "block", width: 28, height: 28 }} />}
          title={<MarkdownTitle title={metadataPageTitle ?? routeIndex.title} currentSlug={slug} />}
          metadata={parseJsonArray<string>(routeIndex.tagsJson).length ? (
            <WikiTagList tags={parseJsonArray<string>(routeIndex.tagsJson)} renderTag={tag => <Link key={tag} to={`/tags/${encodeURIComponent(tag)}`}>{tag}</Link>} />
          ) : undefined}
        />
        {routeIndex.description ? <p className="wiki-shell-muted" data-test-id="page-loading-description">{routeIndex.description}</p> : null}
        <WikiMarkdownBodySkeleton data-test-id="page-loading" aria-label="Loading page body" />
        <PageActivity key={slug} label="Loading page…" transferSlug={slug} onRetry={retryPage} />
      </div>
    </DocumentOutlineShell>
  ) : (
    <article className="page-shell page-shell-loading" data-test-id="document-article" aria-busy="true">
      <WikiPageLoading data-test-id="page-loading" label="Loading page" />
      <PageActivity key={slug} label="Loading page…" transferSlug={slug} onRetry={retryPage} />
    </article>
  );

  if (identityPending && !page?.content) return loadingPage;

  if (deleted) {
    return (
      <WikiEmptyState
        data-test-id="document-article"
        data-reader-unavailable="true"
        title="Page no longer available"
        description={`The latest manifest no longer includes ${slug}. The local body is kept only as deleted cache state and will not be rendered.`}
      />
    );
  }

  if (page?.missingAt || page?.contentStatus === "missing") {
    return (
      <Suspense fallback={loadingPage}>
        <UnavailablePage before={<Breadcrumbs />} publicView={scope === "public"} />
      </Suspense>
    );
  }

  if (page?.contentStatus === "sensitive-unavailable") {
    return (
      <Suspense fallback={loadingPage}>
        <UnavailablePage restricted slug={page.slug} publicView={identity?.authenticated !== true} />
      </Suspense>
    );
  }

  if (!page?.content) {
    if (failedCurrentFetch) {
      return (
        <WikiEmptyState
          before={
            <Breadcrumbs
              pageSlugs={pageSlugs}
              slug={routeSlug}
              title={metadataPageTitle ?? undefined}
            />
          }
          data-test-id="document-article"
          data-reader-unavailable="true"
          title={metadataPageTitle ?? "Markdown unavailable"}
          description="The connection was interrupted or the page took too long to load. Try again; your saved pages are still available."
          actions={
            <WikiPageActionButton
              data-test-id="retry-page-fetch"
              onClick={() => emit("retry-page")}
            >
              Retry
            </WikiPageActionButton>
          }
        />
      );
    }

    if (syncStatus === "error") {
      return (
        <WikiEmptyState
          before={
            <Breadcrumbs
              pageSlugs={pageSlugs}
              slug={routeSlug}
              title={metadataPageTitle ?? undefined}
            />
          }
          data-test-id="document-article"
          data-reader-unavailable="true"
          title={metadataPageTitle ?? "Markdown unavailable"}
          description="The page could not be loaded. Check your connection and try again."
          actions={
            <WikiPageActionButton
              data-test-id="retry-page-fetch"
              onClick={() => emit("retry-page")}
            >
              Retry
            </WikiPageActionButton>
          }
        />
      );
    }

    return loadingPage;
  }

  const shownVersion = versionId && pageVersion.status === "ready" ? pageVersion.data : null;
  const bodyContent = shownVersion?.content ?? page.content;
  const bodyTitle = shownVersion?.title ?? page.title;
  const displayTitle =
    displayedRouteSlug.toLowerCase() === "about/index" && bodyTitle.toLowerCase() === "index"
      ? "Index"
      : bodyTitle;
  const versionBanner = versionId ? (
    <WikiStatusNotice data-test-id="page-version-banner" data-version-status={pageVersion.status}>
      {pageVersion.status === "ready"
        ? <>You are viewing this page as it was on {formatVersionDate(pageVersion.data.versionAt)}{pageVersion.data.commitMessage ? ` (${pageVersion.data.commitMessage})` : ""}.</>
        : pageVersion.status === "loading"
          ? "Loading an earlier version of this page…"
          : "That version of this page is not available. Showing the current version."}
      <Link className="wiki-shell-page-action page-action" data-test-id="page-version-current" to={location.pathname}>
        View current version
      </Link>
    </WikiStatusNotice>
  ) : null;
  const isHomePage = displayedRouteSlug === "index" && page.slug === "index";
  const pageBody = (
    <>
      <span hidden data-reader-ready={page.contentStatus === "fresh" && !routePending ? "true" : undefined} data-route-pending={routePending ? "true" : undefined} />
      {routePending ? <PageActivity key={slug} label="Opening page…" transferSlug={slug} onRetry={retryPage} /> : null}
      {syncStatus === "error" && pageIndex.length === 0 ? (
        <WikiStatusNotice data-test-id="navigation-unavailable">
          This page is available, but navigation could not be loaded.
          <WikiPageActionButton
            data-test-id="retry-navigation"
            onClick={() => emit("refresh-manifest")}
          >
            Retry navigation
          </WikiPageActionButton>
        </WikiStatusNotice>
      ) : null}
      {!isHomePage ? (
        <WikiPageHeader
          metadata={tags.length > 0 ? (
            <WikiTagList
              tags={tags}
              renderTag={(tag) => (
                <Link key={tag} to={`/tags/${encodeURIComponent(tag)}`}>
                  {tag}
                </Link>
              )}
            />
          ) : undefined}
          title={
            <MarkdownTitle
              title={displayTitle}
              currentSlug={page.slug}
              LinkComponent={titleLink}
            />
          }
          actions={
            <PageActions
              content={bodyContent}
              contentHash={page.contentHash}
              scope={scope}
              sensitive={page.sensitive || index?.sensitive}
              slug={page.slug}
              title={displayTitle}
            />
          }
        />
      ) : null}
      <NoteBundleNavigation slug={page.slug} pageSlugs={pageSlugs} />
      {versionBanner}
      {stale && !routePending ? <PageActivity
        label={!online ? "Saved page · offline" : failedBodySlug === displayedSlug ? "Saved page · retrying" : "Updating page…"}
        busy={online && failedBodySlug !== displayedSlug}
      /> : null}
      <WikiSourceLinks
        data-test-id="source-links"
        items={relatedAssets.map((asset) => ({
          href: assetHref(asset.path, asset.contentHash),
          key: asset.path,
          kind: asset.kind === "pdf" ? "PDF" : "File",
          label: assetFileName(asset.path),
        }))}
        renderLink={(asset, children) => (
          <a href={asset.href} target="_blank" rel="noreferrer">
            {children}
          </a>
        )}
      />
      <ScopedErrorBoundary
        boundary="body"
        resetKey={`${page.slug}:${shownVersion?.id ?? page.contentHash ?? "none"}`}
        fallback={retry => <ArticleBodyError retry={retry} />}
      >
        <AssetVersionsContext.Provider value={assetHashes}>
          {versionId && pageVersion.status === "loading" ? MARKDOWN_BODY_FALLBACK : <WikiMarkdown
            loadingFallback={MARKDOWN_BODY_FALLBACK}
            content={bodyContent}
            className={bodyContent.length > 128 * 1024 ? "wiki-markdown-long" : undefined}
            currentSlug={page.slug}
            LinkComponent={routeLink}
            ImageComponent={VersionedWikiImage}
            resolveLinkHref={resolveAssetLink}
            notification={notification}
            routeAdapter={routeAdapter}
            tableLayoutAdapter={wikiViteSmartTableLayoutAdapter}
          />}
        </AssetVersionsContext.Provider>
        <MermaidRendererSlot content={bodyContent} />
      </ScopedErrorBoundary>
    </>
  );
  const outlineProps = {
    articleClassName: "page-shell",
    contentKey: `${page.slug}:${shownVersion?.id ?? page.contentHash ?? "none"}`,
    documentSlug: page.slug,
    documentTitle: displayTitle,
    mobileRail: false,
    pathname: routePending ? hrefForSlug(displayedRouteSlug) : location.pathname,
  };

  // Comments anchor to the live text, so a past version shows without them.
  if (versionId) return <DocumentOutlineShell {...outlineProps}>{pageBody}</DocumentOutlineShell>;

  // Comments are optional: if they fail, keep the article in a plain outline.
  return (
    <ScopedErrorBoundary
      boundary="comments"
      resetKey={page.slug}
      fallback={() => <DocumentOutlineShell {...outlineProps}>{pageBody}</DocumentOutlineShell>}
    >
      <DocumentComments {...outlineProps} onSignIn={openSignInDialog}>
        {pageBody}
      </DocumentComments>
    </ScopedErrorBoundary>
  );
});
