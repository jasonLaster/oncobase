import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Columns2, Copy, Download, Expand, Hand, Home, Minus, Plus, RotateCw, Ruler, Save, Square, Trash2, Undo2, X } from "lucide-react";
import useSWR from "swr";
import { Listbox, ListboxItem } from "@oncobase/ui/listbox";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@oncobase/ui/tabs";
import { Toggle, ToggleGroup } from "@oncobase/ui/toggle";
import { Toolbar, ToolbarButton } from "@oncobase/ui/toolbar";
import { formatLength, readCamera, regionLengthMicrons, type PathologyRegion, type PathologySlide, type SlideCamera } from "./model";
import { exportFileName, planExport, renderExport, saveBlob, type ExportPlan, type ImageRect } from "./export";
import { SlideCanvas, type SlideControls, type SlideTool } from "./slide-canvas";
import { normalizePathologyCollectionId, pathologyCollectionId, pathologyCollections, slideScanDate } from "./collection";

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Slide request failed (${response.status})`);
  return response.json();
}
type DownloadKind = "view" | "region" | "slide";
const downloadLabels: Record<DownloadKind, string> = { view: "Current view", region: "Selected region", slide: "Whole slide" };
interface Draft { regions: PathologyRegion[]; version: number; dirty: boolean; history: PathologyRegion[][] }

export function PathologyViewer() {
  const { data, error, mutate } = useSWR<{ slides: PathologySlide[] }>("/api/pathology/slides", json, { revalidateOnFocus: false });
  const params = new URLSearchParams(typeof window === "undefined" ? "" : window.location.search);
  const [slideId, setSlideId] = useState(() => params.get("slide"));
  const [compareId, setCompareId] = useState(() => params.get("compare"));
  const [stain, setStain] = useState(() => params.get("stain"));
  const [collectionId, setCollectionId] = useState(() => normalizePathologyCollectionId(params.get("collection")));
  const initialCamera = readCamera(params);
  const [tool, setTool] = useState<SlideTool>("pan");
  const [selectedRegion, setSelectedRegion] = useState(() => params.get("region") ?? "");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saveStates, setSaveStates] = useState<Record<string, "idle" | "saving" | "error" | "conflict">>({});
  const [shareStatus, setShareStatus] = useState("");
  const [regionsVisible, setRegionsVisible] = useState(true);
  const [linked, setLinked] = useState(false);
  const [downloads, setDownloads] = useState<Partial<Record<DownloadKind, ExportPlan>> | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const downloadAbort = useRef<AbortController | null>(null);
  const downloadMenu = useRef<HTMLDivElement>(null);
  const primary = useRef<SlideControls | null>(null), comparison = useRef<SlideControls | null>(null);
  const workspace = useRef<HTMLDivElement>(null);
  const lastSlideByStain = useRef<Record<string, string>>({});
  const allSlides = data?.slides ?? [];
  const collections = pathologyCollections(allSlides);
  const requestedSlide = allSlides.find(s => s.slideId === slideId);
  const collection = collectionId
    ? collections.find(c => c.id === collectionId)
    : requestedSlide ? collections.find(c => c.id === pathologyCollectionId(requestedSlide)) : collections[0];
  const collectionSlides = collection?.slides ?? [];
  const selectedSlide = collectionSlides.find(s => s.slideId === slideId);
  const activeStain = selectedSlide?.stain ?? (stain && collection?.stains.includes(stain) ? stain : collection?.stains[0]);
  const slides = collectionSlides.filter(s => s.stain === activeStain);
  const slide = slides.find(s => s.slideId === slideId) ?? slides[0];
  const activeSlideId = slide?.slideId;
  const missingSlide = Boolean(data && slideId && !selectedSlide);
  const compare = allSlides.find(s => s.slideId === compareId && s.slideId !== slide?.slideId);
  const notesUrl = slide ? `/api/pathology/slides/${slide.slideId}/regions` : null;
  const { data: notes, error: notesError, mutate: reloadNotes } = useSWR<{ regions: PathologyRegion[]; version: number }>(notesUrl, json, { revalidateOnFocus: false });
  const draft = slide ? drafts[slide.slideId] : undefined;
  const saveState = slide ? saveStates[slide.slideId] ?? "idle" : "idle";
  const regions = draft?.regions ?? notes?.regions ?? [];
  const region = regions.find(r => r.id === selectedRegion);
  const dirty = Object.values(drafts).some(d => d.dirty);

  useEffect(() => {
    const update = () => {
      const next = new URLSearchParams(window.location.search);
      setSlideId(next.get("slide")); setCompareId(next.get("compare"));
      setStain(next.get("stain"));
      setCollectionId(normalizePathologyCollectionId(next.get("collection")));
    };
    window.addEventListener("popstate", update);
    return () => window.removeEventListener("popstate", update);
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", prevent);
    return () => window.removeEventListener("beforeunload", prevent);
  }, [dirty]);
  useEffect(() => {
    if (!activeSlideId) return;
    const card = workspace.current?.querySelector(`[data-slide-card-id="${activeSlideId}"]`);
    card?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeSlideId]);

  useEffect(() => {
    if (!downloads) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !downloadMenu.current?.contains(event.target as Node)) setDownloads(null);
    };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [downloads]);
  useEffect(() => () => downloadAbort.current?.abort(), []);

  function openDownloads() {
    if (!slide) return;
    if (downloads) { setDownloads(null); return; }
    const rects: Partial<Record<DownloadKind, ImageRect | null>> = {
      view: primary.current?.visibleRect() ?? null,
      region: region ? { x: Math.min(region.x, region.endX), y: Math.min(region.y, region.endY), width: Math.abs(region.endX - region.x), height: Math.abs(region.endY - region.y) } : null,
      slide: { x: 0, y: 0, width: slide.width, height: slide.height },
    };
    const plans: Partial<Record<DownloadKind, ExportPlan>> = {};
    for (const [kind, rect] of Object.entries(rects) as [DownloadKind, ImageRect | null][]) {
      const plan = rect && planExport(slide, rect);
      if (plan) plans[kind] = plan;
    }
    setDownloads(plans);
  }
  async function download(kind: DownloadKind, plan: ExportPlan) {
    if (!slide) return;
    setDownloads(null);
    downloadAbort.current?.abort();
    const controller = downloadAbort.current = new AbortController();
    const name = exportFileName(slide, kind === "region" && region ? `region-${region.label}` : kind, plan);
    try {
      const blob = await renderExport(slide, plan, { signal: controller.signal,
        onProgress: (done, total) => setDownloading(`Preparing ${downloadLabels[kind].toLowerCase()}… ${Math.round(done / total * 100)}%`) });
      saveBlob(blob, name);
      setShareStatus(`Downloaded ${name}`);
    } catch (error) {
      if (!controller.signal.aborted) setShareStatus(error instanceof Error ? `Download failed: ${error.message}` : "Download failed");
    } finally {
      if (downloadAbort.current === controller) { downloadAbort.current = null; setDownloading(null); }
    }
  }

  function navigate(id: string, compareNext = compareId) {
    const next = allSlides.find(s => s.slideId === id);
    if (!next) return;
    const nextCollectionId = pathologyCollectionId(next);
    if (slide) lastSlideByStain.current[`${collection?.id}:${slide.stain}`] = slide.slideId;
    setCollectionId(nextCollectionId);
    setSlideId(id); setStain(next.stain); setCompareId(compareNext === id ? null : compareNext); setSelectedRegion(""); setTool("pan");
    const url = new URL(window.location.href);
    url.search = ""; url.searchParams.set("slide", id);
    url.searchParams.set("stain", next.stain);
    url.searchParams.set("collection", nextCollectionId);
    if (compareNext && compareNext !== id) url.searchParams.set("compare", compareNext);
    window.history.pushState(null, "", url);
  }
  function chooseStain(next: string) {
    const candidates = collectionSlides.filter(s => s.stain === next);
    const remembered = candidates.find(s => s.slideId === lastSlideByStain.current[`${collection?.id}:${next}`]);
    const target = remembered ?? candidates[0];
    if (target) navigate(target.slideId);
  }
  function setSaveState(value: "idle" | "saving" | "error" | "conflict") {
    if (slide) setSaveStates(previous => ({ ...previous, [slide.slideId]: value }));
  }
  function edit(next: PathologyRegion[]) {
    if (!slide || (!notes && !draft) || notesError) return;
    setDrafts(previous => ({ ...previous, [slide.slideId]: { regions: next, version: draft?.version ?? notes?.version ?? 0,
      dirty: true, history: [...(draft?.history ?? []), regions].slice(-20) } }));
    setSaveState("idle");
  }
  function undo() {
    if (!slide || !draft?.history.length) return;
    const history = draft.history.slice(0, -1);
    setDrafts(previous => ({ ...previous, [slide.slideId]: { ...draft, regions: draft.history[draft.history.length - 1], history, dirty: true } }));
  }
  async function save() {
    if (!slide || !draft?.dirty) return;
    const id = slide.slideId, saved = draft.regions;
    setSaveState("saving");
    try {
      const response = await fetch(`/api/pathology/slides/${id}/regions`, { method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceSha256: slide.sourceSha256, expectedVersion: draft.version, regions: saved }) });
      if (response.status === 409) { setSaveState("conflict"); return; }
      if (!response.ok) throw new Error("Save unavailable");
      const result = await response.json() as { version: number };
      setDrafts(previous => ({ ...previous, [id]: { ...previous[id], version: result.version, dirty: previous[id].regions !== saved } }));
      setSaveState("idle");
    } catch { setSaveState("error"); }
  }
  async function share() {
    if (!slide) return;
    const camera = primary.current?.camera();
    const url = new URL(window.location.href); url.search = ""; url.searchParams.set("slide", slide.slideId);
    url.searchParams.set("stain", slide.stain);
    if (collection) url.searchParams.set("collection", collection.id);
    if (compare) url.searchParams.set("compare", compare.slideId);
    if (selectedRegion && !draft?.dirty) url.searchParams.set("region", selectedRegion);
    if (camera) for (const [key, value] of Object.entries(camera)) url.searchParams.set(key, value.toFixed(6));
    window.history.replaceState(null, "", url);
    try { await navigator.clipboard.writeText(url.href); setShareStatus("View link copied"); }
    catch { setShareStatus("Copy this view’s URL from the address bar"); }
  }
  const button = (label: string, action: () => void, icon: React.ReactNode) =>
    <button type="button" title={label} aria-label={label} onClick={action}>{icon}</button>;
  const toolButton = (label: string, action: () => void, icon: React.ReactNode, disabled = false) =>
    <ToolbarButton title={label} aria-label={label} onClick={action} disabled={disabled}>{icon}</ToolbarButton>;
  const toolToggle = (value: SlideTool, label: string, icon: React.ReactNode, disabled = false) =>
    <Toggle value={value} title={label} aria-label={label} disabled={disabled}>{icon}</Toggle>;
  const index = slides.findIndex(s => s.slideId === slide?.slideId);

  return <div className="pathology-workspace" ref={workspace} data-test-id="pathology-workspace">
    <header className="pathology-header">
      <a href="/diagnostics/imaging" className="pathology-back" aria-label="Back to imaging"><ArrowLeft size={18} /><span>Imaging</span></a>
      <div className="pathology-heading"><span className="pathology-eyebrow">Digital pathology</span><h1>Pathology slides</h1></div>
      <div className="pathology-header-actions">
        {button("Copy current view link", () => void share(), <Copy size={18} />)}
        <div className="pathology-download" ref={downloadMenu}>
          <button type="button" title="Download image" aria-label="Download image" aria-haspopup="menu" aria-expanded={Boolean(downloads)}
            onClick={openDownloads} disabled={!slide} data-test-id="pathology-download"><Download size={18} /></button>
          {downloads && slide && <div className="pathology-download-menu" role="menu" aria-label="Download image">
            {(["view", "region", "slide"] as const).map(kind => {
              const plan = downloads[kind];
              if (kind === "region" && !region) return null;
              const full = plan?.downsample === 1;
              return <button key={kind} type="button" role="menuitem" disabled={!plan || Boolean(downloading)} onClick={() => plan && void download(kind, plan)}>
                <strong>{kind === "region" && region ? `Region: ${region.label}` : downloadLabels[kind]}</strong>
                <small>{plan ? `${plan.width.toLocaleString()} × ${plan.height.toLocaleString()} px JPEG · ${full ? "full resolution" : `1/${plan.downsample} scale`}` : "Not available yet"}</small>
              </button>;
            })}
            <p>Exports are unrotated, without annotations. Image pixels are the derived JPEG tiles, not the original SVS.</p>
          </div>}
        </div>
        {downloading && <button type="button" className="pathology-download-cancel" onClick={() => downloadAbort.current?.abort()}>Cancel</button>}
        {button("Full screen", () => { if (document.fullscreenElement) void document.exitFullscreen(); else void workspace.current?.requestFullscreen(); }, <Expand size={18} />)}
        <span role="status" className="pathology-share-status">{downloading ?? shareStatus}</span>
      </div>
    </header>
    <div className="pathology-layout">
      {error ? <div className="pathology-empty" key="error" role="alert"><h2>Slides could not load</h2><p>Check your connection or sign in again.</p><button onClick={() => void mutate()}>Retry</button><a href="/sign-in">Sign in</a></div>
        : !data ? <div className="pathology-empty" key="loading" role="status">Loading slide collection…</div>
        : missingSlide ? <div className="pathology-empty" key="missing" role="alert"><h2>This slide is unavailable</h2><p>The shared slide is not in this collection.</p>{slides[0] && <button onClick={() => navigate(slides[0].slideId)}>Open slide collection</button>}</div>
        : !slide ? <div className="pathology-empty" key="empty"><h2>No slides available</h2><p>Prepared pathology slides will appear here.</p></div>
        : <>
        <Tabs aria-label="Slide collection" className="pathology-slide-rail" render={<aside />}
          value={activeStain ?? null} onValueChange={next => { if (next) chooseStain(next); }}>
          <div className="pathology-rail-navigation">
            <div className="pathology-rail-title"><h2>Slides</h2><span>{collectionSlides.length}</span></div>
            <p className="pathology-collection-date">{collection?.dateLabel}</p>
            <TabsList className="pathology-stain-tabs" aria-label="Stains">
              {collection?.stains.map(s => <TabsTab key={s} value={s}
                aria-label={`${s} (${collectionSlides.filter(slide => slide.stain === s).length})`}>
                {s}<span>{collectionSlides.filter(slide => slide.stain === s).length}</span>
              </TabsTab>)}
            </TabsList>
          </div>
          <div className="pathology-rail-body">
          {collection?.stains.map(s => <TabsPanel key={s} value={s}>
            <Listbox activation="manual" aria-label={`${s} slides`} className="pathology-slide-list"
              value={s === activeStain ? slide.slideId : null} onValueChange={next => { if (next) navigate(next); }}>
              {slides.map((item, i) => <ListboxItem key={item.slideId} value={item.slideId} render={<button type="button" />}
                className={`pathology-slide-card ${slide.slideId === item.slideId ? "is-selected" : ""}`}
                data-test-id="pathology-slide-card" data-slide-card-id={item.slideId}>
                <img src={`/api/pathology/slides/${item.slideId}/thumbnail`} alt={`Tissue overview for ${item.label}`} loading="lazy" />
                <span><strong>{item.label}</strong><small>{item.stain} · {item.objectivePower ? `${item.objectivePower}× scan` : "Whole slide"}{drafts[item.slideId]?.dirty ? " · unsaved notes" : ""}</small><small>{slideScanDate(item.scanDate).label}</small></span><b>{i + 1}</b>
              </ListboxItem>)}
            </Listbox>
          </TabsPanel>)}
          <details className="pathology-details"><summary>Slide information</summary><dl>
            <dt>Accession</dt><dd>{slide.accession ?? "Not supplied"}</dd><dt>Stain</dt><dd>{slide.stain}</dd>
            <dt>Scanned</dt><dd>{slide.scanDate ?? "Not supplied"}</dd><dt>Scanner</dt><dd>{slide.scanner}</dd>
            <dt>Size</dt><dd>{slide.width.toLocaleString()} × {slide.height.toLocaleString()} px</dd>
            <dt>Pixel size</dt><dd>{slide.mppX && slide.mppY ? `${slide.mppX} × ${slide.mppY} µm` : "Not calibrated"}</dd>
            <dt>Color</dt><dd>{slide.colorProfile}</dd><dt>Source file</dt><dd>{slide.sourceFileName}</dd>
            <dt>Source SHA-256</dt><dd className="pathology-hash">{slide.sourceSha256}</dd>
          </dl><p>Specimen site and collection date have not been supplied.</p></details>
          <details className="pathology-help"><summary>Navigation help</summary><p>Drag to pan. Scroll or pinch to zoom. Double-click to zoom in. Click the overview navigator to move through the tissue.</p><p>With the slide focused: + / − zoom, 0 fits tissue, R rotates, arrow keys pan. Regions and measurements are saved in original image coordinates.</p></details>
          </div>
        </Tabs>
        <section className="pathology-review" aria-label="Slide review">
          <Toolbar className="pathology-toolbar" aria-label="Slide tools">
            <div className="pathology-tool-group">
              {toolButton("Previous slide", () => navigate(slides[index - 1].slideId), <ChevronLeft size={18} />, index <= 0)}
              <span className="pathology-slide-counter">{index + 1} / {slides.length}</span>
              {toolButton("Next slide", () => navigate(slides[index + 1].slideId), <ChevronRight size={18} />, index >= slides.length - 1)}
            </div>
            <div className="pathology-tool-group">
              {/* Pressing the pressed tool again clears the group, which returns to Pan. */}
              <ToggleGroup aria-label="Pointer tool" className="pathology-tool-toggles" value={[tool]}
                onValueChange={next => setTool((next[0] as SlideTool | undefined) ?? "pan")}>
                {toolToggle("pan", "Pan", <Hand size={18} />)}
                {toolToggle("region", "Draw region", <Square size={18} />, !notes && !draft || Boolean(notesError))}
                {toolToggle("ruler", "Measure", <Ruler size={18} />, !slide.mppX || !slide.mppY || !notes && !draft || Boolean(notesError))}
              </ToggleGroup>
              {toolButton("Undo annotation edit", undo, <Undo2 size={18} />, !draft?.history.length)}
              {toolButton("Rotate 90 degrees", () => primary.current?.rotate(), <RotateCw size={18} />)}
            </div>
            <div className="pathology-tool-group">
              {toolButton("Fit tissue", () => primary.current?.home(), <Home size={18} />)}
              {toolButton("Zoom out", () => primary.current?.zoom(1 / 1.5), <Minus size={18} />)}
              {toolButton("Zoom in", () => primary.current?.zoom(1.5), <Plus size={18} />)}
              {[2, 5, 10, 20, 40].filter(power => slide.objectivePower && power <= slide.objectivePower).map(power => <ToolbarButton key={power} onClick={() => primary.current?.magnify(power)} aria-label={`${power}× magnification`}>{power}×</ToolbarButton>)}
            </div>
            <label className="pathology-compare-label"><Columns2 size={16} /><span>Compare</span><select aria-label="Compare with slide" value={compare?.slideId ?? ""}
              onChange={event => { setCompareId(event.target.value || null); const url = new URL(window.location.href); if (event.target.value) url.searchParams.set("compare", event.target.value); else url.searchParams.delete("compare"); window.history.replaceState(null, "", url); }}>
              <option value="">Single slide</option>{collections.map(c => <optgroup key={c.id} label={c.dateLabel}>
                {c.slides.filter(s => s.slideId !== slide.slideId).map(s => <option key={s.slideId} value={s.slideId}>{s.label}</option>)}
              </optgroup>)}
            </select></label>
          </Toolbar>
          {tool !== "pan" && <div className="pathology-tool-hint" role="status">{tool === "region" ? "Drag a box around a region of interest." : "Drag between two points to measure distance."} <button onClick={() => setTool("pan")}>Return to pan</button></div>}
          {compare && <div className="pathology-comparison-tools"><span>{slide.label} ↔ {compare.label}</span><label><input type="checkbox" checked={linked} onChange={event => setLinked(event.target.checked)} /> Link magnification</label><span>Pan independently; slides are not registered.</span>
            <button onClick={() => navigate(compare.slideId, slide.slideId)}>Swap slides</button>{button("Close comparison", () => navigate(slide.slideId, null), <X size={16} />)}</div>}
          <div className={`pathology-viewports ${compare ? "is-comparing" : ""}`}>
            <SlideCanvas key={slide.slideId} slide={slide} title={slide.label} controlsRef={primary} tool={tool}
              regions={regionsVisible ? regions : []} selectedRegion={selectedRegion} initialCamera={slide.slideId === params.get("slide") ? initialCamera : null}
              onRegion={newRegion => { edit([...regions, newRegion]); setSelectedRegion(newRegion.id); setTool("pan"); }}
              onCamera={camera => { if (linked && compare?.objectivePower && slide.objectivePower) comparison.current?.magnify(camera.zoom * slide.objectivePower); }}
              onRendered={() => {
                const url = new URL(window.location.href);
                if (region && url.searchParams.get("region") === region.id && !readCamera(url.searchParams)) {
                  primary.current?.focus(region);
                  url.searchParams.delete("region"); window.history.replaceState(null, "", url);
                }
              }} />
            {compare && <div className="pathology-compare-pane"><div className="pathology-compare-pane-tools">
              {button("Fit comparison tissue", () => comparison.current?.home(), <Home size={16} />)}
              {button("Zoom comparison out", () => comparison.current?.zoom(1 / 1.5), <Minus size={16} />)}
              {button("Zoom comparison in", () => comparison.current?.zoom(1.5), <Plus size={16} />)}
              {button("Rotate comparison", () => comparison.current?.rotate(), <RotateCw size={16} />)}
            </div><SlideCanvas key={compare.slideId} slide={compare} title={compare.label} controlsRef={comparison} /></div>}
          </div>
          <footer className="pathology-review-footer"><span>{slide.stain} · {slide.objectivePower ? `${slide.objectivePower}× acquisition` : "Whole-slide scan"}</span><span>Drag to pan · scroll to zoom</span><span>{slide.mppX && slide.mppY ? "Scale from scanner calibration" : "Uncalibrated image"}</span></footer>
        </section>
        <aside className="pathology-notes" aria-label="Regions and notes">
          <div className="pathology-rail-title"><h2>Regions & notes</h2><span>{regions.length}</span></div>
          <div className="pathology-note-controls"><label><input type="checkbox" checked={regionsVisible} onChange={event => setRegionsVisible(event.target.checked)} /> Show on slide</label>
            <button onClick={() => void save()} disabled={!draft?.dirty || saveState === "saving" || Boolean(notesError)} data-test-id="pathology-save-notes"><Save size={15} />{saveState === "saving" ? "Saving…" : "Save"}</button></div>
          <p className="pathology-save-state" role="status">{saveState === "error" ? "Save failed. Your edits are still here; retry Save." : saveState === "conflict" ? "Another reviewer changed these notes. Your draft is preserved; copy your changes before loading their version." : draft?.dirty ? "Unsaved changes" : notes || draft ? "All changes saved" : "Loading notes…"}</p>
          {saveState === "conflict" && <button onClick={async () => { const result = await reloadNotes(); if (result) { setDrafts(previous => ({ ...previous, [slide.slideId]: { regions: result.regions, version: result.version, dirty: false, history: [regions] } })); setSaveState("idle"); } }}>Load latest notes</button>}
          {notesError && <p role="alert">Notes could not load. <button onClick={() => void reloadNotes()}>Retry</button></p>}
          {!regions.length && <div className="pathology-notes-empty"><Square size={22} /><p>Mark a region or take a measurement, then add a note.</p><button onClick={() => setTool("region")} disabled={!notes}>Draw a region</button></div>}
          <ol className="pathology-region-list">{regions.map((r, i) => <li key={r.id}><button className={selectedRegion === r.id ? "is-selected" : ""} onClick={() => { setSelectedRegion(r.id); primary.current?.focus(r); }}>
            <span className="pathology-region-number" style={{ borderColor: r.color }}>{i + 1}</span><span><strong>{r.label}</strong><small>{r.kind === "ruler" && regionLengthMicrons(r, slide) !== null ? formatLength(regionLengthMicrons(r, slide)!) : r.note || "Region of interest"}</small></span>
          </button></li>)}</ol>
          {region && <div className="pathology-region-editor"><label>Label<input aria-label="Region label" value={region.label} maxLength={160} onChange={event => edit(regions.map(r => r.id === region.id ? { ...r, label: event.target.value } : r))} /></label>
            <label>Note<textarea aria-label="Region note" value={region.note} maxLength={4000} rows={5} onChange={event => edit(regions.map(r => r.id === region.id ? { ...r, note: event.target.value } : r))} placeholder="Describe what you want to review…" /></label>
            <label>Color<input type="color" aria-label="Region color" value={region.color} onChange={event => edit(regions.map(r => r.id === region.id ? { ...r, color: event.target.value } : r))} /></label>
            <button onClick={() => { edit(regions.filter(r => r.id !== region.id)); setSelectedRegion(""); }}><Trash2 size={15} /> Delete region</button>
          </div>}
        </aside>
        </>}
    </div>
  </div>;
}
