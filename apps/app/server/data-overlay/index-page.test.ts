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
)!;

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
  expect(html.indexOf('id="guide-title"')).toBeLessThan(html.indexOf('id="files-title"'));
  expect(html).not.toContain(quoted("/wgs/tumor.bam.bai"));
});

test("the file tree includes earlier public inventories and marks archived files without download links", () => {
  const html = renderDataIndexHtml(
    { datasets: [], publicUnavailable: true, private: [], privateTruncated: false, viewer: null },
    {
      signInHref: "/_auth/signin?next=%2F",
      canSignOut: false,
      earlierSources: [
        {
          id: "inputs", name: "Raw data", unavailable: true,
          files: [{ path: "Personalis NeXT WGS/reads.fastq.gz", url: "https://example.com/reads.fastq.gz", bytes: 1024, modified: "2026-07-14" }],
        },
        {
          id: "glacier", name: "Glacier archive", unavailable: false,
          files: [{ path: "aligned.bam", url: null, bytes: 2048, modified: "2026-07-14" }],
        },
      ],
    },
  );
  expect(html).toContain('href="/browse/inputs"');
  expect(html).toContain('href="https://example.com/reads.fastq.gz"');
  expect(html).toContain('<span class="name">aligned.bam</span><span class="desc">Restore required</span>');
  expect(html).toContain("Raw data listing is incomplete or unavailable.");
  expect(html).toContain("The public file listing is temporarily unavailable.");
});

test("signed-out visitors can request data through a prefilled email", () => {
  const html = render([]);
  const link = html.match(/href="(mailto:[^"]+)">Request private data<\/a>/)?.[1];
  expect(link).toBeDefined();
  const url = new URL(link!.replace("&#38;", "&"));
  expect(url.pathname).toBe("jason.laster.11@gmail.com");
  expect(url.searchParams.get("subject")).toBe("Diana TNBC private data request");
  expect(url.searchParams.get("body")).toContain("dataset or folder");
});

test("manifest slides have their own directory link outside WGS", () => {
  const html = render([dataset("slides/he-pilot/slide-01.svs"), dataset("wgs/tumor.bam")]);
  expect(html).toContain('href="/browse/slides/he-pilot"');
  expect(html).toContain('href="/slides/he-pilot/slide-01.svs"');
  expect(html).toContain('id="wgs"><details>');
  expect(html).toContain('Whole-genome sequencing');
  expect(html.indexOf('id="public-data"')).toBeLessThan(html.indexOf('id="private-data"'));
  expect(html).not.toContain("/browse/wgs/slides");
});
