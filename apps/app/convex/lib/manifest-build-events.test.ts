/* eslint-disable no-restricted-syntax -- Fixtures inspect whole tables to prove which rows survive. */
import { expect, test } from "bun:test";
import { convexTest } from "convex-test";
import schema from "../schema";
import { internal } from "../_generated/api";
import { RETENTION_MS } from "../manifestBuildEvents";

const modules = { "../manifestBuildEvents.ts": () => import("../manifestBuildEvents"), "../_generated/server.js": () => import("../_generated/server") };
const event = (startedAt: number) => ({ version: 1 as const, startedAt, revision: 7, durationMs: 812, incremental: true, strategyReason: "delta", changedDocuments: 3, changedAssets: 1,
  outcome: "installed", failureStage: "none", phases: { revision: 12, deltaRead: 410, store: 300, install: 40 } });

test("build events are kept for 7 days, listed newest window first, then purged", async () => {
  const t = convexTest(schema, modules);
  const now = Date.now();
  await t.mutation(internal.manifestBuildEvents.record, { siteSlug: "alpha", event: event(now - 1_000) });
  await t.mutation(internal.manifestBuildEvents.record, { siteSlug: "beta", event: event(now - 2 * 86400_000) });
  await t.mutation(internal.manifestBuildEvents.record, { siteSlug: "alpha", event: event(now - RETENTION_MS - 60_000) });

  const week = await t.query(internal.manifestBuildEvents.list, {});
  expect(week.map(row => row.siteSlug).sort()).toEqual(["alpha", "beta"]);
  expect(week.find(row => row.siteSlug === "alpha")).toMatchObject({ changedAssets: 1, phases: { deltaRead: 410 }, outcome: "installed" });
  expect(await t.query(internal.manifestBuildEvents.list, { sinceMs: 86400_000 })).toHaveLength(1);
  expect(await t.query(internal.manifestBuildEvents.list, { siteSlug: "beta" })).toHaveLength(1);

  expect(await t.mutation(internal.manifestBuildEvents.purgeExpired, {})).toEqual({ deleted: 1 });
  expect(await t.run(ctx => ctx.db.query("manifestBuildEvents").collect())).toHaveLength(2);
});
