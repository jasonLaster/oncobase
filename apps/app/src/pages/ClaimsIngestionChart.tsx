import { useId, useState, type PointerEvent } from "react";

type Wave = { wave: string; pools: number; verified: number; uncachedPerVerified: number; outputPerVerified: number; modalUsdPerVerified: number };

const W = 460, H = 190, L = 52, R = 12, T = 14, B = 28;
const usd = (v: number) => `$${v.toFixed(5)}`;

function Chart({ waves, title, value, log, ticks, format, index, setIndex }: {
  waves: Wave[]; title: string; value: (w: Wave) => number; log?: boolean; ticks: number[];
  format: (v: number) => string; index: number | null; setIndex: (i: number | null) => void;
}) {
  const t = (v: number) => log ? Math.log10(v) : v;
  const [lo, hi] = [t(ticks[0]), t(ticks[ticks.length - 1])];
  const x = (i: number) => L + (i / (waves.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (t(v) - lo) / (hi - lo)) * (H - T - B);
  const path = waves.map((w, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(value(w)).toFixed(1)}`).join("");
  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setIndex(Math.min(waves.length - 1, Math.max(0, Math.round(((px - L) / (W - L - R)) * (waves.length - 1)))));
  };
  const at = index == null ? null : waves[index];
  return (
    <figure className="ci-chart">
      <figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, waves ${waves[0].wave} to ${waves[waves.length - 1].wave}. The table below lists every value.`}
        onPointerMove={pick} onPointerLeave={() => setIndex(null)}>
        {ticks.map(v => (
          <g key={v}>
            <line className="ci-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} />
            <text className="ci-axis" x={L - 6} y={y(v) + 4} textAnchor="end">{format(v)}</text>
          </g>
        ))}
        {[0, waves.length - 1].map(i => <text key={i} className="ci-axis" x={x(i)} y={H - 8} textAnchor={i ? "end" : "start"}>{waves[i].wave}</text>)}
        <path className="ci-series" d={path} />
        {at && <>
          <line className="ci-cross" x1={x(index!)} x2={x(index!)} y1={T} y2={H - B} />
          <circle className="ci-dot" cx={x(index!)} cy={y(value(at))} r={4.5} />
        </>}
      </svg>
      <p className="ci-readout" aria-live="polite">
        {at ? <><b>{at.wave}</b> · {format(value(at))} · {at.verified.toLocaleString("en-US")} verified results from {at.pools} pools</> : "Hover, or use the wave slider, to read a wave."}
      </p>
    </figure>
  );
}

export function CostCharts({ waves }: { waves: Wave[] }) {
  const [index, setIndex] = useState<number | null>(null);
  const sliderId = useId();
  return (
    <div className="ci-charts">
      <div className="ci-chart-row">
        <Chart waves={waves} title="Fresh input tokens per verified result" value={w => w.uncachedPerVerified}
          ticks={[0, 2000, 4000, 6000]} format={v => v.toLocaleString("en-US")} index={index} setIndex={setIndex} />
        <Chart waves={waves} title="Modal dollars per verified result (log scale)" value={w => w.modalUsdPerVerified} log
          ticks={[0.0001, 0.001, 0.01, 0.1]} format={v => `$${v}`} index={index} setIndex={setIndex} />
      </div>
      <div className="ci-slider">
        <label htmlFor={sliderId}>Wave</label>
        <input id={sliderId} type="range" min={0} max={waves.length - 1} value={index ?? 0}
          aria-valuetext={waves[index ?? 0].wave} onChange={e => setIndex(Number(e.target.value))} />
        <output htmlFor={sliderId}>{waves[index ?? 0].wave}</output>
      </div>
      <p className="ci-small">
        Each point is one wave of pools, {waves[0].wave} to {waves[waves.length - 1].wave}, from OnCo’s ops series. Only waves with verified results are shown.
        Modal dollars are the runner’s estimates for the checks; model costs are not included.
      </p>
      <details className="ci-detail">
        <summary>Show the data as a table</summary>
        <div className="ci-table-wrap">
          <table>
            <thead><tr><th scope="col">Wave</th><th scope="col">Pools</th><th scope="col">Verified results</th><th scope="col">Fresh input tokens per result</th><th scope="col">Output tokens per result</th><th scope="col">Modal dollars per result</th></tr></thead>
            <tbody>{waves.map(w => (
              <tr key={w.wave}><th scope="row">{w.wave}</th><td>{w.pools}</td><td>{w.verified.toLocaleString("en-US")}</td>
                <td>{w.uncachedPerVerified.toLocaleString("en-US")}</td><td>{w.outputPerVerified.toLocaleString("en-US")}</td><td>{usd(w.modalUsdPerVerified)}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
