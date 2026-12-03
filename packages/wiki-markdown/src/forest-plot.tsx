"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { resolveHref, sanitizeMarkdownUrl } from "./paths.ts";

export type ForestPlotTone = "neutral" | "match" | "opposite";

export type ForestPlotRow = {
  label: string;
  sublabel?: string;
  tooltip?: string;
  href?: string;
  hr: number;
  ciLow?: number;
  ciHigh?: number;
  tone?: ForestPlotTone;
  highlight?: boolean;
};

export type ForestPlotGroup = { label?: string; rows: ForestPlotRow[] };

export type ForestPlotProps = {
  rows?: ForestPlotRow[];
  groups?: ForestPlotGroup[];
  domain?: [number, number];
  ticks?: number[];
  scale?: "log" | "linear";
  nullValue?: number;
  favorsLeft?: string;
  favorsRight?: string;
  metricLabel?: string;
  showCI?: boolean;
  title?: string;
  caption?: string;
  legend?: { tone: ForestPlotTone; label: string }[];
  children?: ReactNode;
  currentSlug?: string;
};

const estimateFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const tickFormat = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });

function formatEstimate(value: number) {
  return value !== 0 && Math.abs(value) < 0.01 ? tickFormat.format(value) : estimateFormat.format(value);
}

function valid(value: unknown, log: boolean): value is number {
  return typeof value === "number" && Number.isFinite(value) && (!log || value > 0);
}

function interval(row: ForestPlotRow, log: boolean): [number, number] | undefined {
  const { ciLow, ciHigh } = row;
  if (valid(ciLow, log) && valid(ciHigh, log) && ciLow <= row.hr && row.hr <= ciHigh) return [ciLow, ciHigh];
}

function autoTicks(min: number, max: number, log: boolean) {
  if (log) {
    const step = Math.max(1, Math.ceil((Math.log2(max) - Math.log2(min)) / 4));
    const first = Math.ceil(Math.log2(min) / step) * step;
    return Array.from({ length: 5 }, (_, index) => 2 ** (first + index * step)).filter(value => value >= min && value <= max);
  }
  const rough = (max - min) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find(factor => factor * magnitude >= rough) ?? 10) * magnitude;
  const first = Math.ceil(min / step);
  return Array.from({ length: 5 }, (_, index) => (first + index) * step).filter(value => value >= min && value <= max);
}

function marker(tone: ForestPlotTone = "neutral") {
  return <span className="fp-symbol" data-tone={tone} aria-hidden="true" />;
}

type ActiveRow = { key: string; source: "hover" | "focus" | "touch"; element: HTMLDivElement };
type TooltipDetails = { row: ForestPlotRow; group?: string; ci?: [number, number] };

const detailFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 20 });

function formatDetail(value: number) {
  return value !== 0 && Math.abs(value) < 1e-10 ? String(value) : detailFormat.format(value);
}

function referenceDescription(ci: [number, number], reference: number) {
  const formatted = tickFormat.format(reference);
  if (ci[0] < reference && ci[1] > reference) return `Crosses the null (${formatted}).`;
  if (ci.includes(reference)) return `Touches the null (${formatted}).`;
  return `Does not cross the null (${formatted}).`;
}

function ForestPlotOverlay({
  active, details, metricLabel, reference, id, plot, axis, onEnter, onLeave,
}: {
  active: ActiveRow;
  details: TooltipDetails;
  metricLabel: string;
  reference: number;
  id: string;
  plot: HTMLElement;
  axis: HTMLElement;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const tooltipRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLDivElement>(null);
  const { row, group, ci } = details;

  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    const content = contentRef.current;
    const guide = guideRef.current;
    const anchor = active.element.querySelector<HTMLElement>(".fp-anchor");
    if (!tooltip || !content || !guide || !anchor) return;
    const applyTheme = () => {
      const theme = getComputedStyle(plot);
      tooltip.style.colorScheme = theme.colorScheme;
      for (const token of ["popover", "popover-foreground", "border", "muted-foreground"]) {
        tooltip.style.setProperty(`--fp-${token}`, theme.getPropertyValue(`--${token}`));
      }
    };

    const place = () => {
      const marker = anchor.getBoundingClientRect();
      const chart = plot.getBoundingClientRect();
      const rowBounds = active.element.getBoundingClientRect();
      const axisTop = axis.getBoundingClientRect().top;
      const x = marker.left + marker.width / 2;
      const y = marker.top + marker.height / 2;
      guide.style.left = `${x - chart.left}px`;
      guide.style.top = `${Math.min(axisTop, y) - chart.top}px`;
      guide.style.height = `${Math.abs(axisTop - y)}px`;

      const gutter = 8;
      const gap = 8;
      const viewportWidth = document.documentElement.clientWidth;
      const viewportHeight = document.documentElement.clientHeight;
      const width = tooltip.getBoundingClientRect().width;
      const { borderTopWidth, borderBottomWidth } = getComputedStyle(tooltip);
      // Measure the content at its stable wrapping width. The scrollport's
      // rounded dimensions change when its viewport cap and scrollbar change.
      const naturalHeight = content.getBoundingClientRect().height
        + parseFloat(borderTopWidth) + parseFloat(borderBottomWidth);
      const above = Math.max(0, rowBounds.top - gap - gutter);
      const below = Math.max(0, viewportHeight - rowBounds.bottom - gap - gutter);
      const topSide = above >= naturalHeight || above >= below;
      const height = Math.min(naturalHeight, topSide ? above : below);
      tooltip.style.maxHeight = `${height}px`;
      tooltip.style.left = `${Math.max(gutter, Math.min(x - width / 2, viewportWidth - width - gutter))}px`;
      tooltip.style.top = `${topSide ? rowBounds.top - gap - height : rowBounds.bottom + gap}px`;
      tooltip.style.visibility = height > 0 && marker.bottom > 0 && marker.top < viewportHeight ? "visible" : "hidden";
    };

    applyTheme();
    place();
    const themeObserver = new MutationObserver(applyTheme);
    for (let element: HTMLElement | null = plot; element; element = element.parentElement) {
      themeObserver.observe(element, { attributes: true, attributeFilter: ["class"] });
    }
    const observer = new ResizeObserver(place);
    observer.observe(plot);
    observer.observe(content);
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node) || !tooltip.contains(event.target)) place();
    };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      observer.disconnect();
      themeObserver.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [active.element, axis, plot, details]);

  return <>
    <div className="fp-guide" ref={guideRef} aria-hidden="true" />
    {createPortal(
      <div ref={tooltipRef} id={id} role="tooltip" className="wiki-forest-plot-tooltip not-prose"
        onPointerEnter={onEnter} onPointerLeave={onLeave}>
        <div ref={contentRef} className="fp-tooltip-content">
          {group && <div className="fp-tooltip-meta">{group}</div>}
          <strong>{row.label}</strong>
          <div className="fp-tooltip-metric">{metricLabel} {formatDetail(row.hr)}
            {ci && ` · 95% CI ${ci.map(formatDetail).join("–")}`}
          </div>
          {ci && <div className="fp-tooltip-meta">{referenceDescription(ci, reference)}</div>}
          {row.sublabel && <div className="fp-tooltip-detail">{row.sublabel}</div>}
          {row.tooltip && <div className="fp-tooltip-detail">{row.tooltip}</div>}
        </div>
      </div>,
      document.body,
    )}
  </>;
}

export default function ForestPlot({
  rows = [], groups, domain, ticks, scale = "log", nullValue = 1, metricLabel = "HR", showCI = true,
  favorsLeft, favorsRight, title, caption, legend = [], children, currentSlug,
}: ForestPlotProps) {
  const [active, setActive] = useState<ActiveRow>();
  const plotRef = useRef<HTMLElement>(null);
  const axisRef = useRef<HTMLDivElement>(null);
  const tooltipId = useId();
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function cancelLeave() {
    clearTimeout(leaveTimer.current);
  }

  function leave() {
    cancelLeave();
    leaveTimer.current = setTimeout(() => {
      setActive(current => current?.source === "hover" ? undefined : current);
    }, 160);
  }

  useEffect(() => () => clearTimeout(leaveTimer.current), []);

  useEffect(() => {
    if (!active) return;
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setActive(undefined);
      }
    }
    function dismissOutside(event: PointerEvent) {
      const target = event.target;
      if (target instanceof Node && !active?.element.contains(target) && !document.getElementById(tooltipId)?.contains(target)) {
        setActive(undefined);
      }
    }
    document.addEventListener("keydown", dismissOnEscape);
    document.addEventListener("pointerdown", dismissOutside);
    return () => {
      document.removeEventListener("keydown", dismissOnEscape);
      document.removeEventListener("pointerdown", dismissOutside);
    };
  }, [active, tooltipId]);

  const log = scale !== "linear";
  const sections = (groups ?? [{ rows }]).map(group => ({
    ...group,
    rows: (group.rows ?? []).filter(row => typeof row?.label === "string" && valid(row.hr, log)),
  })).filter(group => group.rows.length);
  const reference = valid(nullValue, log) ? nullValue : (log ? 1 : 0);
  let min = reference;
  let max = reference;
  for (const row of sections.flatMap(group => group.rows)) {
    const [low, high] = interval(row, log) ?? [row.hr, row.hr];
    min = Math.min(min, low);
    max = Math.max(max, high);
  }
  const suppliedTicks = ticks?.filter(value => valid(value, log));
  if (suppliedTicks?.length) {
    min = Math.min(min, ...suppliedTicks);
    max = Math.max(max, ...suppliedTicks);
  }
  if (min === max) {
    const padding = log ? 0 : Math.max(1, Math.abs(min) / 2);
    min = log ? min / 2 || min : Math.max(-Number.MAX_VALUE, min - padding);
    max = Math.min(Number.MAX_VALUE, log ? max * 2 : max + padding);
  }
  if (valid(domain?.[0], log) && valid(domain?.[1], log) && domain[0] < domain[1]) [min, max] = domain;

  const transform = log ? Math.log2 : (value: number) => value;
  const start = transform(min);
  const end = transform(max);
  const distance = end - start;
  const position = (value: number) => {
    const clipped = Math.max(min, Math.min(max, value));
    if (distance === 0) return "50%";
    const fraction = Number.isFinite(distance)
      ? (transform(clipped) - start) / distance
      : (transform(clipped) / 2 - start / 2) / (end / 2 - start / 2);
    return `${100 * fraction}%`;
  };
  const visibleTicks = [...new Set(suppliedTicks ?? autoTicks(min, max, log))]
    .filter(value => value >= min && value <= max).sort((a, b) => a - b);
  const axisTicks = visibleTicks.length >= 2 || suppliedTicks ? visibleTicks : [min, ...(min < reference && reference < max ? [reference] : []), max];
  const referenceStyle = reference >= min && reference <= max ? { "--fp-null": position(reference) } as CSSProperties : undefined;

  const [activeGroup, activeIndex] = active?.key.split(":").map(Number) ?? [];
  const activeSection = sections[activeGroup];
  const activeEstimate = activeSection?.rows[activeIndex];
  const details = activeEstimate && { row: activeEstimate, group: activeSection.label, ci: interval(activeEstimate, log) };

  return <>
    <style href="wiki-forest-plot" precedence="default">{styles}</style>
    <figure ref={plotRef} className="wiki-forest-plot not-prose" data-interacting={details ? "" : undefined} data-print-fallback={children ? "" : undefined} style={showCI ? undefined : { "--fp-metric-width": "4rem" } as CSSProperties}>
      {title && <div className="fp-title">{title}</div>}
      {sections.length ? <div role="table" aria-label={title || `${metricLabel} forest plot`}>
        <div className="fp-grid fp-head" role="row">
          <span role="columnheader">Study or subgroup</span>
          <div role="columnheader">
            {metricLabel} ({log ? "log" : "linear"} scale)
            <div ref={axisRef} className="fp-axis" style={referenceStyle} aria-hidden="true">
              {axisTicks.map(value => <span
                key={value} className="fp-tick"
                data-edge={value === min ? "left" : value === max ? "right" : undefined}
                style={{ left: position(value) }}
              >{tickFormat.format(value)}</span>)}
            </div>
            {(favorsLeft || favorsRight) && <div className="fp-directions">
              <span>{favorsLeft && `← ${favorsLeft}`}</span>
              <span>{favorsRight && `${favorsRight} →`}</span>
            </div>}
          </div>
          <span role="columnheader">{metricLabel}{showCI && " (95% CI)"}</span>
        </div>
        {sections.map((group, groupIndex) => <div role="rowgroup" aria-label={group.label} key={groupIndex}>
          {group.label && <div role="row" className="fp-group"><span role="rowheader" aria-colspan={3}>{group.label}</span></div>}
          {group.rows.map((row, rowIndex) => {
            const ci = interval(row, log);
            const cutLeft = (ci?.[0] ?? row.hr) < min;
            const cutRight = (ci?.[1] ?? row.hr) > max;
            const toneLabel = legend.find(item => item.tone === (row.tone ?? "neutral"))?.label;
            const href = typeof row.href === "string" && sanitizeMarkdownUrl(row.href.trim());
            const estimate = formatEstimate(row.hr);
            const offAxis = (ci?.[1] ?? row.hr) < min || (ci?.[0] ?? row.hr) > max;
            const intervalText = ci?.map(formatEstimate).join("–");
            const key = `${groupIndex}:${rowIndex}`;
            const selected = active?.key === key;
            const pointPosition = position(row.hr);
            return <div role="row" className="fp-grid fp-row" data-highlight={row.highlight || undefined}
              data-active={selected || undefined} aria-describedby={selected ? tooltipId : undefined} tabIndex={0} key={rowIndex}
              onPointerEnter={event => {
                if (event.pointerType === "touch") return;
                cancelLeave();
                const element = event.currentTarget;
                setActive(current => current?.key === key ? current : { key, source: "hover", element });
              }}
              onPointerLeave={event => { if (event.pointerType !== "touch") leave(); }}
              onFocus={event => {
                if (!(event.target as HTMLElement).matches(":focus-visible")) return;
                cancelLeave();
                setActive({ key, source: "focus", element: event.currentTarget });
              }}
              onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setActive(current => current?.key === key && current.source === "focus" ? undefined : current);
                }
              }}
              onPointerUp={event => {
                if (event.pointerType !== "touch" || (event.target as HTMLElement).closest("a")) return;
                const element = event.currentTarget;
                setActive(current => current?.key === key && current.source === "touch" ? undefined : { key, source: "touch", element });
              }}
            >
              <div role="rowheader" className="fp-label">
                <strong>{href ? <a href={resolveHref(href, currentSlug)} aria-describedby={selected ? tooltipId : undefined}>{row.label}</a> : row.label}</strong>
                {row.sublabel && <small>{row.sublabel}</small>}
              </div>
              <div role="cell" className="fp-track" style={referenceStyle} data-tone={row.tone ?? "neutral"}>
                {(toneLabel || cutLeft || cutRight) && <span className="fp-sr">
                  {[toneLabel, (cutLeft || cutRight) && "Extends beyond the plotted range"].filter(Boolean).join(". ")}
                </span>}
                {ci && !offAxis && <span aria-hidden="true" className="fp-ci"
                  data-cut-left={cutLeft || undefined} data-cut-right={cutRight || undefined}
                  style={{ left: position(ci[0]), right: `calc(100% - ${position(ci[1])})` }}
                />}
                <span aria-hidden="true" className="fp-anchor" style={{ left: pointPosition }}>
                  {row.hr >= min && row.hr <= max && <span className="fp-point">{marker(row.tone)}</span>}
                </span>
                {offAxis && <span aria-hidden="true" className="fp-outlier" data-edge={row.hr < min ? "left" : "right"} />}
              </div>
              <div role="cell" className="fp-value">
                <strong>{estimate}</strong>
                {intervalText && <span className={showCI ? "fp-interval" : "fp-sr"}>{` (${intervalText})`}</span>}
              </div>
            </div>;
          })}
        </div>)}
      </div> : <p>No estimates to plot.</p>}
      {legend.length > 0 && <ul className="fp-legend" aria-label="Legend">
        {legend.map(item => <li key={item.tone}>{marker(item.tone)}{item.label}</li>)}
      </ul>}
      {caption && <figcaption>{caption}</figcaption>}
      {active && details && plotRef.current && axisRef.current && <ForestPlotOverlay
        active={active} details={details} metricLabel={metricLabel} reference={reference}
        id={tooltipId} plot={plotRef.current} axis={axisRef.current} onEnter={cancelLeave} onLeave={leave}
      />}
    </figure>
    {children && <div className="wiki-forest-plot-fallback">{children}</div>}
  </>;
}

const styles = `
.wiki-forest-plot.not-prose {
  --fp-line: var(--border, color-mix(in srgb, currentColor 23%, transparent));
  --fp-muted: var(--muted-foreground, currentColor);
  --fp-match: var(--primary, currentColor);
  --fp-opposite: var(--destructive, currentColor);
  container-type: inline-size;
  position: relative;
  margin: 0;
  font-size: .875rem;
  line-height: 1.4;
}
.wiki-forest-plot [data-tone="match"] { color: var(--fp-match); }
.wiki-forest-plot [data-tone="opposite"] { color: var(--fp-opposite); }
.wiki-forest-plot .fp-title { font-weight: 650; font-size: 1.05rem; margin-bottom: .75rem; }
.wiki-forest-plot .fp-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr) var(--fp-metric-width, 8.5rem);
  column-gap: .85rem;
  padding-inline: .55rem;
}
.wiki-forest-plot .fp-head {
  align-items: start;
  padding-block: .4rem;
  font-size: .75rem;
  font-weight: 600;
  color: var(--fp-muted);
  border-bottom: 1px solid var(--fp-line);
}
.wiki-forest-plot .fp-row { align-items: stretch; border-bottom: 1px solid var(--fp-line); }
.wiki-forest-plot .fp-row[data-highlight] { background: color-mix(in srgb, var(--fp-match) 9%, transparent); }
.wiki-forest-plot .fp-group {
  font-weight: 650;
  margin-top: .65rem;
  padding: .35rem .55rem;
  background: color-mix(in srgb, currentColor 5%, transparent);
}
.wiki-forest-plot .fp-label, .wiki-forest-plot .fp-value { align-self: center; padding-block: .45rem; }
.wiki-forest-plot .fp-label { overflow-wrap: anywhere; }
.wiki-forest-plot .fp-label small { display: block; font-size: .75rem; color: var(--fp-muted); }
.wiki-forest-plot .fp-label a:any-link { color: inherit; text-decoration: underline; text-underline-offset: .17em; }
.wiki-forest-plot .fp-value, .wiki-forest-plot .fp-head > :last-child { text-align: right; }
.wiki-forest-plot .fp-value, .wiki-forest-plot .fp-tick { font-variant-numeric: tabular-nums; }
.wiki-forest-plot .fp-interval { font-size: .75rem; color: var(--fp-muted); white-space: nowrap; }
.wiki-forest-plot .fp-axis, .wiki-forest-plot .fp-track { position: relative; margin-inline: .3rem; }
.wiki-forest-plot .fp-axis { height: 1.5rem; margin-top: .25rem; border-top: 1px solid var(--fp-line); }
.wiki-forest-plot .fp-axis[style]::before, .wiki-forest-plot .fp-track[style]::before {
  content: ""; position: absolute; left: var(--fp-null); inset-block: 0;
  border-left: 1px dashed var(--fp-muted); opacity: .65;
}
.wiki-forest-plot .fp-tick { position: absolute; transform: translateX(-50%); padding-top: .35rem; white-space: nowrap; }
.wiki-forest-plot .fp-tick[data-edge="left"] { transform: none; }
.wiki-forest-plot .fp-tick[data-edge="right"] { transform: translateX(-100%); }
.wiki-forest-plot .fp-directions { display: flex; justify-content: space-between; gap: .5rem; }
.wiki-forest-plot .fp-directions > :last-child { text-align: right; }
.wiki-forest-plot .fp-ci, .wiki-forest-plot .fp-anchor, .wiki-forest-plot .fp-outlier { position: absolute; top: 50%; }
.wiki-forest-plot .fp-ci { height: 0; border-top: 1.5px solid currentColor; }
.wiki-forest-plot .fp-ci::before, .wiki-forest-plot .fp-ci::after {
  content: ""; position: absolute; top: -1px; transform: translateY(-50%); height: .4rem;
  border-left: 1.5px solid currentColor;
}
.wiki-forest-plot .fp-ci::before { left: 0; }
.wiki-forest-plot .fp-ci::after { right: 0; }
.wiki-forest-plot .fp-ci[data-cut-left]::before, .wiki-forest-plot .fp-outlier[data-edge="left"] {
  left: 0; border: .22rem solid transparent; border-left: 0; border-right: .36rem solid currentColor; height: 0; transform: translateY(-50%);
}
.wiki-forest-plot .fp-ci[data-cut-right]::after, .wiki-forest-plot .fp-outlier[data-edge="right"] {
  right: 0; border: .22rem solid transparent; border-right: 0; border-left: .36rem solid currentColor; height: 0; transform: translateY(-50%);
}
.wiki-forest-plot .fp-anchor { width: 0; height: .65rem; transform: translateY(-50%); }
.wiki-forest-plot .fp-point { position: absolute; top: 50%; transform: translate(-50%, -50%); display: flex; }
.wiki-forest-plot .fp-symbol { display: inline-block; width: .49rem; height: .49rem; background: currentColor; flex: none; }
.wiki-forest-plot .fp-symbol[data-tone="match"] { transform: rotate(45deg); }
.wiki-forest-plot .fp-symbol[data-tone="opposite"] { border-radius: 50%; }
.wiki-forest-plot .fp-legend { display: flex; flex-wrap: wrap; gap: .5rem 1rem; padding: 0; list-style: none; margin: .7rem 0; }
.wiki-forest-plot .fp-legend li { display: flex; align-items: center; gap: .45rem; margin: 0; line-height: inherit; }
.wiki-forest-plot figcaption { margin-top: .65rem; color: var(--fp-muted); font-size: .8rem; }
.wiki-forest-plot .fp-sr { position: absolute; height: 1px; width: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.wiki-forest-plot-fallback { display: none; }
@container (max-width: 36rem) {
  .wiki-forest-plot .fp-grid { grid-template-columns: minmax(0, 1fr) auto; }
  .wiki-forest-plot .fp-head > :nth-child(2), .wiki-forest-plot .fp-track { grid-column: 1 / -1; grid-row: 2; }
  .wiki-forest-plot .fp-track { min-height: 1.35rem; }
  .wiki-forest-plot .fp-value { grid-column: 2; grid-row: 1; }
  .wiki-forest-plot .fp-interval { display: block; }
}
.wiki-forest-plot .fp-row:focus-visible { outline: 2px solid var(--fp-match); outline-offset: -2px; }
.wiki-forest-plot .fp-row[data-active] { background: color-mix(in srgb, var(--fp-match) 12%, transparent); }
.wiki-forest-plot[data-interacting] .fp-row:not([data-active]) .fp-track { opacity: .54; }
.wiki-forest-plot .fp-row[data-active] .fp-point { scale: 1.4; z-index: 1; }
.wiki-forest-plot .fp-row[data-active] .fp-ci { border-top-width: 2.5px; }
.wiki-forest-plot .fp-guide {
  position: absolute; width: 1px; background: var(--fp-match); opacity: .69;
  pointer-events: none;
}
.wiki-forest-plot-tooltip {
  position: fixed; z-index: 100; visibility: hidden; overflow: auto; scrollbar-gutter: stable;
  box-sizing: border-box; width: max-content; max-width: min(20rem, calc(100% - 16px));
  border: 1px solid var(--fp-border, currentColor); border-radius: .5rem;
  color: var(--fp-popover-foreground, CanvasText); background: var(--fp-popover, Canvas);
  box-shadow: 0 4px 16px #0003; overflow-wrap: anywhere;
  font-size: .8125rem; line-height: 1.4;
}
.wiki-forest-plot-tooltip .fp-tooltip-content { padding: .6rem .75rem; }
.wiki-forest-plot-tooltip .fp-tooltip-meta { font-size: .75rem; color: var(--fp-muted-foreground, currentColor); }
.wiki-forest-plot-tooltip .fp-tooltip-metric { font-weight: 600; font-variant-numeric: tabular-nums; margin-top: .25rem; }
.wiki-forest-plot-tooltip .fp-tooltip-detail { margin-top: .35rem; }
@media (prefers-reduced-motion: no-preference) {
  .wiki-forest-plot .fp-row { transition: background-color 140ms ease; }
  .wiki-forest-plot .fp-track { transition: opacity 140ms ease; }
  .wiki-forest-plot .fp-point { transition: scale 140ms ease; }
}
@media print {
  .wiki-forest-plot-tooltip, .wiki-forest-plot .fp-guide { display: none !important; }
  .wiki-forest-plot[data-interacting] .fp-row .fp-track { opacity: 1; }
  .wiki-forest-plot .fp-row[data-active] .fp-point { scale: 1; }
  .wiki-forest-plot .fp-row[data-active] .fp-ci { border-top-width: 1.5px; }
  .wiki-forest-plot .fp-row[data-active]:not([data-highlight]) { background: transparent; }
  .wiki-markdown figure.wiki-component:has(.wiki-forest-plot) { break-inside: auto; }
  .wiki-forest-plot[data-print-fallback] { display: none; }
  .wiki-forest-plot-fallback { display: block; }
  .wiki-forest-plot .fp-row { break-inside: avoid; }
  .wiki-forest-plot .fp-symbol { print-color-adjust: exact; }
}
`;
