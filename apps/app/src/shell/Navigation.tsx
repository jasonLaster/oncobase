import { readerQuery, useInitialReaderData, useReaderQuery, useReaderStore } from "../bootstrap/reader-queries";
import { formatFileLabel } from "@oncobase/wiki-content/file-labels";
import { MarkdownTitle } from "@oncobase/wiki-markdown/title-react";
import {
  WikiMobileNavigationSheet,
  WikiSidebar,
  WikiSidebarSignInPrompt,
  WikiTree,
  collectActiveAncestors,
  collectOutline,
  scrollToOutlineItem,
  type OutlineItem,
  type WikiNavigationNode,
  type WikiTreePageLinkRenderArgs,
} from "@oncobase/wiki-shell";
import { ArrowLeft, ChevronDown, ClipboardCheck, MessageSquareText, Search, WandSparkles } from "lucide-react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@oncobase/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@oncobase/ui/tooltip";
import { MobileChatIcon, nodeIcon } from "./navigation-icons";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { bootstrappedNavigation } from "../bootstrap/seed-state";
import { hrefForSlug, slugFromPath } from "../wiki-utils";
import {
  setNavigationIntentForSlug,
  useNavigationSlug,
} from "./navigation-intent";
import { ViteActionsMenu, openCommandPalette, useWikiViteAuth } from "./Header";
import { revealDirectories, toggleDirectory, useExpandedDirectories } from "./tree-expansion";
import { NavigationStatus } from "./ReaderStatus";
import { rememberWikiPath, wikiReturnPath } from "./wiki-return-path";
import { isDocumentRoute, isTalkRoute, pathnameMatchesRoutePrefix } from "./document-routes";
import { PhoneIcon } from "../talk/PhoneIcon";
import { loadTalkPanel, openTalk, useTalkState } from "../talk/talk-store";
import { currentSiteBrand } from "../site-host";
import type { NavigationFreshness } from "../types";

const ChatNavigation = lazy(() => import("../chat/ChatNavigation"));
const ICON_SIZE = 16;
const MOBILE_OUTLINE_SELECTOR = "h2[id], h3[id], h4[id]";

type MobileNavTab = "pages" | "outline";

function formatTreeLabel(name: string) {
  return formatFileLabel(name);
}

function useWikiTree() {
  const store = useReaderStore();
  const initial = useInitialReaderData();
  return (useReaderQuery(readerQuery.sidebarTree, initial?.tree ?? null) ?? (store ? bootstrappedNavigation.get(store) : undefined) ?? []) as WikiNavigationNode[];
}

function collectMobileOutlineItems() {
  const root = document.querySelector<HTMLElement>('[data-test-id="document-article"]');
  return collectOutline(root ?? document, MOBILE_OUTLINE_SELECTOR);
}

function isAdminRoute(pathname: string) {
  return pathnameMatchesRoutePrefix(pathname, "/admin") || pathname === "/access";
}

function AdminNavigation({ onNavigate }: { onNavigate?: () => void }) {
  const { pathname } = useLocation();
  return (
    <nav aria-label="Admin sections" className="admin-navigation">
      <Link to="/" onClick={onNavigate}>Back to wiki</Link>
      <span className="admin-navigation-heading">Admin</span>
      {["Pages", "Users", "Roles"].map((label) => {
        const href = `/admin/${label.toLowerCase()}`;
        return (
          <Link
            key={href}
            to={href}
            aria-current={pathname === href ? "page" : undefined}
            onClick={onNavigate}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Names an icon-only control from the first HTML, and shows the name on hover and focus. */
function IconTooltip({ children, label }: { children: ReactElement; label: string }) {
  return (
    <Tooltip type="label">
      <TooltipTrigger render={children} />
      <TooltipContent className="wiki-vite-icon-tooltip" sideOffset={6}>{label}</TooltipContent>
    </Tooltip>
  );
}

function navigationActiveSlug(pathname: string) {
  return pathname === "/" ? "" : slugFromPath(pathname);
}


/** A sidebar row for an app route (Diagnostics, Tools), styled like a tree link. */
function AppRouteTreeLink({
  activePathname,
  icon: Icon,
  label,
  onNavigate,
  testId,
  to,
}: {
  activePathname: string;
  icon: typeof ClipboardCheck;
  label: string;
  onNavigate?: () => void;
  testId: string;
  to: string;
}) {
  const active = activePathname === to || activePathname.startsWith(`${to}/`);
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={`wiki-shell-tree-link tree-link diagnostics-tree-link${active ? " active" : ""}`}
      data-selected-file-tree-item={active ? "true" : undefined}
      data-test-id={testId}
      to={to}
      onClick={onNavigate}
      style={{ paddingLeft: 12 }}
    >
      <Icon size={ICON_SIZE} aria-hidden="true" />
      <span className="wiki-shell-tree-label">{label}</span>
    </Link>
  );
}

function AppRouteTreeLinks({ activePathname, onNavigate, testPrefix = "sidebar-view" }: { activePathname: string; onNavigate?: () => void; testPrefix?: string }) {
  return (
    // Tools stays reachable from /tools and the command palette, not the sidebar.
    <div className="app-route-tree-links">
      <AppRouteTreeLink activePathname={activePathname} icon={ClipboardCheck} label="Diagnostics" onNavigate={onNavigate} testId={`${testPrefix}-diagnostics`} to="/diagnostics" />
    </div>
  );
}

function WorkspaceHeader() {
  const brand = currentSiteBrand();
  const trigger = (
    <button
      type="button"
      aria-label="Workspace menu"
      className="wiki-vite-sidebar-workspace"
      data-test-id="sidebar-workspace-trigger"
    >
      <svg
        aria-hidden="true"
        className="wiki-vite-sidebar-logo"
        height="22"
        viewBox="0 0 32 32"
        width="22"
      >
        <rect width="32" height="32" rx="6" fill="#4f46e5" />
        <text
          x="16"
          y="23"
          fill="white"
          fontFamily="system-ui, -apple-system, sans-serif"
          fontSize="22"
          fontWeight="700"
          textAnchor="middle"
        >
          {brand.initial}
        </text>
      </svg>
      <span>{brand.label}</span>
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  );

  return (
    <div className="wiki-vite-sidebar-workspace-row">
      <ViteActionsMenu trigger={trigger} />
    </div>
  );
}

function SidebarFooter() {
  const { accountPending, authProviders, sessionLoading, sessionUser, setSessionUser, signInWithGoogle, submitAuth } = useWikiViteAuth();
  return (
    <div className="wiki-vite-sidebar-footer">
      <WikiSidebarSignInPrompt
        authProviders={authProviders}
        onAuthSubmit={submitAuth}
        onGoogleSignIn={signInWithGoogle}
        onSessionChange={setSessionUser}
        sessionLoading={sessionLoading}
        hideWhileLoading={accountPending}
        sessionUser={sessionUser}
      />
      <div className="wiki-vite-sidebar-footer-pills">
        <Link to="/chat" data-test-id="sidebar-ask-wiki">
          <WandSparkles size={ICON_SIZE} aria-hidden="true" />
          <span>Ask wiki</span>
        </Link>
        <span className="wiki-vite-sidebar-footer-separator" aria-hidden="true" />
        <button
          type="button"
          data-test-id="sidebar-search"
          onClick={(event) => { event.currentTarget.focus(); openCommandPalette("pages"); }}
        >
          <Search size={ICON_SIZE} aria-hidden="true" />
          <span>Search</span>
          <kbd>⌘K</kbd>
        </button>
      </div>
    </div>
  );
}

function useTreeExpansion(tree: WikiNavigationNode[]) {
  const location = useLocation();
  const locationSlug = slugFromPath(location.pathname);
  const activeSlug = useNavigationSlug(locationSlug);
  const activeAncestorSlugs = useMemo(
    () => collectActiveAncestors(tree, activeSlug),
    [activeSlug, tree],
  );
  const expandedSlugs = useExpandedDirectories(activeAncestorSlugs);
  // Reveal only when the location changes, so collapsing an ancestor of the
  // current page by hand still sticks until the next navigation.
  useEffect(() => {
    revealDirectories(activeAncestorSlugs);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locationSlug, tree]);
  return { expandedSlugs, toggleDirectory };
}

function useRememberWikiPath() {
  const { hash, pathname, search } = useLocation();
  useEffect(() => rememberWikiPath(pathname, search, hash), [hash, pathname, search]);
}

function BackToWikiLink({
  className,
  testId,
  children,
}: {
  className: string;
  testId: string;
  children?: ReactNode;
}) {
  const { search } = useLocation();
  return (
    <Link
      aria-label="Back to wiki"
      className={className}
      data-test-id={testId}
      title="Back to wiki"
      to={wikiReturnPath(search)}
    >
      <ArrowLeft size={ICON_SIZE} aria-hidden="true" />
      {children}
    </Link>
  );
}

export const Sidebar = memo(function Sidebar({ freshness }: { freshness: NavigationFreshness }) {
  const store = useReaderStore();
  const { pathname } = useLocation();
  useRememberWikiPath();
  if (isAdminRoute(pathname)) {
    return (
      <aside aria-label="Admin" className="wiki-shell-sidebar sidebar admin-sidebar" data-test-id="admin-sidebar">
        <div className="wiki-shell-sidebar-heading"><WorkspaceHeader /></div>
        <AdminNavigation />
      </aside>
    );
  }
  if (store && pathname.startsWith("/chat")) {
    return (
        <aside
          className="hidden h-full min-h-0 flex-col overflow-hidden bg-[var(--sidebar-bg)] md:flex"
          data-test-id="chat-sidebar"
        >
          <div className="wiki-shell-sidebar-heading"><WorkspaceHeader /></div>
          <div className="wiki-vite-chat-sidebar-back">
            <BackToWikiLink
              className="wiki-shell-tree-link tree-link"
              testId="chat-back-to-wiki"
            >
              <span className="wiki-shell-tree-label">Back to wiki</span>
            </BackToWikiLink>
          </div>
          <nav className="flex-1 min-h-0 overflow-y-auto p-2">
            <Suspense fallback={<p role="status">Loading chats…</p>}>
              <ChatNavigation />
            </Suspense>
          </nav>
        </aside>
    );
  }
  return <WikiNavigationSidebar freshness={freshness} />;
});

function WikiNavigationSidebar({ freshness }: { freshness: NavigationFreshness }) {
  const tree = useWikiTree();
  const { pathname } = useLocation();
  const activeSlug = navigationActiveSlug(pathname);
  const { expandedSlugs, toggleDirectory } = useTreeExpansion(tree);
  const renderPageLink = usePageLinkRenderer();

  return (
    <WikiSidebar
      activeSlug={activeSlug}
      beforeTree={
        <>
          <CommentsTreeLink activePathname={pathname} />
          <AppRouteTreeLinks activePathname={pathname} />
          <NavigationStatus freshness={freshness} hasPages={tree.length > 0} />
        </>
      }
      data-test-id="wiki-sidebar"
      data-tree-freshness={freshness}
      expandedSlugs={expandedSlugs}
      footer={<SidebarFooter />}
      formatNodeName={formatTreeLabel}
      getFileHref={fileHrefForNode}
      heading={<WorkspaceHeader />}
      onToggleDirectory={toggleDirectory}
      renderNodeIcon={nodeIcon}
      renderPageLink={renderPageLink}
      treeTestId="sidebar-tree"
      tree={tree}
    />
  );
}

function CommentsTreeLink({
  activePathname,
  onNavigate,
  testId = "sidebar-view-comments",
}: {
  activePathname: string;
  onNavigate?: () => void;
  testId?: string;
}) {
  const active = activePathname.startsWith("/comments");
  return (
    <Link
      aria-current={active ? "page" : undefined}
      className={`wiki-shell-tree-link tree-link comments-tree-link${active ? " active" : ""}`}
      data-test-id={testId}
      to="/comments"
      onClick={onNavigate}
      style={{ paddingLeft: 12 }}
    >
      <MessageSquareText size={ICON_SIZE} aria-hidden="true" />
      <span className="wiki-shell-tree-label">Comments</span>
    </Link>
  );
}

function usePageTitle(pathname: string) {
  const initial = useInitialReaderData();
  const slug = slugFromPath(pathname);
  const isDocument = isDocumentRoute(pathname);
  const row = useReaderQuery(
    readerQuery.pageIndexBySlug(isDocument ? slug : ""),
    isDocument ? (initial?.pages.find((page) => page.slug === slug) ?? null) : null,
  ) as { title?: string | null } | null;
  const title = isDocument ? row?.title?.trim() : "";
  return title || pageTitleFromPath(pathname);
}

/** Hide floating chrome while the reader scrolls down; show it again on scroll up. */
function useHideOnScrollDown() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = (event: Event) => {
      const target = event.target;
      const y =
        target instanceof HTMLElement ? target.scrollTop : window.scrollY;
      const delta = y - last;
      if (Math.abs(delta) < 8) return;
      last = y;
      setHidden(delta > 0 && y > 64);
    };
    window.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => window.removeEventListener("scroll", onScroll, { capture: true });
  }, []);
  return hidden;
}

function pageTitleFromPath(pathname: string) {
  if (pathname === "/") return "Home";
  if (pathname.startsWith("/search")) return "Search";
  if (pathname.startsWith("/diagnostics")) {
    return "Diagnostics";
  }
  if (pathname === "/tools") return "Tools";
  const slug = slugFromPath(pathname);
  return formatFileLabel(slug.split("/").at(-1) ?? slug);
}

function fileHrefForNode(node: WikiNavigationNode) {
  return `/api/file?path=${encodeURIComponent(node.pdfPath ?? node.slug)}`;
}

function shouldSetNavigationIntent(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.defaultPrevented &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function usePageLinkRenderer() {
  const navigate = useNavigate();

  return useCallback(
    ({
      active,
      children,
      className,
      node,
      onNavigate,
      style,
    }: WikiTreePageLinkRenderArgs) => {
      const href = hrefForSlug(node.slug);
      return (
        <Link
          className={className}
          data-selected-file-tree-item={active ? "true" : undefined}
          style={style}
          to={href}
          onClick={(event) => {
            if (!shouldSetNavigationIntent(event)) {
              onNavigate?.(event);
              return;
            }

            setNavigationIntentForSlug(node.slug);
            onNavigate?.(event);
            if (event.defaultPrevented) return;
            event.preventDefault();
            navigate(href, { flushSync: true });
          }}
        >
          {children}
        </Link>
      );
    },
    [navigate],
  );
}

export const MobileNav = memo(function MobileNav({ pendingDocumentTitle, freshness }: { pendingDocumentTitle?: string; freshness: NavigationFreshness }) {
  const tree = useWikiTree();
  const { pathname } = useLocation();
  const renderPageLink = usePageLinkRenderer();
  const store = useReaderStore();
  const isChatRoute = !!store && pathname.startsWith("/chat");
  useRememberWikiPath();
  const activeSlug = navigationActiveSlug(pathname);
  const { expandedSlugs, toggleDirectory } = useTreeExpansion(tree);
  const [navState, setNavState] = useState({ open: false, pathname });
  const [activeTab, setActiveTab] = useState<MobileNavTab>("pages");
  const [outlineItems, setOutlineItems] = useState<OutlineItem[]>([]);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const { accountPending, authProviders, sessionLoading, sessionUser, setSessionUser, signInWithGoogle, submitAuth } = useWikiViteAuth();
  const requestedPageTitle = usePageTitle(pathname);
  const pageTitle = pendingDocumentTitle ?? requestedPageTitle;
  const askHidden = useHideOnScrollDown();
  const { open: talkOpen } = useTalkState();
  const open = navState.pathname === pathname ? navState.open : false;
  const setOpen = useCallback(
    (nextOpen: boolean) => setNavState({ open: nextOpen, pathname }),
    [pathname],
  );
  const openPageNavigation = useCallback(() => {
    setActiveTab("pages");
    setOutlineItems(collectMobileOutlineItems());
    setOpen(true);
  }, [setOpen]);
  const showOutlineTab = useCallback(() => {
    setOutlineItems(collectMobileOutlineItems());
    setActiveTab("outline");
  }, []);
  const jumpToMobileOutlineItem = useCallback(
    (item: OutlineItem) => {
      const root = document.querySelector<HTMLElement>('[data-test-id="document-article"]');
      scrollToOutlineItem(item, pathname, root ?? document);
      setOpen(false);
    },
    [pathname, setOpen],
  );

  useEffect(() => {
    const headings = outlineItems
      .map((item) => document.getElementById(item.id))
      .filter((heading): heading is HTMLElement => Boolean(heading));
    if (headings.length === 0) {
      setActiveHeadingId(null);
    } else {
      setActiveHeadingId((current) =>
        current && headings.some((heading) => heading.id === current)
          ? current
          : headings[0]!.id,
      );
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible?.target.id) {
          setActiveHeadingId(visible.target.id);
        }
      },
      { rootMargin: "-20% 0px -65% 0px", threshold: [0, 1] },
    );

    headings.forEach((heading) => observer.observe(heading));
    return () => observer.disconnect();
  }, [outlineItems]);

  if (isChatRoute) {
    return (
      <>
        <header
          className="wiki-vite-mobile-page-header wiki-vite-mobile-chat-header"
          data-test-id="mobile-chat-header"
        >
          <BackToWikiLink
            className="wiki-vite-mobile-header-button"
            testId="mobile-chat-back-to-wiki"
          />
          <div className="wiki-vite-mobile-title">Ask wiki</div>
          <button
            type="button"
            aria-label="Open chats"
            title="Open chats"
            data-test-id="mobile-chat-list-trigger"
            onClick={(event) => {
              event.currentTarget.focus();
              setOpen(true);
            }}
          >
            <MessageSquareText size={17} aria-hidden="true" />
          </button>
        </header>
        <WikiMobileNavigationSheet
          heading="Chats"
          onOpenChange={setOpen}
          open={open}
          sheetAriaLabel="Chat navigation"
          sheetId="mobile-chat-navigation"
          title="Ask wiki"
          trigger={false}
        >
          <nav data-test-id="bottom-nav-chat-list">
            <Suspense fallback={<p role="status">Loading chats…</p>}>
              <ChatNavigation />
            </Suspense>
          </nav>
        </WikiMobileNavigationSheet>
      </>
    );
  }

  if (isAdminRoute(pathname)) {
    return (
      <>
        <MobilePageHeader onOpenNavigation={openPageNavigation} showComments={false} title={pageTitle} />
        <WikiMobileNavigationSheet
          heading="Admin"
          onOpenChange={setOpen}
          open={open}
          sheetAriaLabel="Admin navigation"
          sheetId="mobile-admin-navigation"
          title={pageTitle}
          trigger={false}
        >
          <AdminNavigation onNavigate={() => setOpen(false)} />
        </WikiMobileNavigationSheet>
      </>
    );
  }

  return (
    <>
      <MobilePageHeader
        onOpenNavigation={openPageNavigation}
        showComments={isDocumentRoute(pathname)}
        title={pageTitle}
      />
      <WikiMobileNavigationSheet
        heading={null}
        onOpenChange={setOpen}
        open={open}
        sheetId="mobile-page-navigation"
        title={<MarkdownTitle title={pageTitle} />}
        trigger={false}
      >
        <Tabs
          className="wiki-vite-mobile-sheet-tabs-root"
          value={activeTab}
          onValueChange={(tab) => {
            if (tab === "outline") showOutlineTab();
            else setActiveTab("pages");
          }}
        >
          <TabsList className="wiki-vite-mobile-sheet-tabs" aria-label="Navigation view">
            <TabsTab value="pages">Page nav</TabsTab>
            <TabsTab value="outline">Outline</TabsTab>
          </TabsList>
          <TabsPanel value="outline" render={<nav data-test-id="bottom-nav-outline" data-tree-freshness={freshness} />}>
            {outlineItems.length > 0 ? (
              <div className="wiki-vite-mobile-outline-list">
                {outlineItems.map((item) => {
                  const active = item.id === activeHeadingId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? "location" : undefined}
                      data-active-outline-heading={active ? "true" : undefined}
                      onClick={() => jumpToMobileOutlineItem(item)}
                      style={{ "--outline-depth": Math.max(0, item.level - 2) } as CSSProperties}
                    >
                      {item.text}
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="wiki-vite-mobile-outline-empty">No headings found on this page.</p>
            )}
          </TabsPanel>
          <TabsPanel value="pages" render={<nav data-test-id="bottom-nav-page-tree" data-tree-freshness={freshness} />}>
            <CommentsTreeLink
              activePathname={pathname}
              onNavigate={() => setOpen(false)}
              testId="mobile-view-comments"
            />
            <AppRouteTreeLinks activePathname={pathname} onNavigate={() => setOpen(false)} testPrefix="mobile-view" />
            <WikiSidebarSignInPrompt
              authProviders={authProviders}
              onAuthSubmit={submitAuth}
              onGoogleSignIn={signInWithGoogle}
              onSessionChange={setSessionUser}
              sessionLoading={sessionLoading}
              hideWhileLoading={accountPending}
              sessionUser={sessionUser}
            />
            <NavigationStatus freshness={freshness} hasPages={tree.length > 0} />
            <WikiTree
              activeSlug={activeSlug}
              expandedSlugs={expandedSlugs}
              formatNodeName={formatTreeLabel}
              getFileHref={fileHrefForNode}
              onNavigate={() => setOpen(false)}
              onToggleDirectory={toggleDirectory}
              renderNodeIcon={nodeIcon}
              renderPageLink={renderPageLink}
              tree={tree}
            />
          </TabsPanel>
        </Tabs>
      </WikiMobileNavigationSheet>
      {!open && !talkOpen ? (
        <div
          className="wiki-vite-mobile-fab-group"
          data-hidden={askHidden ? "true" : undefined}
          data-test-id="mobile-fab-group"
          role="group"
          aria-label="Ask or talk"
        >
          {isTalkRoute(pathname) ? (
            <IconTooltip label="Talk with the page">
              <button
                type="button"
                className="wiki-vite-mobile-talk"
                data-test-id="mobile-talk"
                onClick={openTalk}
                onFocus={() => void loadTalkPanel()}
                onPointerDown={() => void loadTalkPanel()}
              >
                <PhoneIcon size={20} />
              </button>
            </IconTooltip>
          ) : null}
          <IconTooltip label="Ask wiki">
            <Link
              to="/chat"
              className="wiki-vite-mobile-ask"
              data-test-id="mobile-ask-wiki"
            >
              <MobileChatIcon />
            </Link>
          </IconTooltip>
        </div>
      ) : null}
    </>
  );
});

function MobilePageHeader({
  onOpenNavigation,
  showComments,
  title,
}: {
  onOpenNavigation: () => void;
  showComments: boolean;
  title: string;
}) {
  return (
    <header className="wiki-vite-mobile-page-header" data-test-id="mobile-page-header">
      <div className="wiki-vite-mobile-title">
        <MarkdownTitle title={title} />
      </div>
      <IconTooltip label="Search files">
        <button
          type="button"
          data-test-id="mobile-header-search"
          onClick={(event) => { event.currentTarget.focus(); openCommandPalette("pages"); }}
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="18"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
            viewBox="0 0 16 16"
            width="18"
          >
            <circle cx="7" cy="7" r="4.25" />
            <path d="m10.25 10.25 3.5 3.5" />
          </svg>
        </button>
      </IconTooltip>
      {showComments ? (
        <IconTooltip label="Open comments">
          <button
            type="button"
            data-test-id="mobile-header-comments"
            onClick={() => {
              document.documentElement.dataset.mobileCommentsPanelRequested = "true";
              window.dispatchEvent(new CustomEvent("mobile-comments-panel-open"));
            }}
          >
            <svg
              aria-hidden="true"
              fill="none"
              height="18"
              stroke="currentColor"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth="1.5"
              viewBox="0 0 16 16"
              width="18"
            >
              <path d="M2.5 3.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H6l-3.5 3v-10Z" />
            </svg>
          </button>
        </IconTooltip>
      ) : null}
      <IconTooltip label="Open page navigation">
        <button
          type="button"
          data-test-id="bottom-nav-trigger"
          onClick={(event) => {
            // WebKit pointer activation does not focus buttons automatically.
            // Give the sheet a concrete focus target to restore on dismissal.
            event.currentTarget.focus();
            onOpenNavigation();
          }}
        >
          <svg
            width="17"
            height="17"
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 4h10M3 8h10M3 12h7" />
          </svg>
        </button>
      </IconTooltip>
    </header>
  );
}
