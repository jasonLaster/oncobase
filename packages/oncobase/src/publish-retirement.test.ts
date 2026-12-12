import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readRetirement, requireAbsent, retirementCount, reviewRetirement } from "./publish-retirement";

test("retirement requires exact, unique relative paths and a nonnegative confirmation", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retire-input-"));
  try {
    const file = path.join(dir, "list.json");
    for (const value of [null, [], [1], ["a"], ["/a.md"], ["C:/a.md"], ["a\\b.md"], ["../a.md"], ["./a.md"],
      ["a//b.md"], ["*.pdf"], ["a\0b.md"], ["a.md", "a.mdx"], ["x.jpg", "x.jpg"], ["x.MD"], Array(2049).fill("x.md")]) {
      fs.writeFileSync(file, JSON.stringify(value));
      expect(() => readRetirement(file)).toThrow();
    }
    for (const n of [undefined, "-1", "1.0", "1e2", "x", "", "9007199254740992"]) {
      expect(() => retirementCount(n, true, false)).toThrow();
    }
    expect(retirementCount(undefined, true, true)).toBeUndefined();
    expect(retirementCount("0", true, false)).toBe(0);
    expect(() => retirementCount("1", false, false)).toThrow();
    expect(() => reviewRetirement(["doc.md"], [], 1, false)).toThrow();
    expect(() => reviewRetirement(["doc.md"], ["unexpected"], 1, false)).toThrow();
    fs.writeFileSync(path.join(dir, "live.mdx"), "page");
    fs.symlinkSync("missing", path.join(dir, "link"));
    for (const entry of ["live.md", "live.mdx", "list.json", "link/file.pdf"]) {
      expect(() => requireAbsent(dir, [entry])).toThrow("Refusing to retire");
    }
    expect(() => requireAbsent(path.join(dir, "missing"), ["old.md"])).toThrow();
    requireAbsent(dir, ["gone/old.md", "gone.pdf"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CLI retires alone or after verified uploads, fails closed and releases the lease on refusal", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "retire-cli-"));
  const calls: string[] = [];
  let uploaded: any, begin: any, finish: any, status: any;
  let oldServer = false, resurrect = false, absent = false;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const step = new URL(request.url).pathname.split("/publish/")[1];
    calls.push(step);
    const body = await request.json();
    if (step === "scoped/begin") {
      begin = body;
      if (resurrect) fs.writeFileSync(path.join(dir, "old.md"), "restored");
      return Response.json({ scoped: true, capabilities: { complete: 1 }, runId: body.runId,
        missingDocumentSlugs: body.manifest.documents.map((doc: any) => doc.slug), missingAssetPaths: [],
        retirement: oldServer ? undefined : [absent ? "absent" : "remove", "owned", "absent"] });
    }
    if (step === "document") { uploaded = body; return Response.json({ ok: true }); }
    if (step === "state") return Response.json({ version: 1, documents: [{ slug: uploaded.slug, exists: true,
      contentHash: uploaded.hash, observedHash: uploaded.hash, hashFunctionVersion: 3, readerContentConsistent: true,
      sensitive: false, sensitiveInclude: [] }], assets: [] });
    if (step === "scoped/finish") { finish = body; return Response.json({ ok: true, revision: 2, retiredCount: absent ? 0 : 1 }); }
    if (step === "status") { status = body; return Response.json({ ready: true }); }
    if (step === "scoped/abort") return Response.json({ ok: true });
    return new Response("Unexpected endpoint", { status: 400 });
  } });
  try {
    fs.writeFileSync(path.join(dir, "new.md"), "# New\n![photo](photo.png)");
    fs.writeFileSync(path.join(dir, "upload.json"), '["new.md"]');
    fs.writeFileSync(path.join(dir, "retire.json"), '["old.md","photo.png","missing.pdf"]');
    const run = async (...extra: string[]) => {
      calls.length = 0;
      const args = ["--site", "fixture", "--vault", dir, "--no-profile", "--allow-dirty", "--embeddings", "skip", "--retire-from", "retire.json", ...extra];
      const config = { site: "fixture", vaultPath: dir, publishUrl: `http://127.0.0.1:${server.port}/api/publish` };
      const script = `import { mock } from "bun:test";
        mock.module(${JSON.stringify(path.join(import.meta.dir, "config.ts"))}, () => ({ loadConfig: () => (${JSON.stringify(config)}), loadPublishToken: () => "fixture" }));
        process.argv = ["bun", "publish", ...${JSON.stringify(args)}];
        await import(${JSON.stringify(path.join(import.meta.dir, "publish.ts"))});`;
      const child = Bun.spawn([process.execPath, "--eval", script], { cwd: dir, stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { output: out + err, code };
    };
    for (const flags of [[], ["--dry-run", "--force"], ["--dry-run", "--confirm-tombstone"], ["--dry-run", "--changed-since", "HEAD"]]) {
      expect((await run(...flags)).code).toBe(1);
      expect(calls).toEqual([]);
    }
    const dry = await run("--dry-run");
    expect(dry.code, dry.output).toBe(0);
    expect(dry.output).toContain("would retire: old.md");
    expect(dry.output).toContain("already absent: missing.pdf");
    expect(dry.output).toContain("kept (still owned or referenced): photo.png");
    expect(calls).toEqual(["scoped/begin"]);
    expect(begin.manifest).toEqual({ documents: [], assets: [] });
    expect(begin.dryRun).toBe(true);
    oldServer = true;
    expect((await run("--confirm-retire", "1")).code).toBe(1);
    expect(calls).toEqual(["scoped/begin", "scoped/abort"]);
    oldServer = false;
    expect((await run("--confirm-retire", "2", "--files-from", "upload.json")).code).toBe(1);
    expect(calls).toEqual(["scoped/begin", "scoped/abort"]);
    const combined = await run("--confirm-retire", "1", "--files-from", "upload.json", "--assets", "none");
    expect(combined.code, combined.output).toBe(0);
    expect(calls).toEqual(["scoped/begin", "document", "state", "scoped/finish", "status"]);
    expect(begin.retire.referenced).toEqual(["photo.png"]);
    expect(finish.retire).toEqual({ paths: ["old.md"], count: 1 });
    expect(status.retired).toEqual(["old.md"]);
    absent = true;
    expect((await run("--confirm-retire", "0")).code).toBe(0);
    expect(calls).toEqual(["scoped/begin", "scoped/finish", "status"]);
    resurrect = true;
    expect((await run("--confirm-retire", "0")).code).toBe(1);
    expect(calls).toEqual(["scoped/begin", "scoped/abort"]);
    expect((await run("--dry-run")).code).toBe(1);
    expect(calls).toEqual([]);
  } finally { await server.stop(true); fs.rmSync(dir, { recursive: true, force: true }); }
}, 20000);
