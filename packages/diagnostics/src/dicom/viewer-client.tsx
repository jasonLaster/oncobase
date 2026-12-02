"use client";

import { safeLocalStorage } from "@oncobase/safe-storage";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  ImageIcon,
  Info,
  PanelLeftClose,
  PanelRightClose,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  ScanSearch,
  Share2,
  SlidersHorizontal,
  X,
} from "lucide-react";
import useSWR from "swr";

import { copyTextToClipboard } from "@oncobase/wiki-shell";
import { useShortcut } from "@oncobase/ui/shortcuts";
import {
  createResizableController,
  Resizable,
  ResizableHandle,
  ResizablePanel,
} from "@oncobase/ui/resizable";
import {
  Drawer,
  DrawerBackdrop,
  DrawerClose,
  DrawerContent,
  DrawerTitle,
} from "@oncobase/ui/drawer";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@oncobase/ui/tabs";
import { Toggle } from "@oncobase/ui/toggle";
import { Badge, Button, buttonClassName, cn } from "./ui.tsx";
import {
  focusAllowsViewerShortcut,
  RangeSlider,
  ToolModeGroup,
  useMediaQuery,
  type ToolMode,
} from "./viewer-controls.tsx";
import {
  DIAGNOSTIC_STUDY_SET_PARAM,
  getPrimaryReportLink,
  type DiagnosticStudiesPayload,
  type DiagnosticStudy,
} from "../studies/index.ts";
import {
  ensureCornerstoneModules,
  type CornerstoneModules,
} from "./cornerstone-runtime.ts";
import {
  DicomAnnotationLayer,
  type AnnotationCoordinateAdapter,
} from "./dicom-annotation-layer.tsx";
import { matchesSeriesIdentifier } from "./series-identifier.ts";
import {
  browserDicomPrefetchEnvironment,
  chooseDicomPrefetchPlan,
  createDicomStackPrefetcher,
  type DicomStackPrefetcher,
} from "./stack-prefetch.ts";
import {
  createDicomViewerMetrics,
  type DicomIntentSource,
  type DicomViewerMetrics,
  type DicomViewerPerformanceSummary,
} from "./viewer-metrics.ts";

type CornerstoneCore = typeof import("@cornerstonejs/core");

type DicomRail = "series" | "stack";

const DICOM_SERIES_RAIL_MIN_WIDTH = 240;
const DICOM_SERIES_RAIL_MAX_WIDTH = 460;
const DICOM_SERIES_RAIL_DEFAULT_WIDTH = 320;
const DICOM_STACK_RAIL_MIN_WIDTH = 220;
const DICOM_STACK_RAIL_MAX_WIDTH = 420;
const DICOM_STACK_RAIL_DEFAULT_WIDTH = 280;
const DICOM_STACK_RAIL_COLLAPSED_WIDTH = 44;
const DICOM_SERIES_PANEL_ID = "dicom-series-rail";
const DICOM_STACK_PANEL_ID = "dicom-stack-rail";

const DICOM_RAIL_STORAGE_KEYS: Record<DicomRail, string> = {
  series: "dicom-viewer-series-rail-width",
  stack: "dicom-viewer-stack-rail-width",
};

interface DicomRailBounds {
  min: number;
  max: number;
  defaultWidth: number;
}

interface DicomCatalog {
  root: string | null;
  rootsTried: string[];
  series: DicomSeries[];
}

interface DicomSeries {
  id: string;
  seriesKey?: string;
  label: string;
  root: string;
  directory: string;
  relativeDirectory: string;
  modality: string | null;
  studyDescription: string | null;
  seriesDescription: string | null;
  studyDate: string | null;
  seriesNumber: number | null;
  imageCount?: number;
  images: DicomImage[];
}

interface DicomSeriesImagesResponse {
  images: DicomImage[];
}

interface DicomImage {
  id: string;
  fileName: string;
  relativePath: string;
  byteLength: number;
  modifiedAt: string;
  imageId: string;
  instanceNumber: number | null;
  imagePosition: number | null;
  rows: number | null;
  columns: number | null;
  pixelSpacing: [number, number] | null;
}

interface ViewerImage {
  imageId: string;
  label: string;
  fileName: string;
  relativePath: string;
  byteLength: number | null;
  instanceNumber: number | null;
  dimensions: string | null;
}

interface ActiveStack {
  id: string;
  title: string;
  source: "blob" | "local";
  modality: string | null;
  studyDate: string | null;
  directory: string;
  images: ViewerImage[];
  /** Estimated decoded pixel bytes for the whole stack. */
  decodedBytes: number;
}

async function fetchDicomCatalog(url: string) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Catalog request failed: ${response.status}`);
  return (await response.json()) as DicomCatalog;
}

async function fetchDicomSeriesImages(url: string) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Series request failed: ${response.status}`);
  return (await response.json()) as DicomSeriesImagesResponse;
}

async function fetchDiagnosticStudies(url: string) {
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error(`Diagnostic studies request failed: ${response.status}`);
  return (await response.json()) as DiagnosticStudiesPayload;
}

function dicomRailBounds(rail: DicomRail): DicomRailBounds {
  if (rail === "series") {
    return {
      min: DICOM_SERIES_RAIL_MIN_WIDTH,
      max: DICOM_SERIES_RAIL_MAX_WIDTH,
      defaultWidth: DICOM_SERIES_RAIL_DEFAULT_WIDTH,
    };
  }

  return {
    min: DICOM_STACK_RAIL_MIN_WIDTH,
    max: DICOM_STACK_RAIL_MAX_WIDTH,
    defaultWidth: DICOM_STACK_RAIL_DEFAULT_WIDTH,
  };
}

function clampDicomRailWidth(rail: DicomRail, width: number) {
  const bounds = dicomRailBounds(rail);
  return Math.min(bounds.max, Math.max(bounds.min, width));
}

function readStoredDicomRailWidth(rail: DicomRail) {
  const bounds = dicomRailBounds(rail);
  if (typeof window === "undefined") return bounds.defaultWidth;

  const stored = safeLocalStorage.getItem(DICOM_RAIL_STORAGE_KEYS[rail]);
  if (!stored) return bounds.defaultWidth;

  const width = Number.parseInt(stored, 10);
  if (!Number.isFinite(width)) return bounds.defaultWidth;
  return clampDicomRailWidth(rail, width);
}

function readInitialSearchParam(name: string) {
  if (typeof window === "undefined") return null;
  return new URL(window.location.href).searchParams.get(name);
}

function readInitialImageIndexFromLocation() {
  const value = readInitialSearchParam("image") ?? readInitialSearchParam("slice");
  if (!value) return null;
  const imageNumber = Number.parseInt(value, 10);
  return Number.isFinite(imageNumber) && imageNumber > 0 ? imageNumber - 1 : null;
}

function persistDicomRailWidth(rail: DicomRail, width: number) {
  if (typeof window === "undefined") return;
  safeLocalStorage.setItem(DICOM_RAIL_STORAGE_KEYS[rail], String(width));
}

interface DicomViewerClientProps {
  initialBiopsyId?: string | null;
  initialImageNumber?: number | null;
  initialSeriesId?: string | null;
  initialStudySet?: string | null;
  /** Host hook for the collapse-guardrails control to shrink the app sidebar. */
  setSidebarWidth?: (width: number) => void;
  /**
   * Called when a stack is left (another stack, unmount, or the page hidden)
   * with how scrolling it performed. Counts and times only.
   */
  onPerformanceReport?: (summary: DicomViewerPerformanceSummary) => void;
}

declare global {
  interface Window {
    /** The current stack's scroll metrics, for the scroll eval and debugging. */
    __oncobaseDicomViewerMetrics?: () => DicomViewerPerformanceSummary | null;
  }
}

export function DicomViewerClient({
  initialBiopsyId = null,
  initialImageNumber = null,
  initialSeriesId = null,
  initialStudySet = null,
  setSidebarWidth,
  onPerformanceReport,
}: DicomViewerClientProps) {
  const prefetcherRef = useRef<DicomStackPrefetcher | null>(null);
  const metricsRef = useRef<DicomViewerMetrics | null>(null);
  const onPerformanceReportRef = useRef(onPerformanceReport);
  onPerformanceReportRef.current = onPerformanceReport;
  const [cacheProgress, setCacheProgress] = useState<{ cached: number; total: number } | null>(null);
  const viewportElementRef = useRef<HTMLDivElement | null>(null);
  const renderingEngineRef = useRef<InstanceType<CornerstoneCore["RenderingEngine"]> | null>(
    null,
  );
  const viewportRef = useRef<InstanceType<CornerstoneCore["StackViewport"]> | null>(null);
  const modulesRef = useRef<CornerstoneModules | null>(null);
  const sliceIndexRef = useRef(0);
  const imageRequestIdRef = useRef(0);
  const initialImageIndexRef = useRef(
    initialImageNumber !== null
      ? Math.max(0, initialImageNumber - 1)
      : readInitialImageIndexFromLocation(),
  );
  const toolModeRef = useRef<ToolMode>("window");
  const layoutRef = useRef<HTMLDivElement | null>(null);
  const [railLayout] = useState(() => createResizableController());
  const isLg = useMediaQuery("(min-width: 1024px)");
  const isXl = useMediaQuery("(min-width: 1280px)");
  const viewportRevisionFrameRef = useRef(0);

  const renderingEngineId = useRef(`oncobase-dicom-engine-${crypto.randomUUID()}`);
  const viewportId = useRef(`oncobase-dicom-viewport-${crypto.randomUUID()}`);
  const toolGroupId = useRef(`oncobase-dicom-tools-${crypto.randomUUID()}`);

  const [selectedSeriesId, setSelectedSeriesId] = useState<string | null>(
    () => initialSeriesId ?? readInitialSearchParam("seriesId"),
  );
  const [sliceIndex, setSliceIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [toolMode, setToolMode] = useState<ToolMode>("window");
  const [isPlaying, setIsPlaying] = useState(false);
  const [isInverted, setIsInverted] = useState(false);
  const [loadingImageIndex, setLoadingImageIndex] = useState<number | null>(null);
  const [loadedStackId, setLoadedStackId] = useState<string | null>(null);
  const [shareState, setShareState] = useState<"idle" | "copied" | "error">("idle");
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(
    () => readInitialSearchParam("annotation"),
  );
  const [viewportRevision, setViewportRevision] = useState(0);
  const [stackRailOpen, setStackRailOpen] = useState(true);
  const [seriesRailWidth, setSeriesRailWidth] = useState(() =>
    readStoredDicomRailWidth("series"),
  );
  const [stackRailWidth, setStackRailWidth] = useState(() =>
    readStoredDicomRailWidth("stack"),
  );
  const [annotationEditorOpen, setAnnotationEditorOpen] = useState(false);
  const [annotationEditorPortalElement, setAnnotationEditorPortalElement] =
    useState<HTMLDivElement | null>(null);
  const [mobileStudySheetOpen, setMobileStudySheetOpen] = useState(false);
  const [mobileStudyTab, setMobileStudyTab] = useState<"series" | "report">("series");
  const [cornerstoneModules, setCornerstoneModules] =
    useState<CornerstoneModules | null>(null);
  const [viewportNode, setViewportNode] = useState<HTMLDivElement | null>(null);
  const diagnosticStudiesUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (initialStudySet) params.set(DIAGNOSTIC_STUDY_SET_PARAM, initialStudySet);
    const query = params.toString();
    return `/api/diagnostic-studies${query ? `?${query}` : ""}`;
  }, [initialStudySet]);
  const { data: diagnosticStudiesPayload } = useSWR<DiagnosticStudiesPayload>(
    diagnosticStudiesUrl,
    fetchDiagnosticStudies,
    {
      revalidateOnFocus: false,
    },
  );
  const diagnosticStudies = useMemo(
    () => diagnosticStudiesPayload?.studies ?? [],
    [diagnosticStudiesPayload],
  );

  const requestedBiopsy = useMemo(
    () => diagnosticStudies.find((study) => study.id === initialBiopsyId) ?? null,
    [diagnosticStudies, initialBiopsyId],
  );
  const dicomCatalogUrl = useMemo(() => {
    if (!initialBiopsyId) return "/api/dicom/studies";
    if (!diagnosticStudiesPayload) return null;
    if (!requestedBiopsy) return "/api/dicom/studies";
    const directory = encodeURIComponent(requestedBiopsy.directoryIncludes);
    return `/api/dicom/studies?directory=${directory}`;
  }, [diagnosticStudiesPayload, initialBiopsyId, requestedBiopsy]);
  const {
    data: catalog,
    error: catalogError,
  } = useSWR<DicomCatalog>(dicomCatalogUrl, fetchDicomCatalog, {
    revalidateOnFocus: false,
  });

  const renderableSeries = useMemo(
    () => catalog?.series.filter(isRenderableSeries) ?? [],
    [catalog],
  );

  const displaySeries = useMemo(
    () =>
      requestedBiopsy
        ? renderableSeries.filter((series) => matchesBiopsySeries(series, requestedBiopsy))
        : renderableSeries,
    [renderableSeries, requestedBiopsy],
  );

  const preferredSeriesId = useMemo(() => {
    const requestedBiopsySeries = findSeriesForBiopsy(
      displaySeries,
      initialBiopsyId,
      diagnosticStudies,
    );
    const preferred =
      requestedBiopsySeries ??
      findSeriesForBiopsy(renderableSeries, "biopsy-2026-04-10", diagnosticStudies) ??
      renderableSeries[0];
    return preferred?.id ?? null;
  }, [diagnosticStudies, displaySeries, initialBiopsyId, renderableSeries]);

  const selectedSeriesSummary = useMemo(() => {
    const id = selectedSeriesId ?? preferredSeriesId;
    if (!id) return null;
    return (
      displaySeries.find((series) => matchesSeriesIdentifier(series, id)) ??
      displaySeries.find((series) => series.id === preferredSeriesId) ??
      null
    );
  }, [displaySeries, preferredSeriesId, selectedSeriesId]);
  const selectedSeriesImagesUrl = useMemo(() => {
    if (!selectedSeriesSummary?.seriesKey || selectedSeriesSummary.images.length > 0) {
      return null;
    }
    return `/api/dicom/series?key=${encodeURIComponent(selectedSeriesSummary.seriesKey)}`;
  }, [selectedSeriesSummary]);
  const {
    data: selectedSeriesImages,
    error: selectedSeriesImagesError,
    isLoading: selectedSeriesImagesLoading,
  } = useSWR<DicomSeriesImagesResponse>(
    selectedSeriesImagesUrl,
    fetchDicomSeriesImages,
    { revalidateOnFocus: false },
  );
  const selectedSeries = useMemo(() => {
    if (!selectedSeriesSummary) return null;
    if (!selectedSeriesImages) return selectedSeriesSummary;
    return { ...selectedSeriesSummary, images: selectedSeriesImages.images };
  }, [selectedSeriesImages, selectedSeriesSummary]);

  const selectedBiopsy = useMemo(
    () => findBiopsyForSeries(selectedSeries, diagnosticStudies) ?? requestedBiopsy,
    [diagnosticStudies, requestedBiopsy, selectedSeries],
  );
  // The image deep-link applies only once the route-target stack is the one
  // loading; provisional stacks picked before study metadata resolves must not
  // consume it or rewrite the URL.
  const selectedSeriesBiopsy = useMemo(
    () => findBiopsyForSeries(selectedSeries, diagnosticStudies),
    [diagnosticStudies, selectedSeries],
  );
  const deepLinkTargetReady =
    initialBiopsyId === null ||
    (requestedBiopsy !== null && selectedSeriesBiopsy?.id === requestedBiopsy.id);
  const deepLinkTargetReadyRef = useRef(deepLinkTargetReady);
  deepLinkTargetReadyRef.current = deepLinkTargetReady;
  const selectedReportLink = selectedBiopsy
    ? getPrimaryReportLink(selectedBiopsy)
    : null;

  const activeStack = useMemo<ActiveStack | null>(() => {
    if (!selectedSeries) return null;

    return {
      id: selectedSeries.seriesKey ?? selectedSeries.id,
      title: selectedSeries.label,
      source: selectedSeries.root === "vercel-blob" ? "blob" : "local",
      modality: selectedSeries.modality,
      studyDate: selectedSeries.studyDate,
      directory: selectedSeries.relativeDirectory,
      decodedBytes: selectedSeries.images.reduce(
        (total, image) =>
          total +
          (image.rows && image.columns ? image.rows * image.columns * 2 : image.byteLength * 2),
        0,
      ),
      images: selectedSeries.images.map((image, index) => ({
        imageId: `wadouri:${image.imageId}`,
        label: image.instanceNumber ? `#${image.instanceNumber}` : `Slice ${index + 1}`,
        fileName: image.fileName,
        relativePath: image.relativePath,
        byteLength: image.byteLength,
        instanceNumber: image.instanceNumber,
        dimensions:
          image.rows && image.columns ? `${image.columns} x ${image.rows}` : null,
      })),
    };
  }, [selectedSeries]);

  const currentImage = activeStack?.images[sliceIndex] ?? activeStack?.images[0] ?? null;
  const loadingImage =
    loadingImageIndex !== null ? activeStack?.images[loadingImageIndex] : null;
  const activeStackId = activeStack?.id ?? null;
  const activeStackImageCount = activeStack?.images.length ?? 0;
  const activeStackLoaded = Boolean(
    activeStackId && activeStackImageCount > 0 && loadedStackId === activeStackId,
  );
  const displayError =
    error ??
    (selectedSeriesImagesError instanceof Error
      ? selectedSeriesImagesError.message
      : selectedSeriesImagesError
        ? "Could not load DICOM series"
        : null) ??
    (catalogError instanceof Error
      ? catalogError.message
      : catalogError
        ? "Could not load DICOM catalog"
        : null);
  const catalogLoading = catalog === undefined && catalogError === undefined;
  const catalogMissing =
    catalog !== undefined && catalog.root === null && catalogError === undefined;

  const applyToolMode = useCallback((mode: ToolMode) => {
    const modules = modulesRef.current;
    const toolGroup = modules?.tools.ToolGroupManager.getToolGroup(toolGroupId.current);
    if (!modules || !toolGroup) return;

    const { MouseBindings } = modules.tools.Enums;
    const oneFingerDrag = { numTouchPoints: 1 };
    const twoFingerPinchOrDrag = { numTouchPoints: 2 };
    const primaryTool =
      mode === "window"
        ? modules.tools.WindowLevelTool.toolName
        : mode === "pan"
          ? modules.tools.PanTool.toolName
          : modules.tools.ZoomTool.toolName;

    toolGroup.setToolPassive(modules.tools.WindowLevelTool.toolName, {
      removeAllBindings: true,
    });
    toolGroup.setToolPassive(modules.tools.PanTool.toolName, {
      removeAllBindings: true,
    });
    toolGroup.setToolPassive(modules.tools.ZoomTool.toolName, {
      removeAllBindings: true,
    });

    toolGroup.setToolActive(primaryTool, {
      bindings: [{ mouseButton: MouseBindings.Primary }, oneFingerDrag],
    });
    toolGroup.setToolActive(modules.tools.PanTool.toolName, {
      bindings:
        mode === "pan"
          ? [
              { mouseButton: MouseBindings.Primary },
              oneFingerDrag,
              { mouseButton: MouseBindings.Secondary },
            ]
          : [{ mouseButton: MouseBindings.Secondary }],
    });
    toolGroup.setToolActive(modules.tools.ZoomTool.toolName, {
      bindings:
        mode === "zoom"
          ? [
              { mouseButton: MouseBindings.Primary },
              oneFingerDrag,
              { mouseButton: MouseBindings.Auxiliary },
              twoFingerPinchOrDrag,
            ]
          : [{ mouseButton: MouseBindings.Auxiliary }, twoFingerPinchOrDrag],
    });
    toolGroup.setToolActive(modules.tools.StackScrollTool.toolName, {
      bindings: [{ mouseButton: MouseBindings.Wheel }],
    });
  }, []);

  useEffect(() => {
    const initialImageIndex = readInitialImageIndexFromLocation();
    if (initialImageIndexRef.current === null && initialImageIndex !== null) {
      initialImageIndexRef.current = initialImageIndex;
    }
  }, []);

  useEffect(() => {
    toolModeRef.current = toolMode;
    applyToolMode(toolMode);
  }, [applyToolMode, toolMode]);

  useEffect(() => {
    let cancelled = false;

    async function loadRuntime() {
      try {
        const modules = await ensureCornerstoneModules();
        if (cancelled) return;
        modulesRef.current = modules;
        setCornerstoneModules(modules);
      } catch (caught) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "Could not initialize viewer");
      }
    }

    void loadRuntime();

    return () => {
      cancelled = true;
    };
  }, []);

  const setViewportElementNode = useCallback((node: HTMLDivElement | null) => {
    viewportElementRef.current = node;
    setViewportNode(node);
  }, []);

  useEffect(() => {
    const element = viewportNode;
    const stack = activeStack;
    const loadedModules = cornerstoneModules;
    if (!element || !stack?.images.length || !loadedModules) return;
    const viewportElement = element;
    const currentStack = stack;
    const modules = loadedModules;

    let cancelled = false;
    const imageIds = currentStack.images.map((image) => image.imageId);
    const { cache, imageLoader } = modules.core;
    const isCached = (imageId: string) =>
      cache.isLoaded(imageId) || Boolean(cache.getImageLoadObject(imageId));
    const plan = chooseDicomPrefetchPlan(
      browserDicomPrefetchEnvironment(currentStack.decodedBytes),
    );
    const metrics = createDicomViewerMetrics({
      strategy: plan.name,
      modality: currentStack.modality,
      stackSize: imageIds.length,
    });
    const prefetcher = createDicomStackPrefetcher({
      imageIds,
      plan,
      isCached,
      load: (imageId) => imageLoader.loadAndCacheImage(imageId),
      onComplete: () => metrics.fullyCached(),
    });
    metricsRef.current = metrics;
    prefetcherRef.current = prefetcher;
    window.__oncobaseDicomViewerMetrics = () => {
      metrics.setCachedSlices(prefetcher.progress().cached);
      return metrics.summary();
    };
    let reported = false;
    const report = () => {
      if (reported || metrics.summary().firstImageMs === null) return;
      reported = true;
      metrics.setCachedSlices(prefetcher.progress().cached);
      onPerformanceReportRef.current?.(metrics.summary());
    };
    const onPageHidden = () => {
      if (document.visibilityState === "hidden") report();
    };
    document.addEventListener("visibilitychange", onPageHidden);
    window.addEventListener("pagehide", report);
    const progressTimer = window.setInterval(() => {
      const progress = prefetcher.progress();
      setCacheProgress((current) =>
        current?.cached === progress.cached && current.total === progress.total
          ? current
          : progress,
      );
    }, 250);

    const onNewImage = (event: Event) => {
      const detail = (event as CustomEvent<{ imageIdIndex: number }>).detail;
      if (typeof detail?.imageIdIndex === "number") {
        metrics.shown(detail.imageIdIndex);
        prefetcher.setFocus(detail.imageIdIndex);
        sliceIndexRef.current = detail.imageIdIndex;
        setSliceIndex(detail.imageIdIndex);
        setLoadingImageIndex(null);
      }
    };
    // Wheel scrolling moves the viewport directly (StackScrollTool), without
    // showImage; the scroll event carries the slice the user asked for.
    const onScroll = (event: Event) => {
      const detail = (event as CustomEvent<{ newImageIdIndex: number; imageId: string }>).detail;
      if (typeof detail?.newImageIdIndex !== "number") return;
      metrics.intent(detail.newImageIdIndex, isCached(detail.imageId), "wheel");
      prefetcher.setFocus(detail.newImageIdIndex);
    };
    const onViewportChanged = () => {
      if (viewportRevisionFrameRef.current) return;
      viewportRevisionFrameRef.current = window.requestAnimationFrame(() => {
        viewportRevisionFrameRef.current = 0;
        setViewportRevision((current) => current + 1);
      });
    };
    viewportElement.addEventListener(
      modules.core.Enums.Events.STACK_NEW_IMAGE,
      onNewImage,
    );
    viewportElement.addEventListener(
      modules.core.Enums.Events.STACK_VIEWPORT_SCROLL,
      onScroll,
    );
    viewportElement.addEventListener(
      modules.core.Enums.Events.CAMERA_MODIFIED,
      onViewportChanged,
    );
    viewportElement.addEventListener(
      modules.core.Enums.Events.IMAGE_RENDERED,
      onViewportChanged,
    );

    async function loadStack() {
      setError(null);
      setLoadedStackId(null);
      try {
        const { core, tools } = modules;
        let renderingEngine = renderingEngineRef.current;
        if (!renderingEngine) {
          renderingEngine = new core.RenderingEngine(renderingEngineId.current);
          renderingEngine.enableElement({
            viewportId: viewportId.current,
            type: core.Enums.ViewportType.STACK,
            element: viewportElement,
            defaultOptions: {
              background: [0, 0, 0],
            },
          });
          renderingEngineRef.current = renderingEngine;
        }

        let toolGroup = tools.ToolGroupManager.getToolGroup(toolGroupId.current);
        if (!toolGroup) {
          toolGroup = tools.ToolGroupManager.createToolGroup(toolGroupId.current);
          toolGroup?.addTool(tools.WindowLevelTool.toolName);
          toolGroup?.addTool(tools.PanTool.toolName);
          toolGroup?.addTool(tools.ZoomTool.toolName);
          toolGroup?.addTool(tools.StackScrollTool.toolName);
          toolGroup?.addViewport(viewportId.current, renderingEngineId.current);
        }

        applyToolMode(toolModeRef.current);

        const viewport = renderingEngine.getViewport(
          viewportId.current,
        ) as InstanceType<CornerstoneCore["StackViewport"]>;
        viewportRef.current = viewport;

        const requestedInitialIndex = deepLinkTargetReadyRef.current
          ? (initialImageIndexRef.current ?? readInitialImageIndexFromLocation())
          : null;
        const initialIndex =
          requestedInitialIndex !== null
            ? clampImageIndex(requestedInitialIndex, imageIds.length)
            : imageIds.length > 1
              ? Math.floor(imageIds.length / 2)
              : 0;
        await waitForElementSize(viewportElement);
        if (cancelled) return;
        setLoadingImageIndex(initialIndex);
        // Start the first slice and its neighbours together rather than
        // waiting for setStack to finish the first one alone.
        prefetcher.setFocus(initialIndex);
        await viewport.setStack(imageIds, initialIndex);
        if (cancelled) return;
        metrics.firstImage();

        renderingEngine.resize(true, false);
        viewport.resetCamera();
        viewport.resetProperties();
        viewport.render();
        window.requestAnimationFrame(() => {
          if (cancelled) return;
          renderingEngine.resize(true, true);
          viewport.render();
        });

        setSliceIndex(initialIndex);
        sliceIndexRef.current = initialIndex;
        setLoadingImageIndex(null);
        setLoadedStackId(currentStack.id);
        if (deepLinkTargetReadyRef.current) {
          initialImageIndexRef.current = null;
        }
        setIsInverted(false);

      } catch (caught) {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : "Could not initialize viewer");
      }
    }

    loadStack();

    return () => {
      cancelled = true;
      report();
      prefetcher.stop();
      metrics.dispose();
      window.clearInterval(progressTimer);
      document.removeEventListener("visibilitychange", onPageHidden);
      window.removeEventListener("pagehide", report);
      if (prefetcherRef.current === prefetcher) prefetcherRef.current = null;
      if (metricsRef.current === metrics) metricsRef.current = null;
      if (window.__oncobaseDicomViewerMetrics) window.__oncobaseDicomViewerMetrics = () => null;
      setCacheProgress(null);
      if (viewportRevisionFrameRef.current) {
        window.cancelAnimationFrame(viewportRevisionFrameRef.current);
        viewportRevisionFrameRef.current = 0;
      }
      viewportElement.removeEventListener(
        modules.core.Enums.Events.STACK_NEW_IMAGE,
        onNewImage,
      );
      viewportElement.removeEventListener(
        modules.core.Enums.Events.STACK_VIEWPORT_SCROLL,
        onScroll,
      );
      viewportElement.removeEventListener(
        modules.core.Enums.Events.CAMERA_MODIFIED,
        onViewportChanged,
      );
      viewportElement.removeEventListener(
        modules.core.Enums.Events.IMAGE_RENDERED,
        onViewportChanged,
      );
    };
  }, [activeStack, applyToolMode, cornerstoneModules, viewportNode]);

  useEffect(() => {
    const element = viewportNode;
    if (!element) return;

    let resizeFrame = 0;
    const observer = new ResizeObserver(() => {
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
      resizeFrame = window.requestAnimationFrame(() => {
        renderingEngineRef.current?.resize(true, true);
        viewportRef.current?.render();
      });
    });
    observer.observe(element);
    return () => {
      if (resizeFrame) window.cancelAnimationFrame(resizeFrame);
      observer.disconnect();
    };
  }, [viewportNode]);

  useEffect(() => {
    const currentToolGroupId = toolGroupId.current;
    return () => {
      const modules = modulesRef.current;
      if (modules) {
        modules.tools.ToolGroupManager.destroyToolGroup(currentToolGroupId);
      }
      renderingEngineRef.current?.destroy();
    };
  }, []);

  const showImage = useCallback(
    async (nextIndex: number, source: DicomIntentSource = "key") => {
      const images = activeStack?.images;
      const count = images?.length ?? 0;
      const viewport = viewportRef.current;
      if (!viewport || !images || count === 0) return;
      const clamped = Math.max(0, Math.min(nextIndex, count - 1));
      if (clamped === sliceIndexRef.current) return;
      const imageIdToShow = images[clamped]!.imageId;
      const cache = modulesRef.current?.core.cache;
      metricsRef.current?.intent(
        clamped,
        Boolean(cache?.isLoaded(imageIdToShow)),
        source,
      );
      prefetcherRef.current?.setFocus(clamped);

      const requestId = imageRequestIdRef.current + 1;
      imageRequestIdRef.current = requestId;
      setLoadingImageIndex(clamped);
      setError(null);

      try {
        const imageId = await viewport.setImageIdIndex(clamped);
        if (imageRequestIdRef.current !== requestId) return;
        sliceIndexRef.current = clamped;
        setSliceIndex(clamped);
        setLoadingImageIndex(null);
        viewport.render();

        return imageId;
      } catch (caught) {
        if (imageRequestIdRef.current !== requestId) return;
        setLoadingImageIndex(null);
        setError(caught instanceof Error ? caught.message : "Could not load image");
      }
    },
    [activeStack],
  );

  // Apply a still-pending deep-link index once the target stack is loaded —
  // covers the ordering where the provisional stack was already the target.
  useEffect(() => {
    if (!deepLinkTargetReady || !activeStackLoaded) return;
    const pending = initialImageIndexRef.current;
    if (pending === null) return;
    initialImageIndexRef.current = null;
    void showImage(pending, "link");
  }, [activeStackLoaded, deepLinkTargetReady, requestedBiopsy, selectedSeriesBiopsy, showImage]);

  useEffect(() => {
    if (!activeStackLoaded || !activeStackId) return;
    if (initialImageIndexRef.current !== null) return;
    const nextUrl = currentImageShareUrl(
      activeStackId,
      sliceIndex,
      selectedAnnotationId,
    );
    if (nextUrl !== window.location.href) {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  }, [activeStackId, activeStackLoaded, selectedAnnotationId, sliceIndex]);

  useEffect(() => {
    if (!isPlaying || !activeStack?.images.length) return;
    const timer = window.setInterval(() => {
      const count = activeStack.images.length;
      void showImage((sliceIndexRef.current + 1) % count, "play");
    }, 180);
    return () => window.clearInterval(timer);
  }, [activeStack?.images.length, isPlaying, showImage]);

  function resetViewport() {
    const viewport = viewportRef.current;
    if (!viewport) return;
    viewport.resetCamera();
    viewport.resetProperties();
    viewport.render();
    setIsInverted(false);
  }

  function toggleInvert() {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const next = !isInverted;
    viewport.setProperties({ invert: next });
    viewport.render();
    setIsInverted(next);
  }

  const imageShortcutsActive = () =>
    Boolean(activeStack?.images.length) && focusAllowsViewerShortcut();
  const nextImage = () => void showImage(sliceIndexRef.current + 1);
  const previousImage = () => void showImage(sliceIndexRef.current - 1);
  const imageShortcut = { repeat: true, when: imageShortcutsActive };
  useShortcut("arrowright", nextImage, { ...imageShortcut, description: "Next image" });
  useShortcut("arrowdown", nextImage, { ...imageShortcut, description: "Next image" });
  useShortcut("arrowleft", previousImage, { ...imageShortcut, description: "Previous image" });
  useShortcut("arrowup", previousImage, { ...imageShortcut, description: "Previous image" });
  useShortcut("space", () => setIsPlaying((value) => !value), {
    description: "Play or pause cine",
    when: imageShortcutsActive,
  });

  useEffect(() => {
    const query = window.matchMedia("(max-width: 1023px), (max-height: 560px)");
    const syncCompactLayout = () => {
      if (query.matches) {
        setStackRailOpen(false);
      }
    };

    syncCompactLayout();
    query.addEventListener("change", syncCompactLayout);
    return () => query.removeEventListener("change", syncCompactLayout);
  }, []);

  const hasStack = Boolean(activeStack?.images.length);
  const selectSeries = useCallback((seriesId: string, closeMobileSheet = false) => {
    setSelectedSeriesId(seriesId);
    setIsPlaying(false);
    if (closeMobileSheet) setMobileStudySheetOpen(false);
  }, []);
  const openMobileStudySheet = useCallback((tab: "series" | "report" = "series") => {
    setMobileStudyTab(tab);
    setMobileStudySheetOpen(true);
  }, []);
  const handleAnnotationEditorOpenChange = useCallback((open: boolean) => {
    setAnnotationEditorOpen(open);
    if (open) setStackRailOpen(true);
  }, []);
  const setAnnotationEditorRailNode = useCallback((node: HTMLDivElement | null) => {
    setAnnotationEditorPortalElement(node);
  }, []);
  const collapseGuardrails = () => {
    setSidebarWidth?.(0);
    setStackRailOpen(false);
  };
  const shareCurrentImage = useCallback(async () => {
    if (!activeStackLoaded || !activeStackId) return;
    const shareUrl = currentImageShareUrl(
      activeStackId,
      sliceIndex,
      selectedAnnotationId,
    );
    try {
      await copyTextToClipboard(shareUrl);
      setShareState("copied");
      window.setTimeout(() => setShareState("idle"), 1600);
    } catch {
      setShareState("error");
      window.setTimeout(() => setShareState("idle"), 2200);
    }
  }, [activeStackId, activeStackLoaded, selectedAnnotationId, sliceIndex]);
  const annotationCoordinateAdapter = useMemo<AnnotationCoordinateAdapter | null>(
    () => {
      // Refresh after Cornerstone camera, resize, and image-render events.
      void viewportRevision;
      const viewport = viewportRef.current;
      const element = viewportElementRef.current;
      if (!viewport || !element) return null;
      return {
        canvasToWorld(point) {
          const rect = element.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return null;
          const world = viewport.canvasToWorld([
            point.x * rect.width,
            point.y * rect.height,
          ]);
          return world && world.length === 3
            ? [world[0], world[1], world[2]]
            : null;
        },
        worldToCanvas(world) {
          const rect = element.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return null;
          const canvas = viewport.worldToCanvas(world);
          return canvas && canvas.length === 2
            ? { x: canvas[0] / rect.width, y: canvas[1] / rect.height }
            : null;
        },
      };
    },
    [viewportRevision],
  );
  // Rails hold their pixel widths when the window resizes or a rail opens or
  // closes, so the image takes the difference, as the old fixed grid did.
  useEffect(() => {
    const group = layoutRef.current;
    if (!group) return;
    const pinRails = () => {
      if (isLg) railLayout.resize(DICOM_SERIES_PANEL_ID, `${seriesRailWidth}px`);
      if (isXl && stackRailOpen) railLayout.resize(DICOM_STACK_PANEL_ID, `${stackRailWidth}px`);
    };
    pinRails();
    const observer = new ResizeObserver(pinRails);
    observer.observe(group);
    return () => observer.disconnect();
  }, [isLg, isXl, railLayout, seriesRailWidth, stackRailOpen, stackRailWidth]);

  // Rails keep their pixel widths across visits; the layout reports percentages.
  const saveRailWidths = useCallback(
    (layout: number[]) => {
      const groupWidth = layoutRef.current?.getBoundingClientRect().width ?? 0;
      if (groupWidth <= 0) return;
      const toPixels = (percent: number | undefined) =>
        percent === undefined ? null : Math.round((percent * groupWidth) / 100);
      if (isLg) {
        const width = toPixels(layout[0]);
        if (width !== null) {
          setSeriesRailWidth(width);
          persistDicomRailWidth("series", width);
        }
      }
      if (isXl && stackRailOpen) {
        const width = toPixels(layout.at(-1));
        if (width !== null) {
          setStackRailWidth(width);
          persistDicomRailWidth("stack", width);
        }
      }
    },
    [isLg, isXl, stackRailOpen],
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#0b0d0f] text-zinc-100">
      <Resizable
        className="flex min-h-0 flex-1"
        data-dicom-viewer-layout
        controller={railLayout}
        onLayoutCommit={saveRailWidths}
        ref={layoutRef}
      >
        {isLg ? (
        <ResizablePanel
          className="relative min-h-0 border-r border-white/10 bg-[#11151a]"
          data-test-id="dicom-series-panel"
          defaultSize={`${seriesRailWidth}px`}
          id={DICOM_SERIES_PANEL_ID}
          maxSize={`${DICOM_SERIES_RAIL_MAX_WIDTH}px`}
          minSize={`${DICOM_SERIES_RAIL_MIN_WIDTH}px`}
          render={<aside />}
        >
          <div className="flex h-full min-h-0 flex-col">
            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold tracking-wide text-zinc-300 uppercase">
                  Series
                </h2>
                <div className="flex items-center gap-1.5">
                  <Badge variant="outline" className="border-white/15 text-zinc-300">
                    {displaySeries.length}
                  </Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1.5 px-2 text-zinc-300 hover:bg-white/10"
                    onClick={collapseGuardrails}
                    title="Collapse diagnostics and stack rails"
                    data-test-id="dicom-collapse-guardrails"
                  >
                    <PanelLeftClose className="size-4" />
                    Rails
                  </Button>
                </div>
              </div>

              {catalogLoading ? (
                <div
                  className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-zinc-300"
                  role="status"
                  data-test-id="dicom-series-catalog-loading"
                >
                  <div className="flex items-center gap-2">
                    <div className="size-4 animate-spin rounded-full border-2 border-white/15 border-t-emerald-300" />
                    Loading DICOM studies…
                  </div>
                </div>
              ) : null}

              <div className="space-y-2">
                {displaySeries.map((series) => {
                  const selected = selectedSeries?.id === series.id;
                  return (
                    <button
                      key={series.id}
                      className={cn(
                        "w-64 shrink-0 rounded-lg border p-2.5 text-left transition-colors sm:w-72 lg:w-full lg:p-3",
                        selected
                          ? "border-sky-400/50 bg-sky-400/10"
                          : "border-white/10 bg-white/[0.03] hover:border-white/20 hover:bg-white/[0.06]",
                      )}
                      onClick={() => {
                        selectSeries(series.id);
                      }}
                    >
                      <div className="flex items-start gap-2">
                        <ImageIcon className="mt-0.5 size-4 shrink-0 text-zinc-400" />
                        <div className="min-w-0 flex-1">
                          <div className="line-clamp-2 text-sm font-medium text-zinc-100">
                            {formatSeriesCardLabel(series)}
                          </div>
                        </div>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <Badge
                          variant="outline"
                          className="border-white/15 text-zinc-300"
                        >
                          {seriesImageCount(series)} images
                        </Badge>
                      </div>
                    </button>
                  );
                })}
              </div>

              {catalog?.root && catalog.series.length > 0 && displaySeries.length === 0 ? (
                <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-100">
                  {requestedBiopsy
                    ? "No image series matched this biopsy."
                    : "The catalog only has non-image DICOM objects right now."}
                </div>
              ) : null}

              {catalogMissing ? (
                <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-100">
                  No DICOM catalog was found.
                </div>
              ) : null}
            </div>

            {selectedReportLink && selectedBiopsy ? (
              <div className="shrink-0 px-3 pb-3">
                <a
                  href={selectedReportLink.href}
                  className="block rounded-lg border border-emerald-300/35 bg-emerald-300/10 p-3 text-left transition-colors hover:border-emerald-200/60 hover:bg-emerald-300/15"
                  data-test-id="dicom-pathology-report-link"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-emerald-50">
                    <FileText className="size-4 shrink-0 text-emerald-200" />
                    <span>{selectedReportLink.label}</span>
                  </div>
                  <div className="mt-2 text-xs leading-5 text-emerald-100/80">
                    {selectedBiopsy.title}
                  </div>
                  <div className="mt-1 text-xs font-medium text-emerald-100">
                    Open canonical report
                  </div>
                </a>
              </div>
            ) : null}
          </div>
        </ResizablePanel>
        ) : null}
        {isLg ? <DicomRailResizeHandle label="Resize series rail" rail="series" /> : null}

        <ResizablePanel
          className="flex min-h-0 min-w-0 flex-col bg-black"
          id="dicom-main-panel"
          minSize="320px"
          render={<main />}
        >
          <div
            className="relative min-h-[260px] flex-1 touch-none outline-none select-none sm:min-h-[420px] max-lg:landscape:min-h-0"
            onContextMenu={(event) => event.preventDefault()}
            aria-label="DICOM image viewport"
            data-test-id="dicom-viewport-frame"
          >
            <div
              ref={setViewportElementNode}
              className="absolute inset-0 touch-none bg-black select-none"
              data-test-id="dicom-cornerstone-viewport"
              data-testid="dicom-cornerstone-viewport"
            />
            <Button
              variant="outline"
              size="icon"
              className="absolute top-3 right-3 z-10 border-white/15 bg-black/70 text-zinc-100 shadow-lg backdrop-blur hover:bg-black/85"
              onClick={shareCurrentImage}
              disabled={!activeStackLoaded}
              title={
                shareState === "copied"
                  ? "Copied current image URL"
                  : shareState === "error"
                    ? "Unable to copy current image URL"
                    : "Copy current image URL"
              }
              aria-label={
                shareState === "copied"
                  ? "Copied current image URL"
                  : "Copy current image URL"
              }
              data-test-id="dicom-share-current-image"
            >
              {shareState === "copied" ? (
                <Check className="size-4" />
              ) : (
                <Share2 className="size-4" />
              )}
            </Button>
            <DicomAnnotationLayer
              coordinateAdapter={annotationCoordinateAdapter}
              currentImage={currentImage}
              disabled={
                !hasStack ||
                loadingImageIndex !== null ||
                toolMode === "pan" ||
                toolMode === "zoom"
              }
              editorPortalElement={annotationEditorPortalElement}
              onSelectedAnnotationChange={setSelectedAnnotationId}
              onEditorOpenChange={handleAnnotationEditorOpenChange}
              requestedAnnotationId={selectedAnnotationId}
              series={activeStack}
            />
            {catalogLoading || selectedSeriesImagesLoading ? (
              <div className="absolute inset-0 flex items-center justify-center bg-black/80 px-6 text-center">
                <div className="max-w-sm">
                  <div className="mx-auto mb-4 size-8 animate-spin rounded-full border-2 border-white/15 border-t-emerald-300" />
                  <div className="text-sm font-medium text-zinc-200">
                    {catalogLoading ? "Loading DICOM catalog." : "Loading DICOM series."}
                  </div>
                </div>
              </div>
            ) : !hasStack ? (
              <div className="absolute inset-0 flex items-center justify-center bg-black/80 px-6 text-center">
                <div className="max-w-sm">
                  <ScanSearch className="mx-auto mb-4 size-10 text-zinc-500" />
                  <div className="text-sm font-medium text-zinc-200">
                    Select a DICOM series.
                  </div>
                </div>
              </div>
            ) : null}
            {loadingImageIndex !== null ? (
              <div
                className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35 px-6 text-center backdrop-blur-[1px]"
                aria-live="polite"
                data-test-id="dicom-image-loading"
                data-testid="dicom-image-loading"
              >
                <div className="rounded-lg border border-white/10 bg-black/80 px-4 py-3 shadow-lg">
                  <div className="mx-auto mb-3 size-7 animate-spin rounded-full border-2 border-white/20 border-t-emerald-300" />
                  <div className="text-sm font-medium text-zinc-100">
                    Loading image {loadingImageIndex + 1}
                  </div>
                  <div className="mt-1 max-w-56 truncate text-xs text-zinc-400">
                    {loadingImage?.fileName ?? activeStack?.title}
                  </div>
                </div>
              </div>
            ) : null}
            {displayError ? (
              <div className="absolute right-3 bottom-3 max-w-md rounded-lg border border-red-400/30 bg-red-950/80 p-3 text-sm text-red-100 shadow-lg">
                {displayError}
              </div>
            ) : null}
          </div>

          <div
            className="flex shrink-0 flex-col gap-1 border-t border-white/10 bg-[#0d1013] px-2 py-1.5 sm:px-3 sm:py-2 lg:flex-row lg:items-center lg:gap-2 max-lg:order-first max-lg:border-t-0 max-lg:border-b max-lg:landscape:flex-row max-lg:landscape:items-center max-lg:landscape:gap-1.5"
            data-test-id="dicom-controls"
          >
            <div
              className="flex shrink-0 items-center gap-1 overflow-x-auto"
              data-test-id="dicom-tools-row"
            >
              <ToolModeGroup onToolModeChange={setToolMode} toolMode={toolMode} />
              <Button
                variant="outline"
                size="sm"
                className="border-white/15 bg-white/5 px-2 text-zinc-300 hover:bg-white/10 sm:px-3"
                onClick={toggleInvert}
                disabled={!hasStack}
              >
                Invert
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="text-zinc-300 hover:bg-white/10"
                onClick={resetViewport}
                disabled={!hasStack}
                title="Reset viewport"
              >
                <RotateCcw className="size-4" />
              </Button>
            </div>

            <div
              className="flex min-w-0 flex-1 items-center gap-1"
              data-test-id="dicom-cine-row"
            >
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 text-zinc-300 hover:bg-white/10"
                onClick={() => void showImage(sliceIndex - 1)}
                disabled={!hasStack || sliceIndex <= 0}
                title="Previous image"
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 text-zinc-300 hover:bg-white/10"
                onClick={() => setIsPlaying((value) => !value)}
                disabled={!hasStack}
                title={isPlaying ? "Pause cine" : "Play cine"}
              >
                {isPlaying ? <Pause className="size-4" /> : <Play className="size-4" />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0 text-zinc-300 hover:bg-white/10"
                onClick={() => void showImage(sliceIndex + 1)}
                disabled={!hasStack || sliceIndex >= (activeStack?.images.length ?? 1) - 1}
                title="Next image"
              >
                <ChevronRight className="size-4" />
              </Button>
              <div className="relative min-w-24 flex-1 px-1 sm:min-w-36 sm:px-2">
                <RangeSlider
                  disabled={!hasStack}
                  label="Image"
                  max={Math.max(0, (activeStack?.images.length ?? 1) - 1)}
                  min={0}
                  onValueChange={(index) => void showImage(index, "slider")}
                  value={loadingImageIndex ?? sliceIndex}
                  valueText={(index) => `Image ${index + 1} of ${activeStack?.images.length ?? 0}`}
                />
                {hasStack && cacheProgress && cacheProgress.total > 0 ? (
                  <div
                    className="pointer-events-none absolute inset-x-1 -bottom-1 h-0.5 overflow-hidden rounded-full bg-white/10 sm:inset-x-2"
                    data-test-id="dicom-cache-progress"
                    role="progressbar"
                    aria-label="Images loaded"
                    aria-valuemin={0}
                    aria-valuemax={cacheProgress.total}
                    aria-valuenow={cacheProgress.cached}
                    title={`${cacheProgress.cached} of ${cacheProgress.total} images loaded`}
                  >
                    <div
                      className="h-full bg-emerald-400/60 transition-[width] duration-200"
                      style={{ width: `${(cacheProgress.cached / cacheProgress.total) * 100}%` }}
                    />
                  </div>
                ) : null}
              </div>
              <div className="shrink-0 font-mono text-xs text-zinc-400">
                <span data-test-id="dicom-slice-counter">
                  {hasStack
                    ? `${(loadingImageIndex ?? sliceIndex) + 1} / ${activeStack?.images.length}`
                    : "0 / 0"}
                </span>
              </div>
              <div className="hidden min-w-0 max-w-64 truncate text-xs text-zinc-500 lg:block xl:hidden">
                {currentImage?.fileName ?? activeStack?.title ?? ""}
              </div>
            </div>
          </div>
        </ResizablePanel>

        {isXl ? (stackRailOpen ? (
          <>
          <DicomRailResizeHandle label="Resize stack rail" rail="stack" />
          <ResizablePanel
            className="relative min-h-0 border-l border-white/10 bg-[#11151a]"
            data-test-id="dicom-stack-panel"
            defaultSize={`${stackRailWidth}px`}
            id={DICOM_STACK_PANEL_ID}
            maxSize={`${DICOM_STACK_RAIL_MAX_WIDTH}px`}
            minSize={`${DICOM_STACK_RAIL_MIN_WIDTH}px`}
            render={<aside />}
          >
            <div className="h-full min-h-0 overflow-y-auto">
              <div className="space-y-5 p-4">
                {annotationEditorOpen ? (
                  <section data-test-id="dicom-annotation-editor-rail">
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-zinc-300 uppercase">
                        <SlidersHorizontal className="size-4" />
                        Edit
                      </div>
                      <Toggle
                        aria-label="Collapse editor rail"
                        className={buttonClassName({ size: "icon-sm", variant: "ghost" }, "text-zinc-300 hover:bg-white/10")}
                        data-test-id="dicom-toggle-stack-rail"
                        onPressedChange={setStackRailOpen}
                        pressed={stackRailOpen}
                        title="Collapse editor rail"
                      >
                        <PanelRightClose aria-hidden="true" className="size-4" />
                      </Toggle>
                    </div>
                    <div ref={setAnnotationEditorRailNode} />
                  </section>
                ) : (
                  <>
                    <section data-test-id="dicom-stack-metadata">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-zinc-300 uppercase">
                          <Info className="size-4" />
                          Stack
                        </div>
                        <Toggle
                          aria-label="Collapse stack rail"
                          className={buttonClassName({ size: "icon-sm", variant: "ghost" }, "text-zinc-300 hover:bg-white/10")}
                          data-test-id="dicom-toggle-stack-rail"
                          onPressedChange={setStackRailOpen}
                          pressed={stackRailOpen}
                          title="Collapse stack rail"
                        >
                          <PanelRightClose aria-hidden="true" className="size-4" />
                        </Toggle>
                      </div>
                      <dl className="space-y-3 text-sm">
                        <MetaRow label="Title" value={activeStack?.title} multiline />
                        <MetaRow label="Source" value={activeStack?.source} />
                        <MetaRow label="Date" value={activeStack?.studyDate} />
                        <MetaRow label="Modality" value={activeStack?.modality} />
                        <MetaRow label="Directory" value={activeStack?.directory} multiline />
                      </dl>
                    </section>

                    <section>
                      <div className="mb-3 text-xs font-semibold tracking-wide text-zinc-300 uppercase">
                        Current Image
                      </div>
                      <dl className="space-y-3 text-sm">
                        <MetaRow label="File" value={currentImage?.fileName} />
                        <MetaRow
                          label="Instance"
                          value={currentImage?.instanceNumber?.toString()}
                        />
                        <MetaRow label="Dimensions" value={currentImage?.dimensions} />
                        <MetaRow
                          label="Size"
                          value={
                            currentImage?.byteLength
                              ? formatBytes(currentImage.byteLength)
                              : undefined
                          }
                        />
                      </dl>
                      <div className="mt-3 min-h-[calc(2lh+18px)] break-all rounded-lg border border-white/10 bg-black/30 p-2 font-mono text-[11px] text-zinc-500">
                        {currentImage?.relativePath ?? "No image selected"}
                      </div>
                    </section>

                    <section className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs leading-5 text-zinc-400">
                      <div className="font-medium text-zinc-200">Mouse</div>
                      <div>Left drag uses the selected tool.</div>
                      <div>Right drag pans. Middle drag zooms. Wheel scrolls slices.</div>
                      <div className="mt-2 font-medium text-zinc-200">Touch</div>
                      <div>One-finger drag uses the selected tool.</div>
                      <div>Two-finger pinch or drag zooms and pans.</div>
                      <div className="mt-2 font-medium text-zinc-200">Keyboard</div>
                      <div>Arrow keys step through images. Space toggles cine.</div>
                    </section>
                  </>
                )}
              </div>
            </div>
          </ResizablePanel>
          </>
        ) : (
          <ResizablePanel
            className="flex min-h-0 items-start justify-center border-l border-white/10 bg-[#11151a] pt-3"
            defaultSize={`${DICOM_STACK_RAIL_COLLAPSED_WIDTH}px`}
            id="dicom-stack-rail-collapsed"
            maxSize={`${DICOM_STACK_RAIL_COLLAPSED_WIDTH}px`}
            minSize={`${DICOM_STACK_RAIL_COLLAPSED_WIDTH}px`}
          >
            <Toggle
              aria-label="Open stack rail"
              className={buttonClassName({ size: "icon-sm", variant: "ghost" }, "text-zinc-300 hover:bg-white/10")}
              data-test-id="dicom-toggle-stack-rail"
              onPressedChange={setStackRailOpen}
              pressed={stackRailOpen}
              title="Open stack rail"
            >
              <PanelRightOpen aria-hidden="true" className="size-4" />
            </Toggle>
          </ResizablePanel>
        )) : null}
      </Resizable>

      <button
        type="button"
        className="flex shrink-0 items-center gap-3 border-t border-white/10 bg-[#11151a] px-3 pt-2 pb-2 text-left text-zinc-100 lg:hidden"
        style={{ paddingBottom: "calc(0.5rem + env(safe-area-inset-bottom))" }}
        onClick={() => openMobileStudySheet()}
        data-test-id="dicom-mobile-series-bar"
      >
        <ImageIcon className="size-4 shrink-0 text-zinc-400" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {selectedSeries?.label ?? "Select a DICOM series"}
          </span>
          <span className="mt-0.5 block truncate text-xs text-zinc-500">
            {hasStack
              ? `${activeStack?.images.length ?? 0} images`
              : `${displaySeries.length} available series`}
            {selectedBiopsy ? ` · ${selectedBiopsy.title}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-xs font-medium text-emerald-100">
          Series
        </span>
      </button>

      <Drawer
        onOpenChange={(open) => setMobileStudySheetOpen(open)}
        open={mobileStudySheetOpen}
      >
        <DrawerBackdrop className="fixed inset-0 m-0 size-full max-h-none max-w-none border-0 bg-black/60 p-0 backdrop-blur-[2px] lg:hidden" />
        <DrawerContent
          className="flex h-[min(82dvh,36rem)] w-full flex-col rounded-t-2xl border-t border-white/10 bg-[#11151a] text-zinc-100 shadow-2xl lg:hidden"
          data-state={mobileStudySheetOpen ? "open" : "closed"}
          data-test-id="dicom-mobile-study-sheet"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          <Tabs
            className="flex min-h-0 flex-1 flex-col"
            onValueChange={(tab) => {
              if (tab) setMobileStudyTab(tab as "series" | "report");
            }}
            value={mobileStudyTab}
          >
          <div className="shrink-0 px-4 pt-2 pb-3">
            <div className="mx-auto mb-2 h-1 w-8 rounded-full bg-zinc-500/50" />
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <DrawerTitle className="truncate text-sm font-semibold text-zinc-100">
                  {selectedBiopsy?.title ?? activeStack?.title ?? "DICOM study"}
                </DrawerTitle>
                <div className="mt-0.5 text-xs text-zinc-500">
                  {displaySeries.length} series
                </div>
              </div>
              <DrawerClose
                aria-label="Close study navigation"
                className={buttonClassName(
                  { size: "icon-sm", variant: "ghost" },
                  "shrink-0 text-zinc-300 hover:bg-white/10",
                )}
              >
                <X aria-hidden="true" className="size-4" />
              </DrawerClose>
            </div>
            <TabsList
              aria-label="Study navigation"
              className="mt-3 flex rounded-md border border-white/10 bg-black/30 p-0.5"
            >
              {(["series", "report"] as const).map((tab) => (
                <TabsTab
                  className="flex-1 rounded px-2 py-1.5 text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-100 aria-selected:bg-emerald-300/15 aria-selected:text-emerald-100"
                  key={tab}
                  value={tab}
                >
                  {tab === "series" ? "Series" : "Report"}
                </TabsTab>
              ))}
            </TabsList>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3">
            <TabsPanel value="series">
            {(
              <div
                className="-mx-3 divide-y divide-white/10"
                data-test-id="dicom-mobile-series-list"
              >
                {displaySeries.map((series) => {
                  const selected = selectedSeries?.id === series.id;
                  return (
                    <button
                      key={series.id}
                      className={cn(
                        "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors",
                        selected ? "bg-sky-400/10" : "hover:bg-white/[0.06]",
                      )}
                      onClick={() => selectSeries(series.id, true)}
                    >
                      <span
                        className={cn(
                          "h-10 w-0.5 shrink-0 rounded-full bg-transparent",
                          selected && "bg-sky-300",
                        )}
                        aria-hidden="true"
                      />
                      <ImageIcon className="size-4 shrink-0 text-zinc-500" />
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-2 text-sm font-medium text-zinc-100">
                          {formatSeriesCardLabel(series)}
                        </span>
                      </span>
                      <span className="shrink-0 text-right text-xs text-zinc-400">
                        <span className="block text-zinc-300">
                          {seriesImageCount(series)}
                        </span>
                        <span className="block">images</span>
                      </span>
                    </button>
                  );
                })}
                {catalog?.root && catalog.series.length > 0 && displaySeries.length === 0 ? (
                  <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-100">
                    {requestedBiopsy
                      ? "No image series matched this biopsy."
                      : "The catalog only has non-image DICOM objects right now."}
                  </div>
                ) : null}
                {catalogLoading ? (
                  <div
                    className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs text-zinc-300"
                    role="status"
                    data-test-id="dicom-mobile-catalog-loading"
                  >
                    <div className="flex items-center gap-2">
                      <div className="size-4 animate-spin rounded-full border-2 border-white/15 border-t-emerald-300" />
                      Loading DICOM studies…
                    </div>
                  </div>
                ) : null}
                {catalogMissing ? (
                  <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 p-3 text-xs text-amber-100">
                    No DICOM catalog was found.
                  </div>
                ) : null}
              </div>
            )}
            </TabsPanel>
            <TabsPanel value="report">
            {selectedReportLink && selectedBiopsy ? (
              <a
                href={selectedReportLink.href}
                className="block rounded-lg border border-emerald-300/35 bg-emerald-300/10 p-3 text-left transition-colors hover:border-emerald-200/60 hover:bg-emerald-300/15"
                data-test-id="dicom-mobile-pathology-report-link"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-50">
                  <FileText className="size-4 shrink-0 text-emerald-200" />
                  <span>{selectedReportLink.label}</span>
                </div>
                <div className="mt-2 text-xs leading-5 text-emerald-100/80">
                  {selectedBiopsy.title}
                </div>
                <div className="mt-1 text-xs font-medium text-emerald-100">
                  Open canonical report
                </div>
              </a>
            ) : (
              <div className="rounded-lg border border-white/10 bg-white/[0.03] p-3 text-sm text-zinc-300">
                No pathology report is linked to the selected series.
              </div>
            )}
            </TabsPanel>
          </div>
          </Tabs>
        </DrawerContent>
      </Drawer>
    </div>
  );
}

function DicomRailResizeHandle({ label, rail }: { label: string; rail: DicomRail }) {
  return (
    <ResizableHandle
      aria-label={label}
      className="group relative z-20 w-0 shrink-0 touch-none outline-none"
      data-test-id={`dicom-${rail}-rail-resize-handle`}
    >
      <span className="absolute inset-y-0 -left-1.5 flex w-3 cursor-col-resize justify-center group-focus-visible:ring-2 group-focus-visible:ring-emerald-300/70">
        <span className="my-3 w-px flex-1 rounded-full bg-white/15 transition-colors group-hover:bg-emerald-300/70 group-focus-visible:bg-emerald-300" />
      </span>
    </ResizableHandle>
  );
}

function MetaRow({ label, value, multiline }: { label: string; value: string | null | undefined; multiline?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className={cn("mt-0.5 break-words text-zinc-200", multiline && "min-h-[2lh]")}>{value || "—"}</dd>
    </div>
  );
}

function isRenderableSeries(series: DicomSeries) {
  return !new Set(["PR", "SR", "OT"]).has((series.modality ?? "").toUpperCase());
}

function formatSeriesCardLabel(series: DicomSeries) {
  const description = series.seriesDescription ?? series.studyDescription ?? series.label;
  const seriesNumber = series.seriesNumber ? `Series ${series.seriesNumber}` : null;
  if (!seriesNumber || description.toLowerCase().includes(seriesNumber.toLowerCase())) {
    return description;
  }
  return `${description} · ${seriesNumber}`;
}

function matchesBiopsySeries(series: DicomSeries, biopsy: DiagnosticStudy) {
  return (
    series.studyDate === biopsy.isoDate &&
    series.relativeDirectory
      .toLowerCase()
      .includes(biopsy.directoryIncludes.toLowerCase()) &&
    isRenderableSeries(series)
  );
}

function findBiopsyForSeries(
  series: DicomSeries | null,
  diagnosticStudies: DiagnosticStudy[],
) {
  if (!series) return null;
  return (
    diagnosticStudies.find((biopsy) => matchesBiopsySeries(series, biopsy)) ?? null
  );
}

function findSeriesForBiopsy(
  series: DicomSeries[],
  biopsyId: string | null | undefined,
  diagnosticStudies: DiagnosticStudy[],
) {
  const biopsy = diagnosticStudies.find((study) => study.id === biopsyId) ?? null;
  if (!biopsy) return null;

  return (
    series
      .filter((candidate) => matchesBiopsySeries(candidate, biopsy))
      .sort((a, b) => seriesImageCount(b) - seriesImageCount(a))[0] ?? null
  );
}

function seriesImageCount(series: DicomSeries) {
  return series.imageCount ?? series.images.length;
}

function waitForElementSize(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) return Promise.resolve();

  return new Promise<void>((resolve) => {
    let frames = 0;
    const tick = () => {
      const nextRect = element.getBoundingClientRect();
      frames += 1;
      if (nextRect.width > 0 && nextRect.height > 0) {
        resolve();
        return;
      }
      if (frames > 120) {
        resolve();
        return;
      }
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  });
}

function clampImageIndex(index: number, imageCount: number) {
  if (imageCount <= 0) return 0;
  return Math.max(0, Math.min(index, imageCount - 1));
}

function currentImageShareUrl(
  seriesId: string,
  imageIndex: number,
  annotationId?: string | null,
) {
  const url = new URL(window.location.href);
  url.searchParams.set("seriesId", seriesId);
  url.searchParams.set("image", String(imageIndex + 1));
  url.searchParams.delete("slice");
  if (annotationId) {
    url.searchParams.set("annotation", annotationId);
  } else {
    url.searchParams.delete("annotation");
  }
  return url.toString();
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
