import { bootScriptStart } from "./boot-timing";
import { clearStartupSnapshot } from "./bootstrap/startup-cache-lifecycle";
import { safeLocalStorage } from "@oncobase/safe-storage";
import { lazy, StrictMode, Suspense, useEffect, useLayoutEffect } from "react";
import { educationOnlyResponse } from "./education-access";
import { landingResponse, rootRouteFor, siteResponse } from "./root-route";
import { prefetchReaderSession } from "./reader-session-prefetch";
import { createRoot } from "react-dom/client";
import { BrowserRouter, useLocation } from "react-router";
import { AppErrorBoundary, reloadOnceForLoadError, trackChunkRecoveryNavigation } from "./AppErrorBoundary";
import { AppStarting } from "./AppStarting";
import { publishRuntimeEnvironment } from "./observability";
import { observeReaderVitals, recordReaderPhase, setReaderTelemetryRoute } from "./reader-telemetry";
import { webMcpAvailable } from "./webmcp/webmcp-flag";
import { installScrollMemory } from "./shell/scroll-memory";
import { usePrintExpandsDetails } from "./pages/print-expand-details";
// oncobase.io is the marketing site: no reader, no sign-in, no telemetry endpoint.
const site = siteResponse();
const initialRoute = rootRouteFor(location.pathname, educationOnlyResponse(), landingResponse(), site);
// Specialist viewers do not need the reader's schema or database imports.
// Keep that dependency graph outside their startup path. A reader load starts
// evaluating the (modulepreloaded) reader graph now, before the first render.
const readerModule = initialRoute === "reader" ? import("./WikiViteRoot") : null;
let ReadyWikiViteRoot: typeof import("./WikiViteRoot").WikiViteRoot | undefined;
const WikiViteRoot = lazy(() => (readerModule ?? import("./WikiViteRoot")).then(module => ({ default: module.WikiViteRoot })));
const EducationApp = lazy(() => import("./education/EducationApp").then(module => ({ default: module.EducationApp })));
const SharedPage = lazy(() => import("./pages/SharedPage").then(module => ({ default: module.SharedPage })));

// A login response supersedes previously remembered access, including a gate
// redirect after cookie expiration. Never revive it on Back/reload.
if (site === "diana" && (["/login", "/sign-in"].includes(location.pathname) || landingResponse())) clearStartupSnapshot();

// Retire inert HTML copies from older releases. Structured reader data remains
// cached, but only React renders its controls and document content.
try {
  for (const key of safeLocalStorage.keys()) {
    if (key.startsWith("wiki-vite:first-frame:")) safeLocalStorage.removeItem(key);
  }
} catch { /* Reading still works when local storage is unavailable. */ }

if (new URLSearchParams(location.search).get("paintDebug") === "1" && !window.__WIKI_VISUAL_STABILITY__) {
  void import("./visual-stability").then(({ installVisualStabilityObserver }) => {
    installVisualStabilityObserver();
  }).catch(() => console.warn("Visual diagnostics could not be loaded"));
}

trackChunkRecoveryNavigation(window);
// Vite throws this when a dynamic import's JS/CSS fails to load — most often a
// tab left open across a deploy. Recover by reloading once; if we already
// reloaded this session, let it propagate to the error boundary instead of
// silently swallowing the failure.
window.addEventListener("vite:preloadError", () => {
  reloadOnceForLoadError();
  // Preserve the rejected import while navigation is pending. Preventing the
  // event makes Vite resolve it as undefined, which can crash React.lazy with
  // an unrelated TypeError and incorrectly restart the reader store.
});

publishRuntimeEnvironment({
  mode: import.meta.env.MODE,
  vercelEnv: import.meta.env.VITE_VERCEL_ENV,
  // Reading response metadata keeps server-only releases out of JS hashes.
  commitSha: document.querySelector<HTMLMetaElement>('meta[name="wiki-build-commit"]')?.content || undefined,
});
setReaderTelemetryRoute(initialRoute, location.pathname);
if (site === "diana") observeReaderVitals();
recordReaderPhase("boot-script", undefined, bootScriptStart);
// Before the router mounts, so Back/Forward record the page being left first.
installScrollMemory();

const ImmersiveDicomRoot = lazy(() =>
  import("./ImmersiveDicomRoot").then((module) => ({
    default: module.ImmersiveDicomRoot,
  })),
);
const PathologyViewerPage = lazy(() =>
  import("./pages/PathologyViewerPage").then(module => ({ default: module.PathologyViewerPage })),
);
const PdfViewerPage = lazy(() => import("./pages/PdfViewerPage").then(module => ({ default: module.PdfViewerPage })));
const LoginPage = lazy(() =>
  import("./pages/LoginPage").then((module) => ({ default: module.LoginPage })),
);
const SignInPage = lazy(() =>
  import("./pages/SignInPage").then((module) => ({ default: module.SignInPage })),
);
const OncobaseHomePage = lazy(() =>
  import("./pages/OncobaseHomePage").then((module) => ({ default: module.OncobaseHomePage })),
);
const MarketingNotFound = lazy(() =>
  import("./pages/MarketingNotFound").then((module) => ({ default: module.MarketingNotFound })),
);
const FeaturesPage = lazy(() =>
  import("./pages/FeaturesPage").then((module) => ({ default: module.FeaturesPage })),
);
const ClaimsPage = lazy(() => import("./pages/ClaimsPage"));
const ClaimsDecisionsPage = lazy(() => import("./pages/ClaimsDecisionsPage"));
const Atlas = lazy(() => import("./atlas/Atlas"));
const ClaimsWorkbenchPage = lazy(() => import("./pages/ClaimsWorkbenchPage"));
const ClaimsExplorerPage = lazy(() => import("./pages/ClaimsExplorerPage"));
const ClaimsReasoningPage = lazy(() => import("./pages/ClaimsReasoningPage"));
const ClaimsQualityPage = lazy(() => import("./pages/ClaimsQualityPage"));
const ClaimsIngestionPage = lazy(() => import("./pages/ClaimsIngestionPage"));
const ClaimsDocsPage = lazy(() => import("./pages/ClaimsDocsPage"));
const DesignGuide = lazy(() => import("./pages/DesignGuide"));
/** /compare moved into the features page. The marketing server answers it with a 301; this covers dev and client navigation. */
function CompareMoved() {
  useEffect(() => window.location.replace("/features#compare"), []);
  return null;
}
// Agent tools for the marketing pages, only where the browser exposes WebMCP.
const MarketingWebMcp = lazy(() =>
  import("./webmcp/MarketingWebMcp").then((module) => ({ default: module.MarketingWebMcp })),
);
function MarketingAgentTools() {
  return webMcpAvailable() ? <Suspense fallback={null}><MarketingWebMcp /></Suspense> : null;
}
const TermsAndConditionsPage = lazy(() =>
  import("./pages/TermsAndConditionsPage").then((module) => ({
    default: module.TermsAndConditionsPage,
  })),
);

function marketingPage(route: ReturnType<typeof rootRouteFor>) {
  switch (route) {
    case "oncobase-home": return <><OncobaseHomePage /><MarketingAgentTools /></>;
    case "features": return <><FeaturesPage /><MarketingAgentTools /></>;
    case "claims":
    case "claims-guide": return <><ClaimsPage guide={route === "claims-guide"} /><MarketingAgentTools /></>;
    case "claims-decisions": return <><ClaimsDecisionsPage /><MarketingAgentTools /></>;
    case "atlas": return <Atlas />;
    case "claims-workbench": return <ClaimsWorkbenchPage />;
    case "claims-explorer": return <><ClaimsExplorerPage /><MarketingAgentTools /></>;
    case "claims-reasoning": return <><ClaimsReasoningPage /><MarketingAgentTools /></>;
    case "claims-quality": return <><ClaimsQualityPage /><MarketingAgentTools /></>;
    case "claims-ingestion": return <><ClaimsIngestionPage /><MarketingAgentTools /></>;
    case "claims-docs": return <><ClaimsDocsPage /><MarketingAgentTools /></>;
  }
}

function RootRouteBoundary() {
  const { pathname, search, hash } = useLocation();
  // Only reader routes need a wiki session or database. This single boundary
  // applies to cold loads, client navigation, and browser history alike.
  const route = rootRouteFor(pathname, educationOnlyResponse(), landingResponse(), site);
  usePrintExpandsDetails(route === "reader");
  const needsPassword = route === "password";
  useEffect(() => {
    if (needsPassword) window.location.replace(`/sign-in?redirect=${encodeURIComponent(`${pathname}${search}${hash}`)}`);
  }, [needsPassword, pathname, search, hash]);
  switch (route) {
    case "share": return <SharedPage />;
    case "password": return <AppStarting />;
    case "education": return <EducationApp />;
    case "login": return <LoginPage />;
    case "sign-in": return <SignInPage />;
    case "design-guide": return <DesignGuide />;
    case "compare": return <CompareMoved />;
    case "not-found": return <><MarketingNotFound /><MarketingAgentTools /></>;
    case "terms": return <TermsAndConditionsPage />;
    case "pathology": return <PathologyViewerPage />;
    case "pdf": return <PdfViewerPage />;
    case "dicom": return <ImmersiveDicomRoot />;
    case "reader": return ReadyWikiViteRoot ? <ReadyWikiViteRoot /> : <WikiViteRoot />;
    default: return marketingPage(route);
  }
}

let firstCommit = true;
function FirstCommit() {
  useLayoutEffect(() => {
    if (firstCommit) recordReaderPhase("boot-react-commit");
    firstCommit = false;
  }, []);
  return null;
}

// Verify the session while the reader chunk downloads, not after it mounts.
if (initialRoute === "reader") prefetchReaderSession();

recordReaderPhase("boot-entry");
const render = () => createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <FirstCommit />
    <AppErrorBoundary>
      <BrowserRouter>
        <Suspense fallback={<AppStarting />}>
          <RootRouteBoundary />
        </Suspense>
      </BrowserRouter>
    </AppErrorBoundary>
  </StrictMode>,
);
// React holds a Suspense reveal until 300 ms after its fallback committed, so a
// lazy reader resolving just after the first commit delayed identity and store
// startup by ~300 ms. Render the loaded reader directly instead; the HTML's
// identical startup placeholder covers the wait. A failed import renders the
// lazy path, which rethrows into the error boundary's reload-once recovery.
if (readerModule) void readerModule.then(module => { ReadyWikiViteRoot = module.WikiViteRoot; }, () => {}).finally(render);
else render();
