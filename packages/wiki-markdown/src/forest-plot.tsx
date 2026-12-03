import { type CSSProperties, type ReactNode } from "react";
import { resolveHref, sanitizeMarkdownUrl } from "./paths.ts";

export type ForestPlotTone = "neutral" | "match" | "opposite";

export type ForestPlotRow = {
  label: string;
  sublabel?: string;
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

export default function ForestPlot({
  rows = [], groups, domain, ticks, scale = "log", nullValue = 1, metricLabel = "HR", showCI = true,
  favorsLeft, favorsRight, title, caption, legend = [], children, currentSlug,
}: ForestPlotProps) {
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

  return <>
    <style href="wiki-forest-plot" precedence="default">{styles}</style>
    <figure className="wiki-forest-plot not-prose" data-print-fallback={children ? "" : undefined} style={showCI ? undefined : { "--fp-metric-width": "4rem" } as CSSProperties}>
      {title && <div className="fp-title">{title}</div>}
      {sections.length ? <div role="table" aria-label={title || `${metricLabel} forest plot`}>
        <div className="fp-grid fp-head" role="row">
          <span role="columnheader">Study or subgroup</span>
          <div role="columnheader">
            {metricLabel} ({log ? "log" : "linear"} scale)
            <div className="fp-axis" style={referenceStyle} aria-hidden="true">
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
            return <div role="row" className="fp-grid fp-row" data-highlight={row.highlight || undefined} key={rowIndex}>
              <div role="rowheader" className="fp-label">
                <strong>{href ? <a href={resolveHref(href, currentSlug)}>{row.label}</a> : row.label}</strong>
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
                {row.hr >= min && row.hr <= max && <span aria-hidden="true" className="fp-point" style={{ left: position(row.hr) }}>{marker(row.tone)}</span>}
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
.wiki-forest-plot .fp-ci, .wiki-forest-plot .fp-point, .wiki-forest-plot .fp-outlier { position: absolute; top: 50%; }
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
.wiki-forest-plot .fp-point { transform: translate(-50%, -50%); display: flex; }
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
@media print {
  .wiki-markdown figure.wiki-component:has(.wiki-forest-plot) { break-inside: auto; }
  .wiki-forest-plot[data-print-fallback] { display: none; }
  .wiki-forest-plot-fallback { display: block; }
  .wiki-forest-plot .fp-row { break-inside: avoid; }
  .wiki-forest-plot .fp-symbol { print-color-adjust: exact; }
}
`;
