import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, ChevronDown, FileText, Maximize2, X } from "lucide-react";
import { updateClientRouteMetadata } from "../document-title";
import { adoptStyles } from "../lazy-styles";
import { claimsDocsRouteMetadata } from "../marketing-route-metadata";
import { claimsDocPath, claimsDocs, claimsDocsPin, type ClaimsDocSlug } from "../claims-docs-routes";
import { OncobaseBrand } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { ClaimsSectionNav } from "./ClaimsSectionNav";
import "./marketing-styles";
import claimsStyles from "./claims.css?inline";
import styles from "./claims-docs.css?inline";

adoptStyles("claims", claimsStyles);
adoptStyles("claims-docs", styles);

const ClaimsArchitectureDoc = lazy(() => import("./ClaimsArchitecturePage"));
const ClaimsKernelVisual = lazy(() =>
  import("./ClaimsArchitecturePage").then((m) => ({ default: m.KernelArchitectureSection })),
);
const ClaimsCompilerVisual = lazy(() =>
  import("./ClaimsArchitecturePage").then((m) => ({ default: m.CompilerArchitectureSection })),
);

const repo = "https://github.com/jasonLaster/OnCo";

type DiagramModalData = {
  title: string;
  lightSrc: string;
  darkSrc: string;
  alt: string;
  width: number;
  height: number;
  legend: { tone: string; label: string }[];
  trigger: HTMLElement | null;
};

type DocSection = { id: string; label: string };

const ZOOM_LEVELS = ["fit", "100", "150", "200"] as const;
type ZoomLevel = (typeof ZOOM_LEVELS)[number];

const SCROLL_SPY_OFFSET = 148;

function useActiveSection(sections: DocSection[]) {
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    if (sections.length === 0) return;
    let raf = 0;

    const compute = () => {
      raf = 0;
      const headings = sections
        .map((s) => document.getElementById(s.id))
        .filter((el): el is HTMLElement => el !== null);
      if (headings.length === 0) return;

      const atBottom =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 24;
      let next = headings[0].id;
      if (atBottom) {
        next = headings[headings.length - 1].id;
      } else {
        for (const h of headings) {
          if (h.getBoundingClientRect().top <= SCROLL_SPY_OFFSET) next = h.id;
          else break;
        }
      }
      setActiveId((prev) => (prev === next ? prev : next));
    };

    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(compute);
    };

    compute();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    window.addEventListener("hashchange", schedule);
    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
    };
  }, [sections]);

  const active = sections.some((s) => s.id === activeId) ? activeId : (sections[0]?.id ?? null);
  return [active, setActiveId] as const;
}

/** /claims/docs and /claims/docs/<slug>: OnCo's technical docs, rendered at build time by scripts/build-claims-docs.mjs. */
export default function ClaimsDocsPage() {
  const slug = location.pathname.replace(/\/$/, "").split("/claims/docs/")[1] as ClaimsDocSlug | undefined;
  const doc = claimsDocs.find(d => d.slug === slug);
  const [sections, setSections] = useState<DocSection[]>([]);
  const [activeSection, setActiveSection] = useActiveSection(sections);
  const handleSections = useCallback((next: DocSection[]) => {
    setSections((prev) =>
      prev.length === next.length && prev.every((s, i) => s.id === next[i].id && s.label === next[i].label)
        ? prev
        : next,
    );
  }, []);
  useEffect(() => { updateClientRouteMetadata(claimsDocsRouteMetadata(doc?.slug)); }, [doc?.slug]);
  // On a phone the doc list is a sideways strip: start it at the current doc.
  const side = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const list = side.current, link = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!list || !link || list.scrollWidth <= list.clientWidth) return;
    const box = list.getBoundingClientRect(), tab = link.getBoundingClientRect();
    if (tab.left >= box.left && tab.right <= box.right) return;
    list.scrollLeft += tab.left - box.left - (box.width - tab.width) / 2;
  }, [doc?.slug]);
  return (
    <div className="landing-page ft-page ce-page cd-page">
      <div className="ft-root">
        <a className="lp-skip-link" href="#docs-main">Skip to content</a>
        <PublicHeader current="claims" />
        <ClaimsSectionNav current="/claims/docs" />
        <main id="docs-main" className="lp-container cd-layout">
          <nav className="cd-side" aria-label="Claims engine docs" ref={side}>
            <a href="/claims/docs" aria-current={doc ? undefined : "page"}>All docs</a>
            {claimsDocs.map(d => (
              <Fragment key={d.slug}>
                <a href={claimsDocPath(d.slug)} aria-current={d === doc ? "page" : undefined}>{d.title}</a>
                {d === doc && sections.length > 0 && (
                  <ol className="cd-side-toc" aria-label={`${d.title} sections`}>
                    {sections.map(s => (
                      <li key={s.id}>
                        <a
                          href={`#${s.id}`}
                          aria-current={activeSection === s.id ? "location" : undefined}
                          onClick={() => setActiveSection(s.id)}
                        >
                          {s.label}
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </Fragment>
            ))}
          </nav>
          {doc ? (
            <Doc
              key={doc.slug}
              doc={doc}
              sections={sections}
              activeSection={activeSection}
              onSelectSection={setActiveSection}
              onSectionsChange={handleSections}
            />
          ) : (
            <Index />
          )}
        </main>
        <footer className="lp-footer-shell">
          <div className="ft-footer lp-container">
            <div className="ft-footer-row">
              <a className="lp-brand" href="/" aria-label="Oncobase home"><OncobaseBrand /></a>
              <nav aria-label="Footer">
                <a href={doc ? `/claims-docs-${doc.slug}.md` : "/claims-docs.md"}>For agents</a>
                <a href={`${repo}/tree/${claimsDocsPin.commit}/docs`} target="_blank" rel="noopener noreferrer"><BookOpen size={15} /> All OnCo docs</a>
              </nav>
            </div>
            <Pin source={doc?.source} />
            <p className="ft-footer-credit">
              Discuss treatment decisions with your care team.
            </p>
          </div>
        </footer>
      </div>
    </div>
  );
}

function Pin({ source }: { source?: string }) {
  return (
    <p className="cd-pin">
      Pinned to OnCo <a href={`${repo}/tree/${claimsDocsPin.commit}`} target="_blank" rel="noopener noreferrer"><code>{claimsDocsPin.commit}</code></a>,
      {" "}with counts measured at <code>{claimsDocsPin.measuredAt}</code>.
      {source && <> Source: <a href={`${repo}/blob/${claimsDocsPin.commit}/${source}`} target="_blank" rel="noopener noreferrer"><code>{source}</code><ArrowUpRight size={13} aria-hidden="true" /></a></>}
    </p>
  );
}

function Index() {
  return (
    <article className="cd-article" aria-labelledby="docs-title">
      <p className="ft-kicker"><FileText size={16} /> Claims engine docs</p>
      <h1 id="docs-title">How OnCo is built.</h1>
      <p className="cd-lede">
        The technical documentation behind the Claims engine: how papers become results, how results become claims,
        how a program grades them and how decision aids are compiled from them. Every count names the command that produced it.
      </p>
      <ol className="cd-index">
        {claimsDocs.map(d => (
          <li key={d.slug}>
            <a href={claimsDocPath(d.slug)}>{d.title}</a>
            <p>{d.summary}</p>
            <span><code>{d.source}</code> · <a href={`/claims-docs-${d.slug}.md`}>Markdown</a></span>
          </li>
        ))}
      </ol>
    </article>
  );
}

function DiagramModal({ diagram, onClose }: { diagram: DiagramModalData; onClose: () => void }) {
  const [zoom, setZoom] = useState<ZoomLevel>("fit");
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    if (stageRef.current) stageRef.current.tabIndex = 0;
    closeBtn.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };
    const onBackdropClick = (e: MouseEvent) => {
      if (e.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        onClose();
      }
    };
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("click", onBackdropClick);
    return () => {
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("click", onBackdropClick);
      if (dialog.open) dialog.close();
      document.body.style.overflow = prevOverflow;
      diagram.trigger?.focus();
    };
  }, [diagram.trigger, onClose]);

  const imgStyle = zoom === "fit"
    ? undefined
    : { width: `${Math.round((diagram.width * Number(zoom)) / 100)}px`, maxWidth: "none" as const };

  return (
    <dialog ref={dialogRef} className="cd-modal" aria-labelledby="cd-modal-title">
      <div className="cd-modal-head">
        <div className="cd-modal-heading">
          <Maximize2 size={15} aria-hidden="true" />
          <h2 id="cd-modal-title">{diagram.title} — full-size diagram</h2>
        </div>
        <div className="cd-modal-controls">
          <div className="cd-modal-zoom" role="group" aria-label="Diagram zoom">
            {ZOOM_LEVELS.map((level) => (
              <button
                key={level}
                type="button"
                aria-pressed={zoom === level}
                onClick={() => setZoom(level)}
              >
                {level === "fit" ? "Fit" : `${level}%`}
              </button>
            ))}
          </div>
          <a className="cd-modal-raw cd-light" href={diagram.lightSrc} target="_blank" rel="noopener noreferrer">
            Raw SVG <ArrowUpRight size={13} aria-hidden="true" />
          </a>
          <a className="cd-modal-raw cd-dark" href={diagram.darkSrc} target="_blank" rel="noopener noreferrer">
            Raw SVG <ArrowUpRight size={13} aria-hidden="true" />
          </a>
          <button
            ref={closeBtn}
            type="button"
            className="cd-modal-close"
            aria-label="Close full-size diagram"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        ref={stageRef}
        className="cd-modal-stage"
        data-zoom={zoom}
        role="region"
        aria-label={`${diagram.title} diagram canvas`}
      >
        <img
          className="cd-light"
          src={diagram.lightSrc}
          alt={diagram.alt}
          width={diagram.width}
          height={diagram.height}
          style={imgStyle}
        />
        <img
          className="cd-dark"
          src={diagram.darkSrc}
          alt={diagram.alt}
          width={diagram.width}
          height={diagram.height}
          style={imgStyle}
        />
      </div>
      {diagram.legend.length > 0 && (
        <div className="cd-modal-foot">
          <ul className="cd-diagram-legend" aria-label="Diagram color key">
            {diagram.legend.map((item) => (
              <li key={item.label} data-tone={item.tone}>
                <i aria-hidden="true" />
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      )}
    </dialog>
  );
}

function Doc({
  doc,
  sections,
  activeSection,
  onSelectSection,
  onSectionsChange,
}: {
  doc: (typeof claimsDocs)[number];
  sections: DocSection[];
  activeSection: string | null;
  onSelectSection: (id: string) => void;
  onSectionsChange: (sections: DocSection[]) => void;
}) {
  const isArchitecture = doc.slug === "architecture";
  const isKernel = doc.slug === "kernel";
  const isCompiler = doc.slug === "compiler";
  const [html, setHtml] = useState<string | null>(isArchitecture ? "" : null);
  const [failed, setFailed] = useState(false);
  const [modal, setModal] = useState<DiagramModalData | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (isArchitecture) return;
    const controller = new AbortController();
    fetch(`/claims-docs/${doc.slug}.html`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error(String(response.status)); return response.text(); })
      .then(setHtml)
      .catch(error => { if (!controller.signal.aborted) { console.error(error); setFailed(true); } });
    return () => controller.abort();
  }, [doc.slug, isArchitecture]);
  // Once the article is in, honour a #section in the address.
  useEffect(() => {
    if (html === null || !location.hash) return;
    let id = location.hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* a malformed escape: look the id up as written */ }
    document.getElementById(id)?.scrollIntoView();
  }, [html]);

  // Discover all h2[id] sections in the rendered body (including lazy-loaded Architecture visuals).
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || html === null) return;
    const collect = () => {
      const next = [...el.querySelectorAll<HTMLHeadingElement>("h2[id]")]
        .map((h) => ({ id: h.id, label: h.textContent?.trim() ?? "" }))
        .filter((s) => s.id && s.label);
      onSectionsChange(next);
    };
    collect();
    const observer = new MutationObserver(collect);
    observer.observe(el, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      onSectionsChange([]);
    };
  }, [html, onSectionsChange]);

  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onClick = (e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      const figure = target?.closest<HTMLElement>(".cd-diagram");
      if (!figure) return;
      const triggerLink = target?.closest<HTMLAnchorElement>("figcaption a");
      const clickedImg = target?.closest<HTMLImageElement>("img");
      if (!triggerLink && !clickedImg) return;
      e.preventDefault();
      const lightImg = figure.querySelector<HTMLImageElement>("img.cd-light");
      const darkImg = figure.querySelector<HTMLImageElement>("img.cd-dark");
      const lightSrc = lightImg?.getAttribute("src");
      const darkSrc = darkImg?.getAttribute("src") ?? lightSrc;
      if (!lightSrc || !darkSrc) return;
      const legend = [...figure.querySelectorAll<HTMLLIElement>(".cd-diagram-legend li")].map((li) => ({
        tone: li.dataset.tone ?? "accent",
        label: li.textContent?.trim() ?? "",
      })).filter((item) => item.label);
      setModal({
        title: doc.title,
        lightSrc,
        darkSrc,
        alt: lightImg?.getAttribute("alt") ?? `${doc.title} diagram`,
        width: Number(lightImg?.getAttribute("width")) || 1200,
        height: Number(lightImg?.getAttribute("height")) || 600,
        legend,
        trigger: triggerLink ?? figure.querySelector<HTMLAnchorElement>("figcaption a"),
      });
    };
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [doc.title, html]);

  const wide = isArchitecture || isKernel || isCompiler;
  const activeLabel = sections.find((s) => s.id === activeSection)?.label;
  return (
    <>
      <article className={wide ? "cd-article cd-article-wide" : "cd-article"} aria-labelledby="doc-title" aria-busy={html === null && !failed}>
        <p className="ft-kicker"><FileText size={16} /> Claims engine docs</p>
        <h1 id="doc-title">{doc.title}</h1>
        {sections.length > 0 && (
          <details className="cd-mobile-toc">
            <summary>
              <span>On this page{activeLabel ? ` · ${activeLabel}` : ""}</span>
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <ol>
              {sections.map((s) => (
                <li key={s.id}>
                  <a
                    href={`#${s.id}`}
                    aria-current={activeSection === s.id ? "location" : undefined}
                    onClick={() => onSelectSection(s.id)}
                  >
                    {s.label}
                  </a>
                </li>
              ))}
            </ol>
          </details>
        )}
        {failed ? (
          <p className="cd-failed">This page could not load. Read it <a href={`/claims-docs-${doc.slug}.md`}>as markdown</a> or{" "}
            <a href={`${repo}/blob/${claimsDocsPin.commit}/${doc.source}`}>on GitHub</a>.</p>
        ) : html === null ? (
          <div className="cd-loading" aria-hidden="true"><i /><i /><i /></div>
        ) : (
          // Generated at build time from OnCo's own docs, which this repository pins and reviews.
          <div className="cd-body" ref={bodyRef}>
            {isArchitecture && (
              <Suspense fallback={<div className="cd-loading" aria-hidden="true"><i /><i /><i /></div>}>
                <ClaimsArchitectureDoc />
              </Suspense>
            )}
            {isKernel && (
              <Suspense fallback={null}>
                <ClaimsKernelVisual />
              </Suspense>
            )}
            {isCompiler && (
              <Suspense fallback={null}>
                <ClaimsCompilerVisual />
              </Suspense>
            )}
            {!isArchitecture && <div dangerouslySetInnerHTML={{ __html: html }} />}
          </div>
        )}
      </article>
      {modal && <DiagramModal diagram={modal} onClose={() => setModal(null)} />}
    </>
  );
}
