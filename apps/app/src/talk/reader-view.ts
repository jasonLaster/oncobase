import { isTalkRoute } from "../shell/document-routes";

export type ReaderView = {
  url: string;
  selectedText: string | null;
  scroll: { x: number; y: number; percent: number };
};

export type ReaderViewPicture = { view: ReaderView; screenshot: string | null };

const READER_SURFACE = [
  'article[data-test-id="document-article"]:not([aria-busy="true"]):not([data-reader-unavailable])',
  'article[data-test-id="cellularity-page"]',
  'article[data-test-id="single-cell-page"]',
].join(", ");
const PRIVATE_CONTENT = 'dialog, [role="dialog"], [role="alertdialog"], input, textarea, [contenteditable], [data-talk-private]';
const SINGLE_CELL_PARAMS = ["lib", "color", "group", "gene", "counts"];

function readerUrl(url: URL, surface: HTMLElement | null) {
  const safe = new URL(url.origin);
  safe.pathname = url.pathname;
  const params = url.pathname === "/tools/single-cell" ? SINGLE_CELL_PARAMS : ["version"];
  for (const key of params) {
    const value = url.searchParams.get(key);
    if (value && /^[a-z0-9_.-]{1,64}$/i.test(value)) safe.searchParams.set(key, value);
  }

  // Only share an in-page destination. A raw fragment can contain credentials
  // or browser text-highlight data.
  if (surface && url.hash.length <= 240) {
    try {
      const anchor = document.getElementById(decodeURIComponent(url.hash.slice(1)));
      if (anchor && surface.contains(anchor)) safe.hash = url.hash;
    } catch { /* Malformed fragment. */ }
  }
  return safe.href.slice(0, 2_048);
}

function textSelection(surface: HTMLElement | null) {
  const selection = document.getSelection();
  if (!surface || !selection || selection.isCollapsed || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  const parent = range.commonAncestorContainer;
  const element = parent instanceof Element ? parent : parent.parentElement;
  if (!element || !surface.contains(element) || element.closest(PRIVATE_CONTENT)) return null;
  if ([...element.querySelectorAll(PRIVATE_CONTENT)].some(node => range.intersectsNode(node))) return null;

  const text = range.toString().trim();
  return text.length > 4_000 ? text.slice(0, 4_000) + " …" : text || null;
}

function currentView() {
  const url = new URL(window.location.href);
  const main = document.getElementById("main-content");
  const surface = isTalkRoute(url.pathname) ? main?.querySelector<HTMLElement>(READER_SURFACE) ?? null : null;
  const scroller = main && main.scrollHeight > main.clientHeight ? main : document.scrollingElement;
  const maxScroll = Math.max(0, (scroller?.scrollHeight ?? 0) - (scroller?.clientHeight ?? 0));
  const y = Math.max(0, Math.round(scroller?.scrollTop ?? 0));

  const view: ReaderView = {
    url: readerUrl(url, surface),
    selectedText: textSelection(surface),
    scroll: {
      x: Math.round(scroller?.scrollLeft ?? 0),
      y,
      percent: maxScroll ? Math.min(100, Math.round(100 * y / maxScroll)) : 0,
    },
  };
  return { view, main, surface, href: url.href };
}

export function readReaderView() {
  return currentView().view;
}

export async function captureReaderView(maxMessageSize: number, signal: AbortSignal): Promise<ReaderViewPicture> {
  const { view, main, surface, href } = currentView();
  const maxImageLength = Math.min(56 * 1024, maxMessageSize - 1_024);
  if (!surface || !main || maxImageLength < 1_024 || signal.aborted) return { view, screenshot: null };

  const deadline = AbortSignal.any([signal, AbortSignal.timeout(2_500)]);
  const render = import("./reader-screenshot").then(({ captureVisibleReader }) =>
    deadline.aborted ? null : captureVisibleReader(surface, main, maxImageLength, deadline),
  ).catch(() => null);
  const screenshot = await Promise.race([
    render,
    new Promise<null>(resolve => deadline.addEventListener("abort", () => resolve(null), { once: true })),
  ]);

  const latest = currentView();
  const sameView = latest.href === href && latest.surface === surface
    && latest.view.scroll.y === view.scroll.y && latest.view.scroll.x === view.scroll.x;
  return { view: latest.view, screenshot: sameView && !signal.aborted ? screenshot : null };
}
