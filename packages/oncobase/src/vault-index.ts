import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { publishProfile } from "./publish-profile";

// Persistent per-vault (and per-site) publish index. It holds metadata only:
// per-document stat, raw-content hash, parsed publish metadata and normalized
// outgoing references. Document bodies, asset bytes and credentials never
// enter it. Any doubt about the index means a full rebuild, never a guess.

/** Bump for parsing, sensitivity, reference, listing or format semantics. */
export const VAULT_INDEX_VERSION = 1;
const FORMAT = "oncobase-vault-index";
const MAX_INDEX_BYTES = 256 * 1024 * 1024;
/** Files modified this close to the scan start are "racy": stat cannot prove
 * the bytes we read are the bytes the stat describes, so re-check next time. */
/** Test seams: shrink the racy window to exercise git-only trust, or edit files
 * between the git snapshot and the reads to exercise the racy rule. */
export const vaultIndexTuning: { racyWindowMs: number; afterGitState?: () => void } = { racyWindowMs: 2_000 };
const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const PRUNE_MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000;
export const CACHE_SIZE_CAP_BYTES = 512 * 1024 * 1024;

export type VaultIndexMode = "incremental" | "content" | "metadata" | "refresh";
export type VaultIndexEntry = { filePath: string; relativePath: string };
export type IndexedDocumentMetadata = {
  slug: string; title: string; tags: string[]; sensitive: boolean; sensitiveInclude: string[]; hash: string;
};
export type IndexedDocument = { relativePath: string; document: IndexedDocumentMetadata; probes: string[] };

/** Numeric so it fits profile metrics; never a path or a message. */
export const IndexFallback = {
  none: 0, missing: 1, version: 2, vault: 3, corrupt: 4, gitUnavailable: 5, history: 6,
  refresh: 7, verify: 8, noGitBaseline: 9, gitLayout: 10, metadata: 11, notGit: 12,
} as const;
/** How changes were found: git = status/diff, stat = per-file stat, content = re-read every source. */
export const ChangeDetection = { git: 1, stat: 2, content: 3, rebuild: 4 } as const;

type DocumentRecord = {
  stamp: string; racy: boolean; link: boolean; rawHash: string;
  document: Omit<IndexedDocumentMetadata, "slug">; probes: string[];
};
// Compact on-disk tuple: [stamp, flags, rawHash, title, tags, sensitive, sensitiveInclude, hash, probes]
type DocumentTuple = [string, number, string, string, string[], 0 | 1, string[], string, string[]];
type GitBaseline = { root: string; vaultRelative: string; head: string };
type IndexPayload = { git: GitBaseline | null; verify: string[]; docs: Record<string, DocumentTuple> };
type LoadedIndex = { git: GitBaseline | null; verify: Set<string>; docs: Map<string, DocumentRecord> };

const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === "string");

export function defaultCacheDirectory() {
  return process.env.ONCOBASE_PUBLISH_CACHE_DIR || path.join(os.homedir(), ".cache", "oncobase-publish");
}

export function vaultIndexPath(vault: string, site?: string, directory = defaultCacheDirectory()) {
  const siteKey = digest(`site:${site ?? ""}`).slice(0, 16);
  return path.join(directory, `${digest(fs.realpathSync(vault))}-${siteKey}.vault-index.json`);
}

function toTuple(record: DocumentRecord): DocumentTuple {
  const { document: d } = record;
  return [record.stamp, (record.racy ? 1 : 0) | (record.link ? 2 : 0), record.rawHash, d.title, d.tags,
    d.sensitive ? 1 : 0, d.sensitiveInclude, d.hash, record.probes];
}

function fromTuple(value: unknown): DocumentRecord | undefined {
  if (!Array.isArray(value) || value.length !== 9) return undefined;
  const [stamp, flags, rawHash, title, tags, sensitive, sensitiveInclude, hash, probes] = value;
  if (typeof stamp !== "string" || typeof flags !== "number" || typeof rawHash !== "string" || typeof title !== "string" ||
    !strings(tags) || (sensitive !== 0 && sensitive !== 1) || !strings(sensitiveInclude) || typeof hash !== "string" ||
    !strings(probes) || probes.length % 2 !== 0) return undefined;
  return {
    stamp, racy: (flags & 1) !== 0, link: (flags & 2) !== 0, rawHash, probes,
    document: { title, tags, sensitive: sensitive === 1, sensitiveInclude, hash },
  };
}

function loadIndex(file: string, vault: string, site: string | undefined): LoadedIndex | number {
  let text: string;
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_INDEX_BYTES) return IndexFallback.corrupt;
    text = fs.readFileSync(file, "utf8");
  } catch { return IndexFallback.missing; }
  try {
    const newline = text.indexOf("\n");
    if (newline < 0) return IndexFallback.corrupt;
    const header = JSON.parse(text.slice(0, newline));
    if (header?.format !== FORMAT) return IndexFallback.corrupt;
    if (header.version !== VAULT_INDEX_VERSION) return IndexFallback.version;
    if (header.vault !== vault || header.site !== (site ?? null)) return IndexFallback.vault;
    const body = text.slice(newline + 1);
    if (digest(body) !== header.digest) return IndexFallback.corrupt;
    const payload = JSON.parse(body) as IndexPayload;
    if (!payload || typeof payload !== "object" || !strings(payload.verify) || !payload.docs || typeof payload.docs !== "object") return IndexFallback.corrupt;
    const git = payload.git;
    if (git !== null && (typeof git?.root !== "string" || typeof git.vaultRelative !== "string" || typeof git.head !== "string")) return IndexFallback.corrupt;
    const docs = new Map<string, DocumentRecord>();
    for (const [relativePath, tuple] of Object.entries(payload.docs)) {
      const record = fromTuple(tuple);
      if (!record) return IndexFallback.corrupt;
      docs.set(relativePath, record);
    }
    return { git, verify: new Set(payload.verify), docs };
  } catch { return IndexFallback.corrupt; }
}

function writeIndex(file: string, vault: string, site: string | undefined, payload: IndexPayload) {
  let temporary: string | undefined;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const body = JSON.stringify(payload);
    const header = JSON.stringify({ format: FORMAT, version: VAULT_INDEX_VERSION, vault, site: site ?? null, digest: digest(body) });
    temporary = `${file}.${randomUUID()}.tmp`;
    fs.writeFileSync(temporary, `${header}\n${body}`, { flag: "wx", mode: 0o600 });
    fs.renameSync(temporary, file);
    temporary = undefined;
    publishProfile.metric("bytes", header.length + 1 + body.length);
    return true;
  } catch {
    return false; // An unavailable cache never blocks correct publishing.
  } finally {
    if (temporary) { try { fs.rmSync(temporary, { force: true }); } catch { /* Best effort cleanup. */ } }
  }
}

/** Removes superseded caches: legacy dependency caches, stale temp files, indexes
 * for vaults that no longer exist or unused for 60 days, then oldest-first down
 * to a size cap. Deterministic names keep one index per vault/site. */
export function pruneCacheDirectory(directory: string, options: { keep?: string; now?: number; force?: boolean; capBytes?: number } = {}) {
  const now = options.now ?? Date.now();
  const marker = path.join(directory, ".last-prune");
  try {
    if (!options.force && now - fs.statSync(marker).mtimeMs < PRUNE_INTERVAL_MS) return 0;
  } catch { /* No marker yet. */ }
  let removed = 0;
  const remove = (file: string) => { try { fs.rmSync(file, { force: true }); removed++; } catch { /* Best effort. */ } };
  let names: string[];
  try { names = fs.readdirSync(directory); } catch { return 0; }
  const live: Array<{ file: string; size: number; mtimeMs: number }> = [];
  for (const name of names) {
    const file = path.join(directory, name);
    if (file === options.keep) continue;
    let stat: fs.Stats;
    try { stat = fs.lstatSync(file); } catch { continue; }
    if (!stat.isFile()) continue;
    if (/\.tmp$/.test(name)) { if (now - stat.mtimeMs > 60 * 60 * 1000) remove(file); continue; }
    if (/^[0-9a-f]{64}\.json$/.test(name)) { remove(file); continue; } // Legacy (pre-index) dependency cache.
    if (!/\.vault-index\.json$/.test(name)) continue;
    if (now - stat.mtimeMs > PRUNE_MAX_AGE_MS || !indexedVaultExists(file)) { remove(file); continue; }
    live.push({ file, size: stat.size, mtimeMs: stat.mtimeMs });
  }
  const cap = options.capBytes ?? CACHE_SIZE_CAP_BYTES;
  let total = live.reduce((sum, entry) => sum + entry.size, 0);
  if (options.keep) { try { total += fs.statSync(options.keep).size; } catch { /* Not written. */ } }
  for (const entry of live.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
    if (total <= cap) break;
    remove(entry.file);
    total -= entry.size;
  }
  try { fs.writeFileSync(marker, ""); fs.utimesSync(marker, now / 1000, now / 1000); } catch { /* Best effort. */ }
  return removed;
}

function indexedVaultExists(file: string) {
  try {
    const fd = fs.openSync(file, "r");
    try {
      const buffer = Buffer.alloc(8192);
      const head = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8");
      const newline = head.indexOf("\n");
      if (newline < 0) return false;
      const vault = JSON.parse(head.slice(0, newline))?.vault;
      return typeof vault === "string" && fs.existsSync(vault);
    } finally { fs.closeSync(fd); }
  } catch { return false; }
}

// ---------------------------------------------------------------------------
// Git state

type GitState = {
  root: string; vaultRelative: string; prefix: string; head: string;
  /** Vault-relative paths with any working-tree or index difference from HEAD. */
  changed: string[];
  /** Untracked, not ignored: exactly `ls-files --others --exclude-standard`. */
  untracked: string[];
  /** Index entries in index order (duplicates kept), as `ls-files --cached`. */
  cached: Array<{ relativePath: string; plain: boolean }>;
};

function git(cwd: string, args: string[]) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 256 * 1024 * 1024 });
}

function compareBytes(a: string, b: string) {
  return Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

/** Mirrors walk-vault's git listing; null when the vault is not in a usable git repo. */
function readGitState(resolvedVault: string): GitState | null {
  try {
    const [top, head] = git(resolvedVault, ["rev-parse", "--show-toplevel", "--verify", "HEAD"]).trim().split("\n");
    if (!top || !/^[0-9a-f]{40,64}$/.test(head ?? "")) return null;
    const root = fs.realpathSync(top);
    const vaultRelative = path.relative(root, resolvedVault) || ".";
    const prefix = vaultRelative === "." ? "" : `${vaultRelative.split(path.sep).join("/")}/`;
    const strip = (gitPath: string) => {
      const normalized = gitPath.split(path.sep).join("/");
      return prefix ? normalized.slice(prefix.length) : normalized;
    };
    const status = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--no-renames", "--", vaultRelative]);
    const changed: string[] = [], untracked: string[] = [];
    for (const record of status.split("\0")) {
      if (record.length < 4) continue;
      const relativePath = strip(record.slice(3));
      changed.push(relativePath);
      if (record.startsWith("??")) untracked.push(relativePath);
    }
    untracked.sort(compareBytes);
    const cached: GitState["cached"] = [];
    for (const record of git(root, ["ls-files", "-z", "--cached", "-s", "-t", "-v", "--", vaultRelative]).split("\0")) {
      if (!record) continue;
      const tab = record.indexOf("\t");
      if (tab < 0) return null;
      const mode = record.slice(2, 8);
      // Anything but a plain, regular, clean-tracked entry (assume-unchanged, skip-worktree,
      // unmerged, symlink, submodule) is verified against the filesystem on every run.
      cached.push({ relativePath: strip(record.slice(tab + 1)), plain: record[0] === "H" && (mode === "100644" || mode === "100755") });
    }
    return { root, vaultRelative, prefix, head: head!, changed, untracked, cached };
  } catch {
    return null;
  }
}

function readHead(resolvedVault: string) {
  try { return git(resolvedVault, ["rev-parse", "--verify", "HEAD"]).trim(); } catch { return null; }
}

function committedChanges(state: GitState, base: string): string[] | null {
  try {
    if (base === state.head) return [];
    execFileSync("git", ["-C", state.root, "merge-base", "--is-ancestor", base, state.head], { stdio: "ignore" });
    return git(state.root, ["diff", "--name-only", "-z", "--no-renames", "--no-relative", base, state.head, "--", state.vaultRelative])
      .split("\0").filter(Boolean).map(gitPath => {
        const normalized = gitPath.split(path.sep).join("/");
        return state.prefix ? normalized.slice(state.prefix.length) : normalized;
      });
  } catch {
    return null; // Not an ancestor, unknown object, or git failure.
  }
}

// ---------------------------------------------------------------------------
// Scan

export type ParsedSource<T> = { value: T; document: IndexedDocumentMetadata; probes: string[] };

export type VaultIndexScan<T> = {
  entries: VaultIndexEntry[];
  documents: IndexedDocument[];
  /** Parsed values for every source matched by mustRead, read during this scan. */
  fresh: Map<string, T>;
  stats: { indexHit: boolean; fallback: number; detection: number; examined: number; reread: number; changedPaths: number; written: boolean };
};

function stampOf(filePath: string) {
  const link = fs.lstatSync(filePath).isSymbolicLink();
  const s = fs.statSync(filePath, { bigint: true });
  const changedMs = Number((s.mtimeNs > s.ctimeNs ? s.mtimeNs : s.ctimeNs) / 1_000_000n);
  return { stamp: [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(":"), link, changedMs };
}

/**
 * Lists the vault and returns publish metadata for every source document,
 * re-reading only what may have changed since the stored index:
 * - incremental: git status/diff (plus files dirty or racy at the last scan);
 *   stat comparison when the vault is not a git repository.
 * - metadata: stat comparison for every source.
 * - content: re-read and hash every source (full verify), reusing parses.
 * - refresh: ignore the stored index and parse everything.
 */
export function scanVaultIndex<T>(options: {
  vault: string; site?: string; mode: VaultIndexMode; directory?: string;
  /** The exact full listing (walk-vault's vaultFiles). */
  listFiles: () => VaultIndexEntry[];
  /** walk-vault's exclusion filter, applied to git-derived listings. */
  accept: (relativePath: string) => boolean;
  isDocument: (relativePath: string) => boolean;
  mustRead?: (relativePath: string) => boolean;
  parse: (entry: VaultIndexEntry, raw: string) => ParsedSource<T>;
}): VaultIndexScan<T> {
  const resolvedVault = fs.realpathSync(options.vault);
  const directory = options.directory ?? defaultCacheDirectory();
  let file: string | undefined;
  try { file = vaultIndexPath(resolvedVault, options.site, directory); } catch { /* Unindexable vault path. */ }
  const scanStart = Date.now();
  const mustRead = options.mustRead ?? (() => false);

  const loaded = publishProfile.sync("scan.index.load", () => {
    const result = options.mode === "refresh" || !file ? IndexFallback.refresh : loadIndex(file, resolvedVault, options.site);
    publishProfile.metric("indexHit", typeof result === "number" ? 0 : 1);
    if (typeof result !== "number") publishProfile.metric("items", result.docs.size);
    return result;
  });
  const previous = typeof loaded === "number" ? undefined : loaded;

  const changes = publishProfile.sync("scan.index.changes", () => {
    const gitState = readGitState(resolvedVault);
    vaultIndexTuning.afterGitState?.();
    let fallback: number = typeof loaded === "number" ? loaded : IndexFallback.none;
    let detection: number = ChangeDetection.rebuild;
    let changed: Set<string> | undefined;
    if (options.mode === "content") { detection = ChangeDetection.content; fallback = IndexFallback.verify; }
    else if (options.mode === "metadata") { detection = previous ? ChangeDetection.stat : ChangeDetection.rebuild; fallback = previous ? IndexFallback.metadata : fallback; }
    else if (previous) {
      if (!gitState) {
        if (previous.git) fallback = IndexFallback.gitUnavailable;
        else { detection = ChangeDetection.stat; fallback = IndexFallback.notGit; }
      } else if (!previous.git) {
        fallback = IndexFallback.noGitBaseline;
      } else if (previous.git.root !== gitState.root || previous.git.vaultRelative !== gitState.vaultRelative) {
        fallback = IndexFallback.gitLayout;
      } else {
        const committed = committedChanges(gitState, previous.git.head);
        if (!committed) fallback = IndexFallback.history;
        else {
          detection = ChangeDetection.git;
          changed = new Set([...gitState.changed, ...committed, ...previous.verify]);
        }
      }
    }
    publishProfile.metric("indexFallback", fallback);
    publishProfile.metric("changeDetection", detection);
    if (changed) publishProfile.metric("changedPaths", changed.size);
    return { gitState, fallback, detection, changed };
  });
  const { gitState, fallback, detection, changed } = changes;

  // Listing. Git-derived listings reproduce vaultFiles exactly: untracked files
  // first in byte order, then index entries in index order, minus missing files.
  let entries: VaultIndexEntry[];
  if (detection === ChangeDetection.git && gitState && changed) {
    // Git paths are normalized, so plain concatenation equals walk-vault's path.join (and is ~10x cheaper).
    const join = path.sep === "/" && resolvedVault !== "/"
      ? (relativePath: string) => `${resolvedVault}/${relativePath}`
      : (relativePath: string) => path.join(resolvedVault, ...relativePath.split("/"));
    const toEntry = (relativePath: string) => ({ relativePath, filePath: join(relativePath) });
    entries = [];
    for (const relativePath of gitState.untracked) {
      const entry = toEntry(relativePath);
      if (fs.existsSync(entry.filePath) && options.accept(relativePath)) entries.push(entry);
    }
    for (const { relativePath, plain } of gitState.cached) {
      if (!options.accept(relativePath)) continue;
      const entry = toEntry(relativePath);
      // A plain index entry absent from status and the committed diff is clean, so it exists.
      if ((!plain || changed.has(relativePath)) && !fs.existsSync(entry.filePath)) continue;
      if (!plain) changed.add(relativePath);
      entries.push(entry);
    }
  } else {
    entries = options.listFiles();
  }

  const fresh = new Map<string, T>();
  const next = new Map<string, DocumentRecord>();
  const documents: IndexedDocument[] = [];
  let examined = 0, reread = 0, dirty = !previous;
  const read = (entry: VaultIndexEntry, previousRecord: DocumentRecord | undefined) => {
    reread++;
    const before = stampOf(entry.filePath);
    const raw = fs.readFileSync(entry.filePath, "utf8");
    const after = stampOf(entry.filePath);
    if (before.stamp !== after.stamp) throw new Error("Vault changed while indexing dependencies; retry publish");
    const rawHash = digest(raw).slice(0, 32);
    const racy = after.changedMs >= scanStart - vaultIndexTuning.racyWindowMs;
    const wanted = mustRead(entry.relativePath);
    if (previousRecord && !wanted && detection !== ChangeDetection.rebuild && previousRecord.rawHash === rawHash) {
      return { ...previousRecord, stamp: after.stamp, racy, link: after.link };
    }
    const parsed = options.parse(entry, raw);
    if (wanted) fresh.set(entry.relativePath, parsed.value);
    const { slug: _slug, ...document } = parsed.document;
    return { stamp: after.stamp, racy, link: after.link, rawHash, document, probes: parsed.probes } satisfies DocumentRecord;
  };

  publishProfile.sync("scan.index.documents", () => {
    for (const entry of entries) {
      const { relativePath } = entry;
      if (!options.isDocument(relativePath)) continue;
      const before = previous?.docs.get(relativePath);
      let record: DocumentRecord;
      const forced = mustRead(relativePath);
      if (detection === ChangeDetection.rebuild || detection === ChangeDetection.content || forced || !before) {
        if (detection !== ChangeDetection.rebuild && detection !== ChangeDetection.content) examined++;
        record = read(entry, before);
      } else if (detection === ChangeDetection.stat || before.racy || before.link || changed?.has(relativePath)) {
        examined++;
        const current = stampOf(entry.filePath);
        record = current.stamp === before.stamp && !before.racy && current.link === before.link ? before : read(entry, before);
      } else {
        record = before;
      }
      if (record !== before && (!before || record.stamp !== before.stamp || record.rawHash !== before.rawHash ||
        record.racy !== before.racy || record.link !== before.link)) dirty = true;
      next.set(relativePath, record);
      documents.push({
        relativePath,
        document: { slug: relativePath.replace(/\.(?:md|mdx)$/i, ""), ...record.document },
        probes: record.probes,
      });
    }
    if (detection === ChangeDetection.content || detection === ChangeDetection.rebuild) examined = documents.length;
    publishProfile.metric("filesExamined", examined);
    publishProfile.metric("filesReread", reread);
    publishProfile.metric("items", documents.length);
  });
  if (previous && previous.docs.size !== next.size) dirty = true;

  const verify = gitState ? [...new Set(gitState.changed)].sort() : [];
  const baseline: GitBaseline | null = gitState ? { root: gitState.root, vaultRelative: gitState.vaultRelative, head: gitState.head } : null;
  if (previous && (previous.git?.head !== baseline?.head || previous.git?.root !== baseline?.root ||
    previous.git?.vaultRelative !== baseline?.vaultRelative || previous.verify.size !== verify.length ||
    verify.some(p => !previous.verify.has(p)))) dirty = true;

  let written = false;
  if (file && dirty) {
    written = publishProfile.sync("scan.index.write", () => {
      // A HEAD that moved during the scan cannot be the baseline for these reads.
      if (gitState && readHead(resolvedVault) !== gitState.head) return false;
      const docs: Record<string, DocumentTuple> = {};
      for (const [relativePath, record] of next) docs[relativePath] = toTuple(record);
      const ok = writeIndex(file!, resolvedVault, options.site, { git: baseline, verify, docs });
      if (ok) publishProfile.sync("scan.index.prune", () => publishProfile.metric("items", pruneCacheDirectory(directory, { keep: file })));
      return ok;
    });
  }
  lastVaultIndexStats = {
    indexHit: Boolean(previous), fallback, detection, examined, reread,
    changedPaths: changed?.size ?? 0, written,
  };
  return { entries, documents, fresh, stats: lastVaultIndexStats };
}

/** The most recent scan's counters, for tests and diagnostics. */
export let lastVaultIndexStats: VaultIndexScan<unknown>["stats"] | undefined;

