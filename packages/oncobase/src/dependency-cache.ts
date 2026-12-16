// Publish-scan cache modes. The persistent index itself lives in vault-index.ts.
//   incremental (default) — git status/diff (stat when not a git repo) decides what to re-read
//   content  — full verify: re-read and hash every source, reusing unchanged parses
//   metadata — trust device/inode/size/mtime/ctime for every source
//   refresh  — ignore the stored index and rebuild it
//   off      — no index: parse the whole vault in memory (the reference result)
export type DependencyCacheMode = "incremental" | "content" | "metadata" | "off" | "refresh";

export const DEPENDENCY_CACHE_MODES: readonly DependencyCacheMode[] = ["incremental", "content", "metadata", "off", "refresh"];

export { vaultIndexPath as dependencyCachePath, defaultCacheDirectory } from "./vault-index";
