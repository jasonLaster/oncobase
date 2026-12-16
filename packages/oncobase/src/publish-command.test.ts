import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("CLI dry-run cannot sync/write; skipped asset makes a real publish fail and abort", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-command-"));
  const calls: string[] = [];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const step = new URL(request.url).pathname.split("/publish/")[1];
    calls.push(step);
    const body = await request.json();
    if (step === "scoped/begin") return Response.json({ scoped: true, runId: body.runId,
      missingDocumentSlugs: [], missingAssetPaths: ["image.png"], staleDocumentSlugs: [], staleAssetPaths: [],
      assetChanges: [{ path: "image.png", kind: "file", reason: "hashMismatch" }],
    });
    if (step === "scoped/abort") return Response.json({ ok: true });
    throw new Error(`Unexpected endpoint ${step}`);
  } });
  try {
    fs.writeFileSync(path.join(dir, "home.md"), "# Home\n![image](image.png)");
    fs.writeFileSync(path.join(dir, "image.png"), "image");
    const scopeFile = path.join(dir, "scope.json");
    fs.writeFileSync(scopeFile, '["home.md"]');
    const source = import.meta.dir;
    const run = async (extra: string[]) => {
      const script = `import {mock} from "bun:test";
        mock.module(${JSON.stringify(path.join(source, "config.ts"))}, () => ({loadConfig: () => (${JSON.stringify({ site: "fixture", vaultPath: dir, publishUrl: `http://127.0.0.1:${server.port}/api/publish` })}), loadPublishToken: () => "fixture"}));
        mock.module(${JSON.stringify(path.join(source, "blob.ts"))}, () => ({sitePut: async () => {throw new Error("fixture upload failure")}}));
        process.argv = ["bun", "publish", ...${JSON.stringify(["--site", "fixture", "--files-from", scopeFile, "--embeddings", "skip", "--allow-dirty", "--profile", path.join(dir, `profile-${crypto.randomUUID()}.json`), ...extra])}];
        await import(${JSON.stringify(path.join(source, "publish.ts"))});`;
      const child = Bun.spawn([process.execPath, "--eval", script], { cwd: dir, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { output: stdout + stderr, exitCode };
    };
    const dry = await run(["--dry-run"]);
    expect(dry.exitCode, dry.output).toBe(0);
    expect(dry.output).toContain("sync=none");
    expect(calls).toEqual(["scoped/begin"]);
    calls.length = 0;
    const failed = await run([]);
    expect(failed.exitCode).toBe(1);
    expect(failed.output).toContain("refusing to report success");
    expect(failed.output).not.toContain("Published 0 documents");
    expect(calls).toEqual(["scoped/begin", "scoped/abort"]);
    expect(fs.existsSync(path.join(dir, ".skipped-assets.txt"))).toBe(true);
    calls.length = 0;
    const typo = await run(["--asset", "none"]);
    expect(typo.exitCode).toBe(1);
    expect(calls).toEqual([]);
  } finally { server.stop(true); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("CLI reports success only after content and reader confirmation; a committed mismatch stays a failure", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-confirm-"));
  const calls: string[] = [];
  let published: any;
  let mismatch = false, readinessCalls = 0, combined = false;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const step = new URL(request.url).pathname.split("/publish/")[1];
    calls.push(step);
    const body = await request.json();
    if (step === "scoped/begin") return Response.json({ scoped: true, capabilities: combined ? { complete: 1 } : undefined, runId: body.runId, missingDocumentSlugs: ["home"], missingAssetPaths: [], staleDocumentSlugs: [], staleAssetPaths: [], assetChanges: [] });
    if (step === "document") { published = body; return Response.json({ ok: true }); }
    if (step === "state") return Response.json({ version: 1, documents: [{ slug: published.slug, exists: true, contentHash: published.hash, observedHash: published.hash, readerContentConsistent: true, hashFunctionVersion: published.hashFunctionVersion, sensitive: published.sensitive, sensitiveInclude: published.sensitiveInclude }], assets: [] });
    if (step === "scoped/complete") {
      expect(body.documents[0].hash).toBe(published.hash);
      expect(body.verification).toBe("content");
      return Response.json({ committed: true, revision: 2, ready: !mismatch, documentMismatches: mismatch ? 1 : 0 });
    }
    if (step === "scoped/finish") return Response.json({ ok: true, revision: 2 });
    if (step === "status") {
      readinessCalls++;
      return Response.json(mismatch ? { ready: false, documentMismatches: 1 } : { ready: readinessCalls > 1 });
    }
    throw new Error(`Unexpected endpoint ${step}`);
  } });
  try {
    fs.writeFileSync(path.join(dir, "home.md"), "# Home\nPublished body");
    const scope = path.join(dir, "scope.json");
    fs.writeFileSync(scope, '["home.md"]');
    const run = async () => {
      const script = `import {mock} from "bun:test";
        mock.module(${JSON.stringify(path.join(import.meta.dir, "config.ts"))}, () => ({ loadConfig: () => (${JSON.stringify({ site: "fixture", vaultPath: path.join(dir, "unused-config-path"), publishUrl: `http://127.0.0.1:${server.port}/api/publish` })}), loadPublishToken: () => "fixture" }));
        process.argv = ["bun", "publish", ...${JSON.stringify(["--site", "fixture", "--vault", dir, "--files-from", scope, "--assets", "none", "--embeddings", "skip", "--allow-dirty", "--profile", path.join(dir, `profile-${crypto.randomUUID()}.json`)])}];
        await import(${JSON.stringify(path.join(import.meta.dir, "publish.ts"))});`;
      const child = Bun.spawn([process.execPath, "--eval", script], { cwd: dir, stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { output: out + err, code };
    };
    const success = await run();
    expect(success.code, success.output).toBe(0);
    expect(success.output).toContain("Published 1 documents");
    expect(calls).toEqual(["scoped/begin", "document", "state", "scoped/finish", "status", "status"]);
    mismatch = true; calls.length = 0;
    const failed = await run();
    expect(failed.code).toBe(1);
    expect(failed.output).toContain("Data committed, but reader readiness could not be confirmed");
    expect(failed.output).not.toContain("Published 1 documents");
    expect(calls).not.toContain("scoped/abort");
    combined = true; mismatch = false; calls.length = 0;
    expect((await run()).code).toBe(0);
    expect(calls).toEqual(["scoped/begin", "document", "scoped/complete"]);
    mismatch = true; calls.length = 0;
    const rejected = await run();
    expect(rejected.code).toBe(1);
    expect(rejected.output).not.toContain("Published 1 documents");
    expect(calls).not.toContain("scoped/abort");
  } finally { server.stop(true); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("assets verify by put ETag and register in batches when the server supports it", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-asset-batch-"));
  const calls: string[] = [];
  const registered: any[] = [];
  let batchCapability: number | undefined = 64;
  const names = ["a.png", "b.png", "c.png"];
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const step = new URL(request.url).pathname.split("/publish/")[1];
    calls.push(step);
    const body = await request.json();
    if (step === "scoped/begin") return Response.json({ scoped: true, runId: body.runId, capabilities: { complete: 1, assetBatch: batchCapability },
      missingDocumentSlugs: [], missingAssetPaths: names, staleDocumentSlugs: [], staleAssetPaths: [],
      assetChanges: names.map(name => ({ path: name, kind: "file", reason: "missingRemoteAssetRow" })) });
    if (step === "assets") { registered.push(...body.assets); return Response.json({ ok: true, count: body.assets.length }); }
    if (step === "asset") { registered.push(body); return Response.json({ ok: true }); }
    if (step === "scoped/complete") return Response.json({ committed: true, revision: 2, ready: true });
    if (step === "scoped/abort") return Response.json({ ok: true });
    throw new Error(`Unexpected endpoint ${step}`);
  } });
  try {
    fs.writeFileSync(path.join(dir, "home.md"), `# Home\n${names.map(name => `![${name}](${name})`).join("\n")}`);
    for (const name of names) fs.writeFileSync(path.join(dir, name), `bytes of ${name}`);
    const scope = path.join(dir, "scope.json");
    fs.writeFileSync(scope, '["home.md"]');
    const run = async (etag: "md5" | "wrong") => {
      const script = `import {mock} from "bun:test"; import {createHash} from "node:crypto";
        mock.module(${JSON.stringify(path.join(import.meta.dir, "config.ts"))}, () => ({ loadConfig: () => (${JSON.stringify({ site: "fixture", vaultPath: dir, publishUrl: `http://127.0.0.1:${server.port}/api/publish` })}), loadPublishToken: () => "fixture" }));
        mock.module(${JSON.stringify(path.join(import.meta.dir, "blob.ts"))}, () => ({ sitePut: async (site, key, body) => ({
          url: "https://blob.example.test/sites/" + site + "/" + key,
          etag: ${JSON.stringify(etag)} === "md5" ? '"' + createHash("md5").update(body).digest("hex") + '"' : '"00000000000000000000000000000000"' }) }));
        process.argv = ["bun", "publish", ...${JSON.stringify(["--site", "fixture", "--files-from", scope, "--embeddings", "skip", "--allow-dirty", "--profile", path.join(dir, `profile-${crypto.randomUUID()}.json`)])}];
        await import(${JSON.stringify(path.join(import.meta.dir, "publish.ts"))});`;
      const child = Bun.spawn([process.execPath, "--eval", script], { cwd: dir, stdout: "pipe", stderr: "pipe" });
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { output: out + err, code };
    };
    const ok = await run("md5");
    expect(ok.code, ok.output).toBe(0);
    expect(calls.filter(step => step === "assets")).toHaveLength(1);
    expect(calls).not.toContain("asset");
    expect(registered.map(asset => asset.assetPath).sort()).toEqual(names);

    calls.length = 0; registered.length = 0;
    const corrupt = await run("wrong");
    expect(corrupt.code).toBe(1);
    expect(corrupt.output).toContain("failed byte verification");
    expect(registered).toEqual([]);

    // Older servers without the capability get one registration per asset.
    batchCapability = undefined; calls.length = 0; registered.length = 0;
    expect((await run("md5")).code).toBe(0);
    expect(calls.filter(step => step === "asset")).toHaveLength(3);
    expect(calls).not.toContain("assets");
  } finally { void server.stop(true); fs.rmSync(dir, { recursive: true, force: true }); }
});

test("with the server embedding queue, auto publishes upload immediately with no OpenAI calls; older servers still get local vectors", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-embedding-queue-"));
  const documents: any[] = [];
  let queue = true;
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const step = new URL(request.url).pathname.split("/publish/")[1];
    const body = await request.json();
    if (step === "scoped/begin") return Response.json({ scoped: true, runId: body.runId, capabilities: { complete: 1, ...(queue ? { embeddingQueue: 1 } : {}) },
      missingDocumentSlugs: ["home"], missingAssetPaths: [], staleDocumentSlugs: [], staleAssetPaths: [], assetChanges: [] });
    if (step === "document") { documents.push(body); return Response.json({ ok: true }); }
    if (step === "scoped/complete") return Response.json({ committed: true, revision: 2, ready: true });
    if (step === "scoped/abort") return Response.json({ ok: true });
    throw new Error(`Unexpected endpoint ${step}`);
  } });
  const embedLog = path.join(dir, "embed-calls.log");
  try {
    fs.writeFileSync(path.join(dir, "home.md"), "# Home\nBody");
    const scope = path.join(dir, "scope.json");
    fs.writeFileSync(scope, '["home.md"]');
    const run = async (embeddings: string) => {
      const script = `import {mock} from "bun:test"; import {appendFileSync} from "node:fs";
        mock.module(${JSON.stringify(path.join(import.meta.dir, "config.ts"))}, () => ({ loadConfig: () => (${JSON.stringify({ site: "fixture", vaultPath: dir, publishUrl: `http://127.0.0.1:${server.port}/api/publish` })}), loadPublishToken: () => "fixture" }));
        mock.module(${JSON.stringify(path.join(import.meta.dir, "embeddings.ts"))}, () => ({
          countEmbeddingTokens: () => 1, reportedEmbeddingTokenLimit: () => undefined,
          embedBatch: async (texts) => { appendFileSync(${JSON.stringify(embedLog)}, "call\\n"); return texts.map(() => [0.25, 0.5]); },
        }));
        process.argv = ["bun", "publish", ...${JSON.stringify(["--site", "fixture", "--files-from", scope, "--assets", "none", "--allow-dirty", "--no-profile", "--embeddings"])}, ${JSON.stringify(embeddings)}];
        await import(${JSON.stringify(path.join(import.meta.dir, "publish.ts"))});`;
      const child = Bun.spawn([process.execPath, "--eval", script], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, OPENAI_API_KEY: "sk-synthetic-test-key" } });
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
      return { output: out + err, code };
    };
    const embedCalls = () => fs.existsSync(embedLog) ? fs.readFileSync(embedLog, "utf8").split("\n").filter(Boolean).length : 0;

    const queued = await run("auto");
    expect(queued.code, queued.output).toBe(0);
    expect(queued.output).toContain("the server will embed 1 changed documents after publish");
    expect(embedCalls()).toBe(0);
    expect(documents).toHaveLength(1);
    expect(documents[0].embedding).toBeUndefined();

    // required keeps the synchronous path even when the server could embed.
    const required = await run("required");
    expect(required.code, required.output).toBe(0);
    expect(embedCalls()).toBe(1);
    expect(documents[1].embedding).toEqual([0.25, 0.5]);

    // An older server (no capability) keeps today's path.
    queue = false;
    const legacy = await run("auto");
    expect(legacy.code, legacy.output).toBe(0);
    expect(embedCalls()).toBe(2);
    expect(documents[2].embedding).toEqual([0.25, 0.5]);
  } finally { void server.stop(true); fs.rmSync(dir, { recursive: true, force: true }); }
});
