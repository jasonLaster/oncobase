import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Tests never read, write or prune the developer's real publish cache
// (~/.cache/oncobase-publish), including from spawned CLI children.
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "oncobase-test-publish-cache-"));
process.env.ONCOBASE_PUBLISH_CACHE_DIR = directory;
process.on("exit", () => fs.rmSync(directory, { recursive: true, force: true }));

// Bun.spawn children get the environment the process started with, not later
// process.env assignments; default them to the current environment.
const spawn = Bun.spawn as (...args: unknown[]) => unknown;
(Bun as { spawn: unknown }).spawn = (command: unknown, options?: object) =>
  Array.isArray(command)
    ? spawn(command, { env: { ...process.env }, ...options })
    : spawn({ env: { ...process.env }, ...(command as object) });
