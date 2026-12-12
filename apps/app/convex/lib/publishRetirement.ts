import { v } from "convex/values";

export const retirement = v.object({ paths: v.array(v.string()), referenced: v.array(v.string()) });
export const publishScope = v.object({
  documents: v.array(v.string()), assets: v.array(v.string()), retire: v.optional(retirement),
});

export type Retirement = { paths: string[]; referenced: string[] };

export function retirementKey(path: string) {
  if (/\.mdx?$/.test(path)) return { slug: path.replace(/\.mdx?$/, "") };
  const kind = /\.pdf$/i.test(path) ? "pdf" : "file";
  return { asset: `${kind}:${path}` };
}

export function validRetirementPaths(paths: unknown): paths is string[] {
  return Array.isArray(paths) && paths.length <= 2048 && paths.every(path =>
    typeof path === "string" && path.length <= 2048 && !/^[a-z]:/i.test(path) &&
    !/[\\*?\p{Cc}]/u.test(path) && path.split("/").every(part => part && part !== "." && part !== "..") &&
    /[^/]\.[^/.]+$/.test(path) && (!/\.mdx?$/i.test(path) || /\.mdx?$/.test(path)));
}

// Upserts and retirements are disjoint, including .md/.mdx aliases of a slug.
export function validRetirement(value: unknown, documents: string[], assets: string[]): value is Retirement {
  const input = value as Retirement;
  if (!input || !validRetirementPaths(input.paths) || !input.paths.length ||
      !validRetirementPaths(input.referenced) || JSON.stringify(input).length > 200_000) return false;
  const selected = new Set([...documents.map(slug => "doc:" + slug), ...assets]);
  const candidates = new Set<string>();
  for (const path of input.paths) {
    const { slug, asset } = retirementKey(path);
    const key = asset ?? "doc:" + slug;
    if (selected.has(key)) return false;
    selected.add(key);
    if (asset) candidates.add(path);
  }
  return input.referenced.every(path => candidates.has(path));
}
