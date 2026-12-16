import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Expired sign-in sessions.
crons.hourly("purge expired user sessions", { minuteUTC: 7 }, internal.cleanup.purgeExpiredSessions, {});

// Manifest build events older than 7 days (manifestBuildEvents.ts).
crons.hourly("purge old manifest build events", { minuteUTC: 37 }, internal.manifestBuildEvents.purgeExpired, {});

crons.daily("previous day journal", { hourUTC: 16, minuteUTC: 0 }, internal.journalDigest.send, {});

// Embedding queue (embeddingQueue.ts): restart the worker chain if a run died,
// and drop week-old batch events.
crons.interval("embedding queue safety net", { minutes: 5 }, internal.embeddingQueue.ensureWorker, {});
crons.hourly("purge old embedding queue events", { minuteUTC: 47 }, internal.embeddingQueue.purgeExpiredEvents, {});

export default crons;
