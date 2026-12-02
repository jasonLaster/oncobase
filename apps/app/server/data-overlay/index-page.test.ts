import { expect, test } from "bun:test";
import { renderDataIndexHtml, type IndexDataset } from "./index-page";

const dataset = (path: string, overrides: Partial<IndexDataset> = {}): IndexDataset => ({
  path,
  url: `/${path}`,
  bytes: 1024,
  sha256: "a".repeat(64),
  description: null,
  source: "Lab A",
  timepoint: null,
  deidentification: "Headers stripped.",
  license: null,
  ...overrides,
});

const render = (datasets: IndexDataset[]) => renderDataIndexHtml(
  { datasets, publicUnavailable: false, private: [], privateTruncated: false, viewer: null },
  { signInHref: "/_auth/signin?next=%2F", canSignOut: false },
);

test("the file tree states shared folder facts once and nests index files under their data file", () => {
  const html = render([
    dataset("wgs/tumor.bam", { description: "Tumor alignment", timepoint: "2025" }),
    dataset("rna/counts.tsv"),
    dataset("wgs/tumor.bam.bai", { timepoint: "2026" }),
  ]);
  expect(html.match(/Headers stripped\./g)).toHaveLength(2); // once per folder, not per file
  expect(html).not.toContain("License");
  // Timepoint differs inside wgs/, so it stays on each row.
  expect(html).toContain("<span>Timepoint: 2025</span>");
  const wgs = html.slice(html.indexOf('<span class="name">wgs</span>'), html.indexOf('<span class="name">rna</span>'));
  expect(wgs).toContain('<li class="file companion" data-search="wgs/tumor.bam.bai ">');
  expect(wgs.indexOf("tumor.bam.bai")).toBeGreaterThan(wgs.indexOf("Tumor alignment"));
});

test("the download guide points at a real public data file, not an index", () => {
  const html = render([
    dataset("wgs/tumor.bam.bai", { bytes: 1024 }),
    dataset("wgs/tumor.bam", { bytes: 50 * 1024 ** 3 }),
    dataset("wgs/segments.txt", { bytes: 2048 }),
  ]);
  const quoted = (url: string) => `&#39;https://data.diana-tnbc.com${url}&#39;`;
  expect(html).toContain(quoted("/wgs/segments.txt")); // small single-file example
  expect(html).toContain(quoted("/wgs/tumor.bam")); // resume example uses the largest file
  expect(html).not.toContain(quoted("/wgs/tumor.bam.bai"));
});
