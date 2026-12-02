import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { WikiPageLoading } from "@oncobase/wiki-shell/page-states";
import { WikiChatLoadingSkeleton, WikiChatMain, WikiChatPage } from "@oncobase/wiki-shell";
import { Outlet, Route, Routes, useLocation } from "react-router";
import { publishMetrics } from "./observability";
import {
  HeaderAuthDialogHost,
  HeaderCommandPaletteHost,
} from "./shell/Header";
import { MobileNav, Sidebar } from "./shell/Navigation";
import { TalkHost } from "./talk/TalkHost";
// The whole reader is already lazy at the login boundary. A second lazy
// boundary here delays cached documents behind another Suspense retry.
import { WikiPage } from "./pages/WikiPage";
import { ResizableAppShell } from "./shell/ResizableAppShell";
import { SpecialRouteMetadata } from "./shell/SpecialRouteMetadata";
import { ReaderAgentTools } from "./webmcp/agent-tools";
import type { Metrics } from "./types";
import { ReaderPending } from "./AppStarting";
import { StoreScoped, useReaderStore } from "./bootstrap/reader-queries";
import { useWikiScope, useWikiIdentityPending } from "./wiki-context";
import { useBrowserOnline } from "./shell/ReaderStatus";
import { PageActivity } from "./shell/PageActivity";
import { RouteErrorBoundary } from "./shell/RouteErrorBoundary";
import { MAIN_CONTENT_ID, RouteFocus, SkipLink } from "./shell/RouteFocus";
import type { NavigationFreshness } from "./types";

const initialMetrics: Metrics = {
  status: "idle",
  message: "Waiting for LiveStore",
  manifestBytes: 0,
  markdownBytes: 0,
  eventCount: 0,
  opfsBytes: null,
  storageQuotaBytes: null,
  storagePressure: "unknown",
  lastSyncMs: null,
  coldRouteRenderMs: null,
  warmRouteRenderMs: null,
  lastRouteRenderMs: null,
  failedBodyFetches: 0,
  failedBodySlug: null,
};

// Sync, cache retirement and the startup snapshot writer live with the store
// (livestore/StoreHost.tsx), which is already loaded once a store is running.
const StoreServices = lazy(() =>
  import("./livestore/StoreHost").then((module) => ({ default: module.StoreServices })),
);
const SearchPage = lazy(() =>
  import("./pages/SearchPage").then((module) => ({ default: module.SearchPage })),
);
const TableExamplesPage = lazy(() =>
  import("./pages/TableExamplesPage").then((module) => ({
    default: module.TableExamplesPage,
  })),
);
const TimelinePage = lazy(() =>
  import("./pages/TimelinePage").then((module) => ({
    default: module.TimelinePage,
  })),
);
const DiagnosticImagingPage = lazy(() =>
  import("./pages/DiagnosticImagingPage").then((module) => ({
    default: module.DiagnosticImagingPage,
  })),
);
const CellularityPage = lazy(() =>
  import("./pages/cellularity/CellularityPage").then((module) => ({
    default: module.CellularityPage,
  })),
);
const SingleCellPage = lazy(() =>
  import("./pages/single-cell/SingleCellPage").then((module) => ({
    default: module.SingleCellPage,
  })),
);
const ToolsPage = lazy(() =>
  import("./pages/tools/ToolsPage").then((module) => ({ default: module.ToolsPage })),
);
const ChatPage = lazy(() =>
  import("./chat/ChatPage").then((module) => ({ default: module.ChatPage })),
);

function ChatRoute() {
  // Mount a fresh boundary when leaving an article so router transitions can
  // show chat immediately instead of retaining the article until its JS loads.
  return (
    <Suspense fallback={
      <WikiChatPage className="wiki-vite-chat-page">
        <WikiChatMain><WikiChatLoadingSkeleton /></WikiChatMain>
      </WikiChatPage>
    }>
      <ChatPage />
    </Suspense>
  );
}
const CommentsPage = lazy(() =>
  import("./pages/CommentsPage").then((module) => ({
    default: module.CommentsPage,
  })),
);
const TagPage = lazy(() =>
  import("./pages/TagPage").then((module) => ({ default: module.TagPage })),
);
const MedicalDeductionPage = lazy(() =>
  import("./pages/MedicalDeductionPage").then((module) => ({
    default: module.MedicalDeductionPage,
  })),
);
const AdminPage = lazy(() =>
  import("./admin/AdminPage").then((module) => ({ default: module.AdminPage })),
);
const PiiViewPage = lazy(() =>
  import("./pages/PiiViewPage").then((module) => ({ default: module.PiiViewPage })),
);
const LiveStoreDevtoolsFooter = lazy(() =>
  import("./shell/LiveStoreDevtoolsFooter").then((module) => ({
    default: module.LiveStoreDevtoolsFooter,
  })),
);

function PageFallback() {
  return (
    <article className="page-shell page-shell-loading" data-test-id="document-article">
      <WikiPageLoading data-test-id="page-loading" includeTags label="Loading page" />
      <PageActivity label="Loading page…" />
    </article>
  );
}

function RequireReaderStore() {
  return useReaderStore() ? <Outlet /> : <ReaderPending />;
}

export function App({
  devtoolsFooterVisible,
  liveStoreDevtoolsEnabled,
  storeId,
}: {
  devtoolsFooterVisible: boolean;
  liveStoreDevtoolsEnabled: boolean;
  storeId: string;
}) {
  const store = useReaderStore();
  const scope = useWikiScope();
  const identityPending = useWikiIdentityPending();
  const { pathname } = useLocation();
  const [pendingDocument, setPendingDocument] = useState<{ pathname: string; title: string } | null>(null);
  const pendingDocumentTitle = pendingDocument?.pathname === pathname ? pendingDocument.title : undefined;
  const [metrics, setMetrics] = useState<Metrics>(initialMetrics);
  const online = useBrowserOnline();
  const navigationFreshness: NavigationFreshness = !online ? "offline" : identityPending || !store ? "checking" : metrics.navigationFreshness ?? "checking";

  useEffect(() => {
    publishMetrics(metrics);
  }, [metrics]);

  const bumpMetrics = useCallback((patch: Partial<Metrics>) => {
    setMetrics((current) => ({
      ...current,
      ...patch,
      eventCount:
        patch.eventCount == null ? current.eventCount : current.eventCount + patch.eventCount,
      failedBodyFetches:
        patch.failedBodyFetches == null
          ? current.failedBodyFetches
          : current.failedBodyFetches + patch.failedBodyFetches,
      markdownBytes:
        patch.markdownBytes == null
          ? current.markdownBytes
          : current.markdownBytes + patch.markdownBytes,
    }));
  }, []);

  return (
    <>
      {store ? <StoreScoped><Suspense fallback={null}><StoreServices onMetrics={bumpMetrics} /></Suspense></StoreScoped> : null}
      <ReaderAgentTools />
      <div className="prototype-shell" data-reader-store-ready={store ? "true" : "false"} data-reader-identity-pending={identityPending ? "true" : "false"}>
        <SkipLink />
        <RouteFocus />
        <SpecialRouteMetadata />
        <HeaderAuthDialogHost />
        <HeaderCommandPaletteHost />
        <ResizableAppShell sidebar={<Sidebar freshness={navigationFreshness} />}>
          <main className="content-shell" id={MAIN_CONTENT_ID}>
            <RouteErrorBoundary>
              <Suspense fallback={<PageFallback />}>
                <Routes>
                  <Route element={<RequireReaderStore />}>
                  <Route path="/search" element={<SearchPage />} />
                  <Route path="/table-examples" element={<TableExamplesPage />} />
                  <Route path="/diagnostics" element={<TimelinePage />} />
                  <Route path="/diagnostics/imaging" element={<DiagnosticImagingPage />} />
                  <Route path="/diagnostics/cellularity" element={<CellularityPage />} />
                  <Route path="/chat" element={<ChatRoute />} />
                  <Route path="/chat/:id" element={<ChatRoute />} />
                  <Route path="/comments" element={<CommentsPage />} />
                  <Route path="/tags/:tag" element={<StoreScoped><TagPage /></StoreScoped>} />
                  <Route path="/tools" element={<ToolsPage />} />
                  <Route path="/tools/single-cell" element={<SingleCellPage />} />
                  <Route path="/tools/medical-deduction" element={<MedicalDeductionPage />} />
                  <Route path="/access" element={<AdminPage />} />
                  <Route path="/admin" element={<AdminPage />} />
                  <Route path="/admin/*" element={<AdminPage />} />
                  <Route path="/pii-view/*" element={<PiiViewPage />} />
                  </Route>
                  <Route path="*" element={<WikiPage onPendingDocumentChange={setPendingDocument} syncStatus={metrics.status} failedBodySlug={metrics.failedBodySlug} onMetrics={bumpMetrics} />} />
                </Routes>
              </Suspense>
            </RouteErrorBoundary>
          </main>
        </ResizableAppShell>
        {devtoolsFooterVisible && store ? (
          <StoreScoped><Suspense fallback={null}>
            <LiveStoreDevtoolsFooter
              enabled={liveStoreDevtoolsEnabled}
              metrics={metrics}
              scope={scope}
              storeId={storeId}
              visible
            />
          </Suspense></StoreScoped>
        ) : null}
        <MobileNav pendingDocumentTitle={pendingDocumentTitle} freshness={navigationFreshness} />
        <TalkHost />
      </div>
    </>
  );
}
