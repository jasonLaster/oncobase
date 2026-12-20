// From apps/app after deploying Convex:
// bun scripts/admin/restrict-diana-history.ts --prod
// Review the IDs and reasons, then repeat with --apply <review digest>.
// Rerun dry after applying. Interrupted runs generate a new, smaller plan.
import { createHash } from "node:crypto";
import { internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { convexRun, splitDeploymentFlags } from "./convex-run";

const { deployment, rest } = splitDeploymentFlags(process.argv.slice(2));
const applying = rest[0] === "--apply" && rest.length === 2;
if (rest.length && !applying && !(rest.length === 1 && rest[0] === "--dry-run")) {
  throw new Error("Expected --dry-run (default) or --apply <review digest>");
}
const findings: Array<{ id: Id<"documentVersions">; reasons: string[] }> = [];
let cursor: string | null = null;
let scanned = 0;
do {
  const page: { scanned: number; findings: typeof findings; cursor: string | null } = convexRun(internal.migrations.historyPrivacyScan, { cursor }, deployment);
  if (page.cursor !== null && page.cursor === cursor) throw new Error("Stalled history scan");
  cursor = page.cursor;
  scanned += page.scanned;
  findings.push(...page.findings);
} while (cursor !== null);
const digest = createHash("sha256").update(JSON.stringify(findings)).digest("hex");
for (const finding of findings) console.log(JSON.stringify(finding));
console.log({ site: "diana", scanned, wouldRestrict: findings.length, digest });
if (applying) {
  if (rest[1] !== digest) throw new Error("History plan changed. Review the new dry run.");
  let restricted = 0;
  for (let i = 0; i < findings.length; i += 4) {
    const ids = findings.slice(i, i + 4).map(row => row.id);
    restricted += convexRun(internal.migrations.restrictHistory, { ids }, deployment);
  }
  console.log({ restricted, skippedSinceScan: findings.length - restricted });
}
