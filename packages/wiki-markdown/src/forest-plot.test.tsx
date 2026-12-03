import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import ForestPlot from "./forest-plot.tsx";

test("uses logarithmic positions and clips intervals without changing their displayed values", () => {
  const html = renderToStaticMarkup(<ForestPlot
    title="Treatment effects"
    domain={[0.25, 4]}
    ticks={[0.25, 0.5, 1, 2, 4]}
    groups={[{ label: "Randomized trials", rows: [
      { label: "Trial A", sublabel: "DFS", href: "/wiki/trial", hr: 0.5, ciLow: 0.1, ciHigh: 8, tone: "match", highlight: true },
      { label: "Trial B", hr: 8 },
    ] }]}
    legend={[{ tone: "match", label: "Matching subgroup" }]}
    favorsLeft="Treatment"
    favorsRight="Control"
  />);
  expect(html).toContain('role="table" aria-label="Treatment effects"');
  expect(html).toContain('role="rowgroup" aria-label="Randomized trials"');
  expect(html).toContain('href="/wiki/trial"');
  expect(html).toContain('data-highlight="true"');
  expect(html).toContain('--fp-null:50%');
  expect(html).toContain('data-cut-left="true" data-cut-right="true" style="left:0%;right:calc(100% - 100%)"');
  expect(html).toContain('class="fp-anchor" style="left:25%"');
  expect(html).toContain('> (0.10–8.00)</span>');
  expect(html).toContain('class="fp-outlier" data-edge="right"');
  expect(html).toContain('← Treatment');
  expect(html).toContain('Control →');
  expect(html).toContain('Matching subgroup. Extends beyond the plotted range');
});

test("supports a linear axis and retains CI text for assistive technology when hidden visually", () => {
  const html = renderToStaticMarkup(<ForestPlot
    metricLabel="Difference"
    scale="linear"
    nullValue={0}
    showCI={false}
    rows={[
      { label: "Study", href: "javascript:alert(1)", hr: -1, ciLow: -2, ciHigh: 2 },
      { label: "Partial CI", hr: 0, ciLow: -1 },
      { label: "Invalid CI", hr: 1, ciLow: 2, ciHigh: 3 },
    ]}
  />);
  expect(html).toContain('Difference (linear scale)');
  expect(html).toContain('--fp-null:50%');
  expect(html).toContain('class="fp-anchor" style="left:25%"');
  expect(html).toContain('class="fp-sr"> (-2.00–2.00)');
  expect(html.match(/class="fp-ci"/g)).toHaveLength(1);
  expect(html).not.toContain('href="javascript:');
});

test("handles point-only data, degenerate bounds and invalid log estimates", () => {
  const html = renderToStaticMarkup(<ForestPlot domain={[1, 1]} rows={[
    { label: "At null", hr: 1 },
    { label: "Invalid estimate", hr: 0 },
  ]}/>);
  expect(html).toContain('class="fp-anchor" style="left:50%"');
  expect(html).toContain('>0.5</span>');
  expect(html).toContain('>2</span>');
  expect(html).not.toContain('Invalid estimate');
  expect(html).not.toContain('class="fp-ci"');
});
