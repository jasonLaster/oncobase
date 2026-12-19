import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowUpRight, BookOpen, FileText } from "lucide-react";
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

const repo = "https://github.com/jasonLaster/OnCo";

/** /claims/docs and /claims/docs/<slug>: OnCo's technical docs, rendered at build time by scripts/build-claims-docs.mjs. */
export default function ClaimsDocsPage() {
  const slug = location.pathname.replace(/\/$/, "").split("/claims/docs/")[1] as ClaimsDocSlug | undefined;
  const doc = claimsDocs.find(d => d.slug === slug);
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
              <a key={d.slug} href={claimsDocPath(d.slug)} aria-current={d === doc ? "page" : undefined}>{d.title}</a>
            ))}
          </nav>
          {doc ? <Doc key={doc.slug} doc={doc} /> : <Index />}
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
            <p className="ft-footer-credit">
              From OnCo’s documentation at commit {claimsDocsPin.commit}. Discuss treatment decisions with your care team.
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
      {source && <> Source: <a href={`${repo}/blob/${claimsDocsPin.commit}/${source}`} target="_blank" rel="noopener noreferrer"><code>{source}</code> <ArrowUpRight size={13} aria-hidden="true" /></a></>}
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
      <Pin />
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

function architectureTail(html: string): string {
  const split = html.indexOf('<h2 id="as-built">');
  return split >= 0 ? html.slice(split) : html;
}

function Doc({ doc }: { doc: (typeof claimsDocs)[number] }) {
  const [html, setHtml] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isArchitecture = doc.slug === "architecture";
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/claims-docs/${doc.slug}.html`, { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error(String(response.status)); return response.text(); })
      .then(setHtml)
      .catch(error => { if (!controller.signal.aborted) { console.error(error); setFailed(true); } });
    return () => controller.abort();
  }, [doc.slug]);
  // Once the article is in, honour a #section in the address.
  useEffect(() => {
    if (!html || !location.hash) return;
    let id = location.hash.slice(1);
    try { id = decodeURIComponent(id); } catch { /* a malformed escape: look the id up as written */ }
    document.getElementById(id)?.scrollIntoView();
  }, [html]);
  const bodyHtml = html && isArchitecture ? architectureTail(html) : html;
  return (
    <article className={isArchitecture ? "cd-article cd-article-wide" : "cd-article"} aria-labelledby="doc-title" aria-busy={html === null && !failed}>
      <p className="ft-kicker"><FileText size={16} /> Claims engine docs</p>
      <h1 id="doc-title">{doc.title}</h1>
      <Pin source={doc.source} />
      {failed ? (
        <p className="cd-failed">This page could not load. Read it <a href={`/claims-docs-${doc.slug}.md`}>as markdown</a> or{" "}
          <a href={`${repo}/blob/${claimsDocsPin.commit}/${doc.source}`}>on GitHub</a>.</p>
      ) : bodyHtml === null ? (
        <div className="cd-loading" aria-hidden="true"><i /><i /><i /></div>
      ) : (
        // Generated at build time from OnCo's own docs, which this repository pins and reviews.
        <div className="cd-body">
          {isArchitecture && (
            <Suspense fallback={<div className="cd-loading" aria-hidden="true"><i /><i /><i /></div>}>
              <ClaimsArchitectureDoc />
            </Suspense>
          )}
          <div dangerouslySetInnerHTML={{ __html: bodyHtml }} />
        </div>
      )}
    </article>
  );
}
