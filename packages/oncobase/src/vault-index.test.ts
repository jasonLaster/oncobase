import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readPublishSelection } from "./publish-scope";
import * as vaultIndex from "./vault-index";
import { ChangeDetection, IndexFallback, pruneCacheDirectory, vaultIndexPath, vaultIndexTuning } from "./vault-index";

// Equivalence: after every random edit, the incremental index must give exactly
// the selection a from-scratch full scan (cache "off") gives — documents, asset
// hashes, ownerSlugs, sensitivity and visibilityHash — and must store the same
// per-document metadata a rebuilt index stores.

const roots: string[] = [];
afterAll(() => { for (const root of roots) fs.rmSync(root, { recursive: true, force: true }); });

function rng(seed: number) {
  return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
}

type Fixture = { root: string; vault: string; cache: string; git: (...args: string[]) => string };

function fixture(vaultSubdir: string): Fixture {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-index-"));
  roots.push(root);
  const repo = path.join(root, "repo");
  const vault = vaultSubdir ? path.join(repo, vaultSubdir) : repo;
  fs.mkdirSync(vault, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  git("config", "commit.gpgsign", "false");
  if (vaultSubdir) fs.writeFileSync(path.join(repo, "outside.md"), "[[a0.png]] sensitive: true");
  return { root, vault, cache: path.join(root, "cache"), git };
}

function listFiles(dir: string, base = ""): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git") continue;
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...listFiles(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out;
}

function storedDocuments(file: string) {
  const body = fs.readFileSync(file, "utf8").split("\n")[1];
  const docs = JSON.parse(body).docs as Record<string, unknown[]>;
  // Drop stat stamps and racy/link flags: they describe when a file was read, not what it says.
  return Object.fromEntries(Object.entries(docs).map(([key, tuple]) => [key, tuple.slice(2)]));
}

function runSequence(seed: number, options: { vaultSubdir: string; steps: number; racyWindowMs: number }) {
  const f = fixture(options.vaultSubdir);
  const random = rng(seed);
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)];
  const vaultPath = (rel: string) => path.join(f.vault, rel);
  const write = (rel: string, text: string) => { fs.mkdirSync(path.dirname(vaultPath(rel)), { recursive: true }); fs.writeFileSync(vaultPath(rel), text); };
  const files = () => listFiles(f.vault);
  const docs = () => files().filter(rel => /\.mdx?$/.test(rel) && !rel.startsWith(".") && !rel.includes("/."));
  const assets = () => files().filter(rel => /\.(png|pdf|csv)$/.test(rel));
  let counter = 0;
  const reference = () => {
    const targets = assets();
    const target = targets.length && random() < 0.85 ? pick(targets) : `missing-${counter}.png`;
    const style = Math.floor(random() * 5);
    if (style === 0) return `![[${path.posix.basename(target)}]]`;
    if (style === 1) return `![fig](/${target})`;
    if (style === 2) return `[pdf](${encodeURI(target)})`;
    if (style === 3) return `<img src="${target.replace(/-dark\./, "-light.")}" data-theme-pair>`;
    return `[[${path.posix.basename(pick(docs()) ?? "home.md").replace(/\.mdx?$/, "")}]]`;
  };
  const docText = (sensitive: boolean) => {
    counter++;
    const front = [`tags: [t${counter % 3}${random() < 0.2 ? ", echo-sensitive" : ""}]`];
    if (sensitive) front.push("sensitive: true");
    if (random() < 0.2) front.push(`sensitive-include: [group${counter % 2}]`);
    if (random() < 0.3) front.push(`title: Title ${counter}`);
    const refs = Array.from({ length: 1 + Math.floor(random() * 3) }, reference);
    return `---\n${front.join("\n")}\n---\n# Heading ${counter}\n\nBody ${counter}\n${refs.join("\n")}\n`;
  };
  const dirs = ["", "notes/", "notes/deep/", "media/"];
  const newDoc = () => `${pick(dirs)}doc-${++counter}.${random() < 0.1 ? "mdx" : "md"}`;
  const newAsset = () => {
    // Non-ASCII names and "-"/"."/"/" neighbours pin git's byte ordering of untracked and indexed paths.
    const stem = pick(["a", "ä", "\u{1F600}", "a-b", "a.b", "\uFF21"]);
    const name = random() < 0.25 && assets().length ? path.posix.basename(pick(assets())) : `${stem}${++counter}.${pick(["png", "png", "pdf", "csv"])}`;
    return `${pick(["", "media/", "media/sub/", "notes/", "mé/", "media-x/", "media.x/"])}${name}`;
  };

  // Seed vault.
  for (let i = 0; i < 6; i++) write(newAsset(), `bytes ${i}`);
  write("pair-light.png", "light"); write("pair-dark.png", "dark");
  for (let i = 0; i < 6; i++) write(newDoc(), docText(i % 3 === 0));
  write("home.md", docText(false));
  write("home.png", "stem-owned");
  f.git("add", "-A"); f.git("commit", "-qm", "seed");
  // Untracked names whose UTF-8 byte order differs from JavaScript's UTF-16 order.
  write("media/\u{1F600}-untracked.png", "emoji"); write("media/\uFF21-untracked.png", "fullwidth");
  const commits = [f.git("rev-parse", "HEAD").trim()];

  const operations: Record<string, () => void> = {
    addDoc: () => write(newDoc(), docText(random() < 0.3)),
    editDoc: () => { const d = pick(docs()); if (d) write(d, docText(/sensitive: true/.test(fs.readFileSync(vaultPath(d), "utf8")))); },
    appendReference: () => { const d = pick(docs()); if (d) fs.appendFileSync(vaultPath(d), `\n${reference()}\n`); },
    flipSensitivity: () => {
      const d = pick(docs()); if (!d) return;
      const text = fs.readFileSync(vaultPath(d), "utf8");
      write(d, text.includes("sensitive: true\n") ? text.replace("sensitive: true\n", "") : text.replace(/^---\n/, "---\nsensitive: true\n"));
    },
    sameSizeEdit: () => {
      // Same size, restored mtime: ctime (stat) and git must still notice.
      const d = pick(docs()); if (!d) return;
      const before = fs.statSync(vaultPath(d));
      const text = fs.readFileSync(vaultPath(d), "utf8");
      write(d, text.includes("sensitive: true\n") ? text.replace("sensitive: true\n", "sensitive: none\n") : text.replace(/Body/, "Bodz"));
      fs.utimesSync(vaultPath(d), before.atime, before.mtime);
    },
    renameDoc: () => { const d = pick(docs()); if (d && docs().length > 2) { const to = newDoc(); fs.mkdirSync(path.dirname(vaultPath(to)), { recursive: true }); fs.renameSync(vaultPath(d), vaultPath(to)); } },
    deleteDoc: () => { const d = pick(docs()); if (d && d !== "home.md" && docs().length > 2) fs.unlinkSync(vaultPath(d)); },
    addAsset: () => write(newAsset(), `asset ${++counter}`),
    editAsset: () => { const a = pick(assets()); if (a) write(a, `edited ${++counter}`); },
    removeAsset: () => { const a = pick(assets()); if (a) fs.unlinkSync(vaultPath(a)); },
    renameAsset: () => { const a = pick(assets()); if (a) { const to = newAsset(); fs.mkdirSync(path.dirname(vaultPath(to)), { recursive: true }); fs.renameSync(vaultPath(a), vaultPath(to)); } },
    commitAll: () => { f.git("add", "-A"); f.git("commit", "-qm", `c${counter}`, "--allow-empty"); commits.push(f.git("rev-parse", "HEAD").trim()); },
    commitSome: () => {
      const d = pick(files()); if (!d) return;
      f.git("add", "--", path.relative(path.join(f.root, "repo"), vaultPath(d)));
      f.git("commit", "-qm", `s${counter}`, "--allow-empty"); commits.push(f.git("rev-parse", "HEAD").trim());
    },
    stageOnly: () => { const d = pick(files()); if (d) f.git("add", "--", path.relative(path.join(f.root, "repo"), vaultPath(d))); },
    revertWorkingTree: () => { f.git("checkout", "-q", "--", "."); },
    resetToOlderCommit: () => { f.git("reset", "-q", "--hard", commits.length > 1 && random() < 0.5 ? commits[commits.length - 2] : pick(commits)); },
    gitignore: () => write(".gitignore", random() < 0.5 ? `*.csv\nnotes/deep/\n` : ""),
    oncobaseignore: () => write(".oncobaseignore", random() < 0.5 ? `media/sub/\n${pick(docs()) ?? ""}\n` : ""),
    excludedDir: () => write(`Clippings/clip-${++counter}.md`, docText(false)),
    assumeUnchanged: () => {
      // Git stops reporting edits to assume-unchanged files; the index must re-check them itself.
      const d = pick(docs()); if (!d) return;
      const repoPath = path.relative(path.join(f.root, "repo"), vaultPath(d));
      try { f.git("update-index", "--assume-unchanged", "--", repoPath); } catch { return; }
      fs.appendFileSync(vaultPath(d), `\n${reference()}\nsensitive-note\n`);
    },
  };
  const names = Object.keys(operations);
  operations.resetToSeed = () => { f.git("reset", "-q", "--hard", commits[0]); };
  const previousTuning = vaultIndexTuning.racyWindowMs;
  vaultIndexTuning.racyWindowMs = options.racyWindowMs;
  const fallbacks = new Set<number>();
  const detections = new Set<number>();
  const caches = { incremental: path.join(f.cache, "incremental"), refresh: path.join(f.cache, "refresh"), content: path.join(f.cache, "content"), metadata: path.join(f.cache, "metadata") };
  try {
    for (let step = 0; step < options.steps; step++) {
      // Fixed early steps guarantee committed-diff and rewritten-history coverage.
      const name = step === 0 ? "addDoc" : step === 3 ? "commitAll" : step === 4 ? "flipSensitivity" : step === 5 ? "resetToSeed" : step === 7 ? "assumeUnchanged" : pick(names);
      operations[name]();
      const available = docs().filter(d => !/^(Clippings|notes\/deep)\//.test(d));
      const scopeDocs = [...new Set([pick(available), pick(available)])].filter(Boolean);
      const scope = new Set(scopeDocs.map(d => d.replace(/\.mdx?$/, "")));
      const context = `seed ${seed} step ${step} after ${name}; scope ${[...scope].join(",")}`;
      for (const assetMode of ["all", "referenced"] as const) {
        let expected: ReturnType<typeof readPublishSelection> | string;
        try { expected = readPublishSelection(f.vault, scope, assetMode, "off"); } catch (error) { expected = (error as Error).message; }
        const read = (mode: "incremental" | "content" | "metadata" | "refresh"): unknown => {
          try { return readPublishSelection(f.vault, scope, assetMode, mode, caches[mode], undefined, undefined, "site"); } catch (error) { return (error as Error).message; }
        };
        expect(read("incremental"), context).toEqual(expected);
        const stats = vaultIndex.lastVaultIndexStats;
        if (stats) { fallbacks.add(stats.fallback); detections.add(stats.detection); }
        if (assetMode === "all") {
          if (step % 3 === 0) expect(read(step % 2 ? "content" : "metadata"), context).toEqual(expected);
          expect(read("refresh"), context).toEqual(expected);
          if (typeof expected !== "string") {
            expect(storedDocuments(vaultIndexPath(f.vault, "site", caches.incremental)), context)
              .toEqual(storedDocuments(vaultIndexPath(f.vault, "site", caches.refresh)));
          }
        }
      }
    }
  } finally {
    vaultIndexTuning.racyWindowMs = previousTuning;
  }
  return { fallbacks, detections };
}

for (const [seed, vaultSubdir, racyWindowMs] of [[1, "vault", -1e12], [2, "", -1e12], [3, "vault", 2_000]] as const) {
  test(`incremental index equals a full scan across random edits (seed ${seed}, ${vaultSubdir ? "subdirectory" : "repository root"} vault, ${racyWindowMs > 0 ? "racy window on" : "git trust only"})`, () => {
    const { detections, fallbacks } = runSequence(seed, { vaultSubdir, steps: racyWindowMs > 0 ? 12 : 26, racyWindowMs });
    expect(detections.has(ChangeDetection.git)).toBe(true);
    if (racyWindowMs < 0) expect(fallbacks.has(IndexFallback.history)).toBe(true);
  }, 120_000);
}

test("non-git vaults fall back to stat comparison and match a full scan", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-index-nogit-"));
  roots.push(root);
  const vault = path.join(root, "vault"), cache = path.join(root, "cache");
  fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, "home.md"), "# Home\n![[a.png]]");
  fs.writeFileSync(path.join(vault, "other.md"), "---\nsensitive: true\n---\n![[a.png]]");
  fs.writeFileSync(path.join(vault, "a.png"), "a");
  const scope = new Set(["home"]);
  const check = () => expect(readPublishSelection(vault, scope, "all", "incremental", cache)).toEqual(readPublishSelection(vault, scope, "all", "off"));
  check();
  check();
  fs.writeFileSync(path.join(vault, "other.md"), "---\nsensitive: false\n---\n![[a.png]]");
  check();
  fs.unlinkSync(path.join(vault, "other.md"));
  check();
});

test("index is written atomically with private permissions and pruning keeps the newest per vault/site under a cap", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vault-index-prune-"));
  roots.push(root);
  const cache = path.join(root, "cache");
  fs.mkdirSync(cache);
  const vault = path.join(root, "vault");
  fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, "home.md"), "# Home");
  readPublishSelection(vault, new Set(["home"]), "referenced", "incremental", cache, undefined, undefined, "site-a");
  const kept = vaultIndexPath(vault, "site-a", cache);
  expect(fs.statSync(kept).mode & 0o777).toBe(0o600);
  expect(fs.readdirSync(cache).filter(name => name.endsWith(".tmp"))).toEqual([]);
  const now = Date.now();
  const make = (name: string, content: string, ageMs: number) => {
    const file = path.join(cache, name);
    fs.writeFileSync(file, content);
    fs.utimesSync(file, (now - ageMs) / 1000, (now - ageMs) / 1000);
    return file;
  };
  const header = (vaultPath: string) => `${JSON.stringify({ format: "oncobase-vault-index", vault: vaultPath })}\n${"x".repeat(1000)}`;
  const legacy = make(`${"a".repeat(64)}.json`, "{}", 0);
  const staleTemp = make("x.vault-index.json.1.tmp", "", 2 * 60 * 60 * 1000);
  const goneVault = make(`${"b".repeat(64)}-0.vault-index.json`, header(path.join(root, "deleted-vault")), 0);
  const old = make(`${"c".repeat(64)}-0.vault-index.json`, header(vault), 90 * 24 * 60 * 60 * 1000);
  const older = make(`${"d".repeat(64)}-0.vault-index.json`, header(vault), 2_000);
  const newer = make(`${"e".repeat(64)}-0.vault-index.json`, header(vault), 1_000);
  const removed = pruneCacheDirectory(cache, { keep: kept, force: true, now, capBytes: fs.statSync(kept).size + 1500 });
  expect(removed).toBe(5);
  for (const file of [legacy, staleTemp, goneVault, old, older]) expect(fs.existsSync(file)).toBe(false);
  for (const file of [kept, newer]) expect(fs.existsSync(file)).toBe(true);
  // Throttled: a second prune inside the interval does nothing.
  make(`${"f".repeat(64)}.json`, "{}", 0);
  expect(pruneCacheDirectory(cache, { keep: kept })).toBe(0);
});

test("index history fallbacks: a rewritten HEAD rebuilds, a descendant HEAD is incremental", () => {
  const f = fixture("vault");
  fs.writeFileSync(path.join(f.vault, "home.md"), "# Home\n![[a.png]]");
  fs.writeFileSync(path.join(f.vault, "a.png"), "a");
  f.git("add", "-A"); f.git("commit", "-qm", "one");
  const scope = new Set(["home"]);
  const profile = () => {
    const file = vaultIndexPath(f.vault, undefined, f.cache);
    return JSON.parse(fs.readFileSync(file, "utf8").split("\n")[1]).git.head as string;
  };
  readPublishSelection(f.vault, scope, "all", "incremental", f.cache);
  const first = profile();
  fs.writeFileSync(path.join(f.vault, "b.md"), "---\nsensitive: true\n---\n![[a.png]]");
  f.git("add", "-A"); f.git("commit", "-qm", "two");
  expect(readPublishSelection(f.vault, scope, "all", "incremental", f.cache)).toEqual(readPublishSelection(f.vault, scope, "all", "off"));
  expect(profile()).not.toBe(first);
  f.git("reset", "-q", "--hard", first);
  const afterReset = readPublishSelection(f.vault, scope, "all", "incremental", f.cache);
  expect(afterReset).toEqual(readPublishSelection(f.vault, scope, "all", "off"));
  expect(afterReset.assets[0].sensitive).toBe(false);
  expect(profile()).toBe(first);
  expect(IndexFallback.history).toBeGreaterThan(0);
});

test("a source edited between the git snapshot and its read is re-checked after it is reverted", () => {
  const f = fixture("vault");
  fs.writeFileSync(path.join(f.vault, "home.md"), "# Home");
  fs.writeFileSync(path.join(f.vault, "owner.md"), "# Owner\n![[a.png]]");
  fs.writeFileSync(path.join(f.vault, "a.png"), "a");
  f.git("add", "-A"); f.git("commit", "-qm", "one");
  const all = (scope: Set<string>) => readPublishSelection(f.vault, scope, "all", "incremental", f.cache);
  all(new Set(["home"]));
  // Status sees owner.md clean, then it gains sensitivity before it is read.
  vaultIndexTuning.afterGitState = () => fs.writeFileSync(path.join(f.vault, "owner.md"), "---\nsensitive: true\n---\n![[a.png]]");
  try { expect(all(new Set(["owner"])).assets[0].sensitive).toBe(true); }
  finally { vaultIndexTuning.afterGitState = undefined; }
  f.git("checkout", "-q", "--", ".");
  const scope = new Set(["home"]);
  const reverted = all(scope);
  expect(reverted).toEqual(readPublishSelection(f.vault, scope, "all", "off"));
  expect(reverted.assets[0].sensitive).toBe(false);
});
