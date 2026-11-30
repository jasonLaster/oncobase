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

test("the index states shared folder facts once and nests index files under their data file", () => {
  const html = renderDataIndexHtml({
    datasets: [
      dataset("wgs/tumor.bam", { description: "Tumor alignment", timepoint: "2025" }),
      dataset("rna/counts.tsv"),
      dataset("wgs/tumor.bam.bai", { timepoint: "2026" }),
    ],
    private: [],
    privateTruncated: false,
    viewer: null,
  }, { signInHref: "/_auth/signin?next=%2F", canSignOut: false });
  expect(html.match(/Headers stripped\./g)).toHaveLength(2); // once per folder, not per file
  expect(html).not.toContain("<th>License</th>");
  // Timepoint differs inside wgs/, so it stays on each row.
  expect(html).toContain("<span>Timepoint: 2025</span>");
  const wgs = html.slice(html.indexOf(">wgs/<"), html.indexOf(">rna/<"));
  expect(wgs).toContain('<tr class="companion"><td class="file"><a class="name" href="/wgs/tumor.bam.bai">tumor.bam.bai</a>');
  expect(wgs.indexOf("tumor.bam.bai")).toBeGreaterThan(wgs.indexOf("Tumor alignment"));
});
