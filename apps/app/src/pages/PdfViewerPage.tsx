import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import { getDocument, GlobalWorkerOptions, ResponseException, TextLayer, version as pdfjsVersion, type PDFDocumentProxy, type PDFPageProxy, type RenderTask } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { withContentVersion } from "@oncobase/wiki-content";
import { NumberInput, NumberInputControl } from "@oncobase/ui/number-input";
import { Toolbar, ToolbarButton, ToolbarGroup, ToolbarInput } from "@oncobase/ui/toolbar";
import type { WikiAuthProviders } from "@oncobase/wiki-shell";
import { PdfAccessRequest } from "./PdfAccessRequest";
import { copyTextToClipboard } from "@oncobase/wiki-shell";
import { shareableUrl } from "../share-link";
import { Search, X, ChevronUp, ChevronDown } from "lucide-react";
import { usePdfFind } from "./use-pdf-find";
import { createPdfSearchIndex } from "./pdf-search";
import { paintPdfHighlights, type NumberedPdfMatch } from "./pdf-highlights";
import "./pdf-viewer-styles";

GlobalWorkerOptions.workerSrc = workerUrl;

// The account dialog loads only when a PDF turns out to need sign-in.
const PdfViewerSignIn = lazy(() => import("./PdfViewerSignIn"));

/** Why a PDF didn't open, as far as the viewer can tell without disclosing more than the server does. */
type OpenFailure =
  | { kind: "invalid" | "checking" | "signed-in" | "unreachable" }
  | { kind: "signed-out"; authProviders: WikiAuthProviders };

async function checkAccountSession(signal: AbortSignal) {
  const response = await fetch("/api/auth/session", { credentials: "same-origin", signal });
  if (!response.ok) throw new Error("Could not check account session");
  return await response.json() as { user?: unknown; authProviders?: WikiAuthProviders };
}

type ReportContext = Record<string, string | number | boolean | null>;

/** Sends a viewer failure to the server's runtime logs; never throws. */
function reportViewerError(stage: "open" | "render", path: string, cause: unknown, page: number | undefined, context: ReportContext) {
  const error = cause instanceof Error
    ? { name: cause.name.slice(0, 120), message: cause.message.slice(0, 1000), stack: cause.stack?.slice(0, 4000) }
    : { name: "NonError", message: String(cause).slice(0, 1000) };
  const body = JSON.stringify({
    source: "pdf-viewer", stage, path, page, error,
    context: {
      pdfjs: pdfjsVersion, devicePixelRatio: window.devicePixelRatio || 1,
      viewportWidth: window.innerWidth, viewportHeight: window.innerHeight, ...context,
    },
  });
  try {
    void fetch("/api/client-errors", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body }).catch(() => undefined);
  } catch { /* reporting must never break the viewer */ }
}

function initialPage() {
  const page = Number(new URLSearchParams(window.location.hash.slice(1)).get("page"));
  return Number.isInteger(page) && page > 0 ? page : 1;
}

type PageSize = { width: number; height: number };
const PAGE_GAP = 16;
const NO_HIGHLIGHTS: NumberedPdfMatch[] = [];

/** Fit-width scale for one page, capped so small PDFs don't blow up on wide screens. */
function pageScale(size: PageSize, width: number, zoom: number) {
  return Math.min(width / size.width, 1.5) * zoom;
}

/**
 * One sheet in the scrolling stack. Its box is always laid out at full size so
 * the scrollbar and page offsets are stable; the canvas and text layer render
 * only while the sheet is near the viewport and are released when it leaves.
 */
function PdfPageView({ pdf, number, size, scale, zoom, root, onRendered, onError, matches, activeId, onReveal }: {
  pdf: PDFDocumentProxy; number: number; size: PageSize; scale: number; zoom: number;
  root: HTMLDivElement | null;
  matches: NumberedPdfMatch[];
  activeId?: number;
  onReveal: (match: number, target: HTMLElement) => void;
  onRendered: (page: number, done: boolean) => void;
  onError: (page: number, cause: unknown, context: ReportContext) => void;
}) {
  const paper = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const currentLayer = useRef<TextLayer | null>(null);
  const [paintedLayer, setPaintedLayer] = useState<TextLayer | null>(null);
  const [nearby, setNearby] = useState(false);

  useEffect(() => {
    const element = paper.current;
    if (!element || !root) return;
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), { root, rootMargin: "100% 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    const element = canvas.current;
    const textElement = text.current;
    const overlayElement = overlay.current;
    if (!nearby || !element || !textElement) return;
    let active = true;
    let renderingTask: RenderTask | undefined;
    let textLayer: TextLayer | undefined;
    let pdfPage: PDFPageProxy | undefined;
    onRendered(number, false);
    const context: ReportContext = { numPages: pdf.numPages, scale, step: "getPage" };
    void (async () => {
      pdfPage = await pdf.getPage(number);
      if (!active) return;
      const viewport = pdfPage.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      element.width = Math.floor(viewport.width * ratio);
      element.height = Math.floor(viewport.height * ratio);
      Object.assign(context, { ratio, canvasWidth: element.width, canvasHeight: element.height, step: "render" });
      paper.current?.style.setProperty("--scale-factor", String(scale));
      paper.current?.style.setProperty("--total-scale-factor", String(scale * pdfPage.userUnit));
      textElement.replaceChildren();
      renderingTask = pdfPage.render({ canvas: element, viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      await renderingTask.promise;
      if (!active) return;
      context.step = "textLayer";
      const content = await pdfPage.getTextContent({ disableNormalization: true });
      if (!active) return;
      textLayer = new TextLayer({ textContentSource: content, container: textElement, viewport });
      await textLayer.render();
      if (active) {
        currentLayer.current = textLayer;
        setPaintedLayer(textLayer);
        onRendered(number, true);
      }
    })().catch((cause: unknown) => {
      if (active && !(cause instanceof Error && cause.name === "RenderingCancelledException")) onError(number, cause, context);
    });
    return () => {
      active = false;
      renderingTask?.cancel();
      textLayer?.cancel();
      currentLayer.current = null;
      overlayElement?.replaceChildren();
    };
  }, [nearby, number, onError, onRendered, pdf, scale]);

  // Free the bitmap once the sheet scrolls well out of view.
  useEffect(() => {
    if (nearby) return;
    if (canvas.current) { canvas.current.width = 0; canvas.current.height = 0; }
    text.current?.replaceChildren();
  }, [nearby]);

  useLayoutEffect(() => {
    if (!paintedLayer || paintedLayer !== currentLayer.current || !overlay.current || !nearby) return;
    paintPdfHighlights(paintedLayer, overlay.current, matches, activeId);
    if (activeId === undefined) return;
    const mark = paper.current?.querySelector<HTMLElement>(".pdf-find-highlight[data-active]");
    if (mark) onReveal(activeId, mark);
  }, [activeId, matches, nearby, onReveal, paintedLayer]);

  // The paper follows the content width immediately. Canvas rendering can
  // then catch up without a second change to the paper's outer dimensions.
  const width = `calc(min(max(160px, 100cqw - 32px), ${size.width * 1.5}px) * ${zoom})`;
  return <div ref={paper} className="pdf-viewer-paper" data-page={number} style={{ width, aspectRatio: size.width / size.height }}>
    <canvas ref={canvas} role="img" aria-label={`Page ${number} of ${pdf.numPages}`} />
    <div ref={text} className="textLayer" />
    <div ref={overlay} className="pdf-find-ocr" aria-hidden="true" />
  </div>;
}

const THUMBNAIL_WIDTH = 104;

/** A small, text-free render of one page for the thumbnail rail. Draws only while near view. */
function PdfThumbnail({ pdf, number, size, root }: {
  pdf: PDFDocumentProxy; number: number; size: PageSize; root: HTMLElement | null;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [nearby, setNearby] = useState(false);
  const scale = THUMBNAIL_WIDTH / size.width;
  const width = THUMBNAIL_WIDTH;
  const height = size.height * scale;

  useEffect(() => {
    const element = canvas.current;
    if (!element || !root) return;
    const observer = new IntersectionObserver(([entry]) => setNearby(entry.isIntersecting), { root, rootMargin: "100% 0px" });
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    if (!nearby) { element.width = 0; element.height = 0; return; }
    let active = true;
    let renderingTask: RenderTask | undefined;
    void (async () => {
      const pdfPage = await pdf.getPage(number);
      if (!active) return;
      const viewport = pdfPage.getViewport({ scale });
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      element.width = Math.floor(viewport.width * ratio);
      element.height = Math.floor(viewport.height * ratio);
      renderingTask = pdfPage.render({ canvas: element, viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] });
      await renderingTask.promise;
    })().catch(() => { /* a blank thumbnail is fine; the main page reports render failures */ });
    return () => { active = false; renderingTask?.cancel(); };
  }, [nearby, number, pdf, scale]);

  return <canvas ref={canvas} aria-hidden="true" style={{ width, height }} />;
}

function PdfDocument({ path, version }: { path: string; version: string | null }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [searchIndex, setSearchIndex] = useState<ReturnType<typeof createPdfSearchIndex> | null>(null);
  const [page, setPage] = useState(initialPage);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [pageInput, setPageInput] = useState<number | null>(page);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(Math.max(240, window.innerWidth - 32));
  const [error, setError] = useState("");
  const [failure, setFailure] = useState<OpenFailure | null>(null);
  // Bumped after an account sign-in, to open the PDF again with the new session.
  const [attempt, setAttempt] = useState(0);
  const [sizes, setSizes] = useState<PageSize[]>([]);
  const [rendered, setRendered] = useState<ReadonlySet<number>>(() => new Set());
  // State, not a ref: each sheet's IntersectionObserver needs it as its root.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  // The page in view and how far into it the reader has scrolled, so a resize or
  // zoom keeps the same spot instead of jumping. Null means "top of `page`".
  const anchor = useRef<{ page: number; fraction: number } | null>(null);
  const currentPage = useRef(page);
  const [showThumbnails, setShowThumbnails] = useState(() => window.matchMedia("(min-width: 700px)").matches);
  const [rail, setRail] = useState<HTMLElement | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findValue, setFindValue] = useState("");
  const [findOnlyPage, setFindOnlyPage] = useState(false);
  const [selectedMatch, setSelectedMatch] = useState(0);
  const findInput = useRef<HTMLInputElement>(null);
  const findBar = useRef<HTMLElement>(null);
  const findButton = useRef<HTMLButtonElement>(null);
  const pendingReveal = useRef<number | null>(null);
  const matchScrollTop = useRef<number | null>(null);
  const [searchStartPage, setSearchStartPage] = useState(page);
  const { matches, pending, failed } = usePdfFind(searchIndex, pdf?.numPages ?? 0, findOpen ? findValue : "", findOnlyPage ? page : null);
  const { matchesByPage, orderedMatches } = useMemo(() => {
    const first = matches.findIndex(match => match.page >= searchStartPage);
    const ordered = first > 0 ? [...matches.slice(first), ...matches.slice(0, first)] : matches;
    const matchesByPage = new Map<number, NumberedPdfMatch[]>();
    const orderedMatches = ordered.map((match, id) => {
      const numbered = { ...match, id };
      const group = matchesByPage.get(match.page);
      if (group) group.push(numbered);
      else matchesByPage.set(match.page, [numbered]);
      return numbered;
    });
    return { matchesByPage, orderedMatches };
  }, [matches, searchStartPage]);
  const nextMatch = orderedMatches[selectedMatch] ?? orderedMatches[0];

  const name = path.split("/").at(-1) ?? "PDF";
  // P11: a link from a page carries the manifest's hash through the redirect,
  // so the bytes PDF.js fetches cache immutably and refresh when they change.
  const fileUrl = withContentVersion(`/api/file?path=${encodeURIComponent(path)}`, version);

  useEffect(() => {
    document.title = `${name} — PDF Viewer`;
    const task = getDocument({
      url: fileUrl,
      withCredentials: true,
      cMapUrl: "/pdf-assets/cmaps/", cMapPacked: true,
      standardFontDataUrl: "/pdf-assets/standard_fonts/",
      wasmUrl: "/pdf-assets/wasm/",
      iccUrl: "/pdf-assets/iccs/",
    });
    let active = true;
    const sessionCheck = new AbortController();
    void task.promise.then(async document => {
      // Every sheet keeps its full size in the scroll flow before it renders.
      const pageSizes = await Promise.all(Array.from({ length: document.numPages }, async (_, index) => {
        const { width, height } = (await document.getPage(index + 1)).getViewport({ scale: 1 });
        return { width, height };
      }));
      if (!active) return;
      const start = Math.min(currentPage.current, document.numPages);
      currentPage.current = start;
      setSizes(pageSizes);
      setPdf(document);
      setSearchIndex(() => createPdfSearchIndex(document, sessionCheck.signal));
      setPage(start);
      setPageInput(start);
    }).catch((cause: unknown) => {
      if (!active) return;
      reportViewerError("open", path, cause, undefined, {});
      if (cause instanceof Error && cause.name === "InvalidPDFException") {
        setFailure({ kind: "invalid" });
        setError("The stored file is not a valid PDF. Download the original or check its source page for a replacement.");
        return;
      }
      if (!(cause instanceof ResponseException) || ![401, 403, 404].includes(cause.status)) {
        setFailure({ kind: "unreachable" });
        setError("This PDF could not be opened. Reload the page to try again.");
        return;
      }
      // A restricted file and a missing file return the same response.
      setFailure({ kind: "checking" });
      setError("Checking your sign-in…");
      void checkAccountSession(sessionCheck.signal).then(({ user, authProviders }) => {
        if (!active) return;
        setFailure(user ? { kind: "signed-in" } : { kind: "signed-out", authProviders: authProviders ?? { password: true } });
        setError(user
          ? "Your account doesn’t have access to this PDF. A site admin can review your request."
          : "Sign in with your wiki account to open a restricted PDF.");
      }).catch(() => {
        if (!active) return;
        setFailure({ kind: "unreachable" });
        setError("Your account session could not be checked. Reload the page to try again.");
      });
    });
    return () => {
      active = false;
      sessionCheck.abort();
      void task.destroy();
    };
  }, [attempt, fileUrl, name, path]);

  useEffect(() => {
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(160, entry.contentRect.width - 32)));
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);

  // Open at the requested page, and keep the reading spot when sheets resize.
  useLayoutEffect(() => {
    if (!container || !sizes.length) return;
    const target = anchor.current ?? { page: currentPage.current, fraction: 0 };
    const sheet = container.querySelector<HTMLElement>(`[data-page="${target.page}"]`);
    if (sheet) container.scrollTop = anchor.current ? sheet.offsetTop + target.fraction * sheet.offsetHeight : sheet.offsetTop - PAGE_GAP;
  }, [container, sizes, width, zoom]);

  const markRendered = useCallback((number: number, done: boolean) => setRendered(previous => {
    if (previous.has(number) === done) return previous;
    const next = new Set(previous);
    if (done) next.add(number); else next.delete(number);
    return next;
  }), []);

  const reportPageError = useCallback((number: number, cause: unknown, context: ReportContext) => {
    reportViewerError("render", path, cause, number, context);
    setError("This page could not be rendered. You can still download the original PDF.");
  }, [path]);

  // Keep the current page's thumbnail visible as the reader scrolls.
  useEffect(() => {
    const button = rail?.querySelector<HTMLElement>(`[data-thumbnail="${page}"]`);
    if (!rail || !button || !showThumbnails) return;
    const top = button.offsetTop;
    if (top < rail.scrollTop || top + button.offsetHeight > rail.scrollTop + rail.clientHeight) {
      rail.scrollTop = top - (rail.clientHeight - button.offsetHeight) / 2;
    }
  }, [page, rail, showThumbnails, sizes]);

  const showPage = useCallback((next: number) => {
    if (next === currentPage.current) return;
    currentPage.current = next;
    setPage(next);
    setPageInput(next);
    window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}#page=${next}`);
  }, []);

  // The current page is the last one whose top has passed 40% of the viewport,
  // or the final page once the reader reaches the bottom.
  function syncPageFromScroll() {
    if (!container || !pdf) return;
    if (matchScrollTop.current === container.scrollTop) return;
    matchScrollTop.current = null;
    const threshold = container.scrollTop + container.clientHeight * 0.4;
    let active: HTMLElement | null = null;
    for (const sheet of container.querySelectorAll<HTMLElement>(".pdf-viewer-paper")) {
      if (!active || sheet.offsetTop <= threshold) active = sheet; else break;
    }
    if (!active) return;
    if (container.scrollTop > 0 && container.scrollTop + container.clientHeight >= container.scrollHeight - 2) {
      active = container.querySelector<HTMLElement>(`[data-page="${pdf.numPages}"]`) ?? active;
    }
    const number = Number(active.dataset.page);
    anchor.current = { page: number, fraction: (container.scrollTop - active.offsetTop) / active.offsetHeight };
    showPage(number);
  }

  // After an account sign-in, open the PDF again with the new session.
  function reopen() {
    setError("");
    setFailure(null);
    setAttempt(value => value + 1);
  }

  function goToPage(value: number | null) {
    if (!pdf) return;
    matchScrollTop.current = null;
    pendingReveal.current = null;
    const next = Math.min(pdf.numPages, Math.max(1, Math.trunc(value ?? page) || 1));
    setPageInput(next);
    showPage(next);
    anchor.current = null;
    const sheet = container?.querySelector<HTMLElement>(`[data-page="${next}"]`);
    if (container && sheet) container.scrollTop = sheet.offsetTop - PAGE_GAP;
  }

  const revealMatch = useCallback((id: number, target: HTMLElement) => {
    if (!container || pendingReveal.current !== id) return;
    const sheet = target.closest<HTMLElement>(".pdf-viewer-paper");
    if (!sheet) return;
    const frame = container.getBoundingClientRect();
    const hit = target.getBoundingClientRect();
    const next = Number(sheet.dataset.page);
    pendingReveal.current = null;
    container.scrollTop = Math.max(sheet.offsetTop - PAGE_GAP,
      container.scrollTop + hit.top + hit.height / 2 - frame.top - container.clientHeight / 2);
    if (hit.left < frame.left || hit.right > frame.left + container.clientWidth) {
      container.scrollLeft += hit.left + hit.width / 2 - frame.left - container.clientWidth / 2;
    }
    matchScrollTop.current = container.scrollTop;
    anchor.current = { page: next, fraction: (container.scrollTop - sheet.offsetTop) / sheet.offsetHeight };
    showPage(next);
  }, [container, showPage]);

  // A match can be on a virtualized sheet. Scroll to it first to start rendering,
  // then center the glyphs once the text layer and its marks exist.
  useLayoutEffect(() => {
    if (!container || !nextMatch) {
      pendingReveal.current = null;
      return;
    }
    pendingReveal.current = nextMatch.id;
    const sheet = container.querySelector<HTMLElement>(`[data-page="${nextMatch.page}"]`);
    const mark = sheet?.querySelector<HTMLElement>(`[data-match="${nextMatch.id}"][data-active]`);
    if (mark) revealMatch(nextMatch.id, mark);
    else if (sheet) {
      container.scrollTop = sheet.offsetTop - PAGE_GAP;
      matchScrollTop.current = container.scrollTop;
    }
  }, [container, nextMatch, revealMatch]);

  const closeFind = useCallback(() => {
    setFindOpen(false);
    findButton.current?.focus();
  }, []);

  useEffect(() => {
    if (findOpen) {
      findInput.current?.focus();
      findInput.current?.select();
    }
  }, [findOpen]);

  useEffect(() => {
    if (!pdf || error) return;
    const handleFindShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setFindOpen(true);
        findInput.current?.focus();
        findInput.current?.select();
      } else if (event.key === "Escape" && findOpen && event.target instanceof Node && findBar.current?.contains(event.target)) {
        event.preventDefault();
        closeFind();
      }
    };
    window.addEventListener("keydown", handleFindShortcut);
    return () => window.removeEventListener("keydown", handleFindShortcut);
  }, [closeFind, error, findOpen, pdf]);

  function moveMatch(direction: number) {
    if (orderedMatches.length) setSelectedMatch((nextMatch!.id + direction + orderedMatches.length) % orderedMatches.length);
  }

  const copyLink = async () => {
    try {
      await copyTextToClipboard(shareableUrl(window.location.href));
      setCopyState("copied");
    } catch (error) {
      console.warn("[pdf-viewer] copy link failed", error);
      setCopyState("failed");
    }
    window.setTimeout(() => setCopyState("idle"), 2000);
  };

  return <main className="pdf-viewer" aria-label="PDF viewer">
    <header className="pdf-viewer-header">
      <a className="pdf-viewer-back" href="/">← Wiki</a>
      <h1 title={path}>{name}</h1>
      <button type="button" className="pdf-viewer-download pdf-viewer-copy-link" onClick={copyLink}
        aria-live="polite">{copyState === "copied" ? "Copied" : copyState === "failed" ? "Copy failed" : "Copy link"}</button>
      {failure && failure.kind !== "invalid"
        ? <button type="button" className="pdf-viewer-download" disabled
          title={failure.kind === "signed-out" ? "Sign in to download" : "Download unavailable"}>Download</button>
        : <a className="pdf-viewer-download" href={`${fileUrl}&download=1`} download={name}>Download</a>}
    </header>
    <Toolbar className="pdf-viewer-toolbar" aria-label="PDF controls">
      <ToolbarGroup className="pdf-viewer-view-controls" aria-label="View">
        <ToolbarButton aria-label="Page thumbnails" aria-pressed={showThumbnails} aria-controls="pdf-thumbnails" disabled={!pdf}
          onClick={() => setShowThumbnails(value => !value)}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect width="18" height="18" x="3" y="3" rx="2" /><path d="M9 3v18" /></svg></ToolbarButton>
        <ToolbarButton ref={findButton} aria-label="Find in PDF" aria-expanded={findOpen} aria-controls="pdf-find"
          aria-keyshortcuts="Control+F Meta+F" disabled={!pdf || Boolean(error)}
          onClick={() => { if (findOpen) closeFind(); else setFindOpen(true); }}><Search size={18} aria-hidden="true" /></ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup className="pdf-viewer-page-controls" aria-label="Page">
        <ToolbarButton aria-label="Previous page" disabled={!pdf || page <= 1} onClick={() => goToPage(page - 1)}>←</ToolbarButton>
        <NumberInput className="pdf-viewer-page-field" value={pageInput} min={1} max={pdf?.numPages ?? 1}
          format={{ useGrouping: false }} disabled={!pdf} onValueChange={setPageInput} onValueCommit={goToPage}>
          <label htmlFor="pdf-page">Page</label>
          <ToolbarInput render={<NumberInputControl id="pdf-page" aria-label="Page number" />} />
          <span className="pdf-viewer-page-count">of {pdf?.numPages ?? "…"}</span>
        </NumberInput>
        <ToolbarButton aria-label="Next page" disabled={!pdf || page >= pdf.numPages} onClick={() => goToPage(page + 1)}>→</ToolbarButton>
      </ToolbarGroup>
      <ToolbarGroup className="pdf-viewer-zoom-controls" aria-label="Zoom">
        <ToolbarButton aria-label="Zoom out" disabled={!pdf || zoom <= 0.5} onClick={() => setZoom(value => Math.max(0.5, value - 0.25))}>−</ToolbarButton>
        <ToolbarButton className="pdf-viewer-fit" disabled={!pdf} onClick={() => setZoom(1)} aria-label="Fit page width">{zoom === 1 ? "Fit width" : `${Math.round(zoom * 100)}%`}</ToolbarButton>
        <ToolbarButton aria-label="Zoom in" disabled={!pdf || zoom >= 3} onClick={() => setZoom(value => Math.min(3, value + 0.25))}>+</ToolbarButton>
      </ToolbarGroup>
    </Toolbar>
    <search ref={findBar} id="pdf-find" className="pdf-find" aria-label="Find in PDF" hidden={!findOpen || Boolean(error)}>
      <input ref={findInput} type="search" aria-label="Search PDF text" placeholder="Find text" value={findValue}
        onChange={event => { setSearchStartPage(page); setSelectedMatch(0); setFindValue(event.target.value); }}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) { event.preventDefault(); moveMatch(event.shiftKey ? -1 : 1); }
        }} />
      <select aria-label="Search scope" value={findOnlyPage ? "page" : "document"}
        onChange={event => { setSearchStartPage(page); setSelectedMatch(0); setFindOnlyPage(event.target.value === "page"); }}>
        <option value="document">All pages</option>
        <option value="page">This page</option>
      </select>
      <span className="pdf-find-count" role="status">{pending ? "Searching…" : nextMatch
        ? `${nextMatch.id + 1} of ${orderedMatches.length}` : failed > 0 && failed === (findOnlyPage ? 1 : pdf?.numPages) ? "Search unavailable" : findValue.trim() ? "No matches" : ""}</span>
      <div className="pdf-find-navigation">
        <button type="button" aria-label="Previous match" disabled={!nextMatch} onClick={() => moveMatch(-1)}><ChevronUp size={18} aria-hidden="true" /></button>
        <button type="button" aria-label="Next match" disabled={!nextMatch} onClick={() => moveMatch(1)}><ChevronDown size={18} aria-hidden="true" /></button>
        <button type="button" aria-label="Close find" onClick={closeFind}><X size={18} aria-hidden="true" /></button>
      </div>
      {failed > 0 ? <p className="pdf-find-warning" role="status">{failed === 1 ? "1 page could not be searched." : `${failed} pages could not be searched.`}</p> : null}
    </search>
    <div className="pdf-viewer-body">
    {!error ? <nav ref={setRail} id="pdf-thumbnails" className="pdf-viewer-thumbnails" aria-label="Page thumbnails" aria-busy={!pdf}
      hidden={!showThumbnails}>
      {pdf ? sizes.map((size, index) => <button key={index} type="button" data-thumbnail={index + 1} aria-label={`Go to page ${index + 1}`}
        aria-current={page === index + 1 ? "page" : undefined} onClick={() => goToPage(index + 1)}>
        <PdfThumbnail pdf={pdf} number={index + 1} size={size} root={rail} />
        <span aria-hidden="true">{index + 1}</span>
      </button>) : null}
    </nav> : null}
    <div className="pdf-viewer-content" ref={setContainer} tabIndex={0} aria-label="PDF pages" onScroll={syncPageFromScroll}>
      {error ? <div className="pdf-viewer-message" role={failure?.kind === "checking" ? "status" : "alert"} data-pdf-viewer-failure={failure?.kind}>
        {failure?.kind === "signed-out" ? <h2>Sign in to open this PDF</h2> : null}
        {failure?.kind === "signed-in" ? <h2>PDF access required</h2> : null}
        <p>{error}</p>
        <div className="pdf-viewer-actions">
          {failure?.kind === "signed-out"
            ? <Suspense fallback={null}><PdfViewerSignIn authProviders={failure.authProviders} onSignedIn={reopen} /></Suspense>
            : null}
          {failure?.kind === "signed-in" ? <PdfAccessRequest path={path} /> : null}
          {failure?.kind === "checking"
            ? null
            : <a href={`/${path.replace(/\.pdf$/i, "")}`}>Source page</a>}
          <a href="/">Back to the wiki</a>
        </div>
      </div> : null}
      {!error && !pdf ? <p className="pdf-viewer-message" role="status">Opening PDF…</p> : null}
      <div className="pdf-viewer-pages" hidden={!pdf || Boolean(error)} aria-busy={pdf ? !rendered.has(page) : undefined}>
        {pdf ? sizes.map((size, index) => <PdfPageView key={index} pdf={pdf} number={index + 1} size={size}
          scale={pageScale(size, width, zoom)} zoom={zoom} root={container} onRendered={markRendered} onError={reportPageError}
          matches={matchesByPage.get(index + 1) ?? NO_HIGHLIGHTS} activeId={nextMatch?.page === index + 1 ? nextMatch.id : undefined}
          onReveal={revealMatch} />) : null}
      </div>
    </div>
    </div>
    <span className="pdf-viewer-status" role="status" aria-live="polite">{pdf && !error ? `Page ${page} of ${pdf.numPages}${rendered.has(page) ? "" : ", rendering…"}` : ""}</span>
  </main>;
}

export function PdfViewerPage() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const path = params.get("path");
  const version = params.get("v");
  if (!path || !/\.pdf$/i.test(path) || path.startsWith("/") || path.includes("\\") || path.includes("\0") || path.split("/").some(part => part === ".." || part === ".")) {
    return <main className="pdf-viewer-message"><h1>Choose a PDF</h1><p>Open a PDF from the wiki file tree or a source page.</p><a href="/">Back to wiki</a></main>;
  }
  return <PdfDocument key={`${path}\0${version ?? ""}`} path={path} version={version && /^[\w-]{1,128}$/.test(version) ? version : null} />;
}
