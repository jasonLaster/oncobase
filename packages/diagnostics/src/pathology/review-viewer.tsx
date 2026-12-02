import { createRef, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { ArrowLeft, Crosshair, Home, Layers, Link2, Link2Off, Minus, Plus, Square } from "lucide-react";
import useSWR from "swr";
import type { PathologyRegion, PathologySlide } from "./model";
import { affineRotation, annotationRect, mapCamera, resolveReview, type PathologyReview, type ReviewAnnotation, type ReviewPane } from "./review";
import { SlideCanvas, type RegionDecoration, type SlideControls, type SlideOverlay } from "./slide-canvas";

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Slide request failed (${response.status})`);
  return response.json();
}
const PRESETS = [2, 10, 20, 40];
const paneRotation = (pane: ReviewPane) => pane.toReference ? affineRotation(pane.toReference) : 0;

/**
 * Guided multi-stain review: registered, synced panes (HALO / Concentriq serial-section sync),
 * an annotation list that flies every pane to a finding (QuPath, Cytobrowser "move to"),
 * measurement callouts on the regions (PathAI annotation insights) and one toggle for all markups.
 */
export function PathologyReviewViewer({ review, resolveAsset = path => path, backHref = "/tools/pathology-viewer" }: {
  review: PathologyReview; resolveAsset?: (path: string) => string; backHref?: string;
}) {
  const { data, error, mutate } = useSWR<{ slides: PathologySlide[] }>("/api/pathology/slides", json, { revalidateOnFocus: false });
  const { resolved, missing } = useMemo(() => resolveReview(review, data?.slides ?? []), [review, data]);
  const controls = useMemo(() => Object.fromEntries(review.panes.map(p => [p.key, createRef<SlideControls>()])) as Record<string, RefObject<SlideControls | null>>, [review]);
  const [selected, setSelected] = useState<string>("");
  const [synced, setSynced] = useState(true);
  const [markups, setMarkups] = useState(true);
  const [overlaysOn, setOverlaysOn] = useState(false);
  const [rendered, setRendered] = useState<Record<string, boolean>>({});
  const leader = useRef<string | null>(null);
  const reference = review.panes.find(p => p.key === review.referencePane) ?? review.panes[0];

  function follow(from: ReviewPane) {
    const camera = controls[from.key]?.current?.camera();
    if (!camera) return;
    for (const { pane } of resolved) if (pane.key !== from.key) controls[pane.key]?.current?.setCamera(mapCamera(camera, from, pane), true);
  }
  // Each follower lines up with the reference once both have drawn.
  useEffect(() => {
    if (synced && rendered[reference.key] && resolved.every(({ pane }) => rendered[pane.key])) follow(reference);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rendered, synced]);

  function flyTo(annotation: ReviewAnnotation) {
    setSelected(annotation.id);
    leader.current = null;
    for (const { pane } of resolved) {
      const target = annotationRect(annotation, pane, review.panes);
      if (target) controls[pane.key]?.current?.fitRect(target.rect, { rotation: paneRotation(pane), power: annotation.power });
    }
  }
  function everyPane(action: (c: SlideControls) => void) {
    leader.current = null;
    for (const { pane } of resolved) { const c = controls[pane.key]?.current; if (c) action(c); }
  }
  function fitAll() {
    if (!synced) { everyPane(c => c.home()); return; }
    leader.current = reference.key;
    controls[reference.key]?.current?.home();
  }

  const regionsFor = (pane: ReviewPane) => {
    const regions: PathologyRegion[] = [], decorations: Record<string, RegionDecoration> = {};
    for (const annotation of review.annotations) {
      const target = annotationRect(annotation, pane, review.panes);
      if (!target) continue;
      const { x, y, width, height } = target.rect;
      regions.push({ id: annotation.id, kind: "region", x, y, endX: x + width, endY: y + height, label: annotation.label, note: annotation.note, color: annotation.color });
      decorations[annotation.id] = { dashed: target.approximate,
        callout: target.approximate ? ["registered position (approx.)"] : annotation.measurements?.[pane.key]?.map(m => `${m.label}: ${m.value}`) };
    }
    return { regions, decorations };
  };
  const overlaysFor = (pane: ReviewPane): SlideOverlay[] => (review.overlays ?? []).filter(o => o.pane === pane.key)
    .map(o => ({ id: o.id, href: resolveAsset(o.href), rect: o.rect, opacity: o.opacity ?? 0.75, visible: overlaysOn }));
  const hasOverlays = Boolean(review.overlays?.length);

  return <div className="pathology-workspace pathology-guided" data-test-id="pathology-review" data-review-id={review.id}>
    <header className="pathology-header">
      <a href={backHref} className="pathology-back" aria-label="Back to slide collection"><ArrowLeft size={18} /><span>Slides</span></a>
      <div className="pathology-heading"><span className="pathology-eyebrow">{review.eyebrow}</span><h1>{review.title}</h1></div>
    </header>
    <div className="pathology-layout pathology-guided-layout">
      {error ? <div className="pathology-empty" key="error" role="alert"><h2>Slides could not load</h2><p>Check your connection or sign in again.</p><button onClick={() => void mutate()}>Retry</button></div>
        : !data ? <div className="pathology-empty" key="loading" role="status">Loading slides…</div>
        : !resolved.length ? <div className="pathology-empty" key="unpublished" role="alert" data-test-id="pathology-review-unpublished"><h2>These slides are not published yet</h2>
          <p>The review needs {review.panes.map(p => p.stain).join(", ")} slides that this site does not serve yet.</p></div>
        : <>
        <section className="pathology-review" aria-label="Synced slide review">
          <div className="pathology-toolbar" role="toolbar" aria-label="Review tools">
            <div className="pathology-tool-group">
              <button type="button" onClick={fitAll} aria-label="Fit tissue in every pane" title="Fit tissue"><Home size={18} /></button>
              <button type="button" onClick={() => everyPane(c => c.zoom(1 / 1.5))} aria-label="Zoom every pane out" title="Zoom out"><Minus size={18} /></button>
              <button type="button" onClick={() => everyPane(c => c.zoom(1.5))} aria-label="Zoom every pane in" title="Zoom in"><Plus size={18} /></button>
              {PRESETS.map(power => <button key={power} type="button" onClick={() => everyPane(c => c.magnify(power))} aria-label={`${power}× magnification in every pane`}>{power}×</button>)}
            </div>
            <div className="pathology-tool-group">
              <button type="button" aria-pressed={synced} onClick={() => setSynced(value => !value)} title="Registered sync: panning one pane moves the others to the same tissue">
                {synced ? <Link2 size={16} /> : <Link2Off size={16} />}<span>Sync panes</span></button>
              <button type="button" aria-pressed={markups} onClick={() => setMarkups(value => !value)} title="Show or hide every region and callout"><Square size={16} /><span>Markups</span></button>
              {hasOverlays && <button type="button" aria-pressed={overlaysOn} onClick={() => setOverlaysOn(value => !value)} title="Pixels counted as stain-positive"><Layers size={16} /><span>Stain mask</span></button>}
            </div>
          </div>
          {missing.length > 0 && <p className="pathology-tool-hint" role="status">Not published yet: {missing.map(p => p.stain).join(", ")}.</p>}
          <div className="pathology-viewports pathology-guided-panes" style={{ gridTemplateColumns: `repeat(${resolved.length}, minmax(0, 1fr))` }}>
            {resolved.map(({ pane, slide }) => {
              const { regions, decorations } = regionsFor(pane);
              return <div key={pane.key} className="pathology-guided-pane" data-pane={pane.key}
                onPointerDownCapture={() => { leader.current = pane.key; }} onWheelCapture={() => { leader.current = pane.key; }}
                onKeyDownCapture={() => { leader.current = pane.key; }} onTouchStartCapture={() => { leader.current = pane.key; }}>
                <SlideCanvas slide={slide} title={pane.label} controlsRef={controls[pane.key]}
                  regions={markups ? regions : []} decorations={decorations} selectedRegion={selected} overlays={overlaysFor(pane)}
                  onViewport={() => { if (synced && leader.current === pane.key) follow(pane); }}
                  onRendered={() => { if (!rendered[pane.key]) setRendered(value => value[pane.key] ? value : { ...value, [pane.key]: true }); }} />
              </div>;
            })}
          </div>
          <footer className="pathology-review-footer"><span>{review.registrationNote}</span><span>Dashed outlines are registered positions, not measured ones.</span></footer>
        </section>
        <aside className="pathology-notes pathology-guided-notes" aria-label="Findings and regions">
          <p className="pathology-guided-summary">{review.summary}</p>
          <div className="pathology-rail-title"><h2>Regions</h2><span>{review.annotations.length}</span></div>
          <ol className="pathology-region-list" aria-label="Annotated regions">{review.annotations.map((annotation, i) => <li key={annotation.id}>
            <button type="button" className={selected === annotation.id ? "is-selected" : ""} onClick={() => flyTo(annotation)} data-test-id="pathology-review-annotation">
              <span className="pathology-region-number" style={{ borderColor: annotation.color }}>{i + 1}</span>
              <span><strong>{annotation.label}</strong><small>{annotation.note}</small>
                {annotation.measurements && <span className="pathology-guided-measures">{Object.entries(annotation.measurements).flatMap(([key, rows]) =>
                  rows.map(row => <em key={`${key}-${row.label}`}>{review.panes.find(p => p.key === key)?.stain} · {row.label} <b>{row.value}</b></em>))}</span>}
              </span><Crosshair size={15} aria-hidden="true" />
            </button></li>)}</ol>
          <div className="pathology-rail-title"><h2>Findings</h2><span>{review.findings.length}</span></div>
          <ul className="pathology-guided-findings">{review.findings.map(finding => <li key={finding.id}><strong>{finding.label}</strong><p>{finding.detail}</p>
            <dl>{finding.values.map(v => <div key={v.pane}><dt>{review.panes.find(p => p.key === v.pane)?.stain}</dt><dd>{v.value}</dd></div>)}</dl></li>)}</ul>
          <p className="pathology-guided-source">{review.source}</p>
        </aside>
        </>}
    </div>
  </div>;
}
