import fs from "node:fs";
import path from "node:path";

export function readRetirement(file: string): string[] {
  const paths: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(paths) || !paths.length || paths.length > 2048 || JSON.stringify(paths).length > 200_000 ||
      paths.some(p => typeof p !== "string" || p.length > 2048 || /^[a-z]:/i.test(p) ||
        /[\\*?\p{Cc}]/u.test(p) || p.split("/").some((part: string) => !part || part === "." || part === "..") ||
        !/[^/]\.[^/.]+$/.test(p) || (/\.mdx?$/i.test(p) && !/\.mdx?$/.test(p)))) {
    throw new Error("--retire-from requires a nonempty JSON array of exact vault-relative paths (max 2048 paths and 200000 characters)");
  }
  const keys = paths.map(p => /\.mdx?$/.test(p) ? "doc:" + p.replace(/\.mdx?$/, "") : "asset:" + p);
  if (new Set(keys).size !== keys.length) throw new Error("Duplicate retirement path or document slug");
  return paths;
}

export function requireAbsent(vault: string, paths: string[]) {
  if (!fs.statSync(vault).isDirectory()) throw new Error("Retirement requires a vault directory");
  for (const name of paths) {
    // Both extensions map to the same remote row. Check untracked and ignored
    // files too, and never mistake a dangling link or access error for absence.
    const candidates = /\.mdx?$/.test(name)
      ? [name.replace(/\.mdx?$/, ".md"), name.replace(/\.mdx?$/, ".mdx")] : [name];
    for (const candidate of candidates) {
      let current = vault;
      for (const part of candidate.split("/")) {
        current = path.join(current, part);
        const stat = fs.lstatSync(current, { throwIfNoEntry: false });
        if (!stat) break;
        if (stat.isSymbolicLink() || !stat.isDirectory() || current === path.join(vault, candidate)) {
          throw new Error(`Refusing to retire existing or symlinked vault path: ${candidate}`);
        }
      }
    }
  }
}

export function retirementCount(value: string | undefined, requested: boolean, dryRun: boolean) {
  if (!requested && value !== undefined) throw new Error("--confirm-retire requires --retire-from");
  if (value === undefined && (!requested || dryRun)) return;
  if (value === undefined || !/^(0|[1-9][0-9]*)$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new Error("Review --dry-run and supply --confirm-retire <n> with the exact nonnegative row count");
  }
  return Number(value);
}

export function reviewRetirement(paths: string[], plan: unknown, count: number | undefined, dryRun: boolean) {
  if (!Array.isArray(plan) || plan.length !== paths.length ||
      plan.some(status => !["remove", "owned", "unknown", "absent"].includes(status))) {
    throw new Error("Server did not return a complete retirement plan; update the server before retrying");
  }
  const removals = paths.filter((name, i) => {
    const action = plan[i] === "remove" ? "would retire" : plan[i] === "absent" ? "already absent"
      : plan[i] === "owned" ? "kept (still owned or referenced)" : "kept (unknown ownership)";
    console.log(`  ${action}: ${name}`);
    return plan[i] === "remove";
  });
  console.log(`Retirement plan: ${removals.length} rows. Confirm with --confirm-retire ${removals.length}`);
  if (!dryRun && count !== removals.length) throw new Error("Retirement count changed or incorrect; review a fresh --dry-run");
  return removals;
}
