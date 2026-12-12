import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Expired sign-in sessions.
crons.hourly("purge expired user sessions", { minuteUTC: 7 }, internal.cleanup.purgeExpiredSessions, {});

// Manifest build events older than 7 days (manifestBuildEvents.ts).
crons.hourly("purge old manifest build events", { minuteUTC: 37 }, internal.manifestBuildEvents.purgeExpired, {});

crons.daily("previous day journal", { hourUTC: 16, minuteUTC: 0 }, internal.journalDigest.send, {});

export default crons;
