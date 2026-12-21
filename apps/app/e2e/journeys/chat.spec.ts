import { expect, test, type Page } from "@playwright/test";
import { passGate, requireLocalStack } from "./helpers";

// Real backend, real streaming transport and persistence. Only the model call
// is replaced: the local stack sets WIKI_CHAT_FAKE_MODEL=1, so the server
// answers "fake-reply: <prompt>" (a "[slow]" prompt keeps streaming for ~6s so
// Stop and queueing can be exercised mid-stream). See server/fake-chat-model.ts.
requireLocalStack();

const composer = (page: Page) => page.getByTestId("chat-composer-textarea");
const chat = (page: Page) => page.getByTestId("chat-interface");
const lastReply = (page: Page) => page.getByTestId("chat-assistant-message").last();

async function openChat(page: Page) {
  await page.goto("/chat", { waitUntil: "domcontentloaded" });
  await expect(composer(page)).toBeVisible();
}

async function send(page: Page, prompt: string) {
  await composer(page).fill(prompt);
  await page.getByTestId("chat-submit-button").click();
  await expect(chat(page)).toHaveAttribute("data-chat-conversation-id", /^(?!new$).+/);
  return (await chat(page).getAttribute("data-chat-conversation-id"))!;
}

test.describe("chat (real backend, fake model)", () => {
  test.beforeEach(async ({ page }) => passGate(page));

  test("the chat page renders its composer, one conversation list and archived navigation", async ({ page }) => {
    await openChat(page);
    const sidebar = page.getByTestId("chat-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByTestId("conversation-list")).toBeVisible();
    // The mobile sheet keeps a hidden second list in the DOM; exactly one is visible.
    await expect(page.locator('[data-test-id="conversation-list"]:visible')).toHaveCount(1);
    await expect(chat(page)).toBeVisible();
    await expect(page.getByTestId("chat-suggested-prompts")).toBeVisible();

    await expect(sidebar.getByTestId("chat-back-to-wiki")).toHaveAttribute("href", "/");

    await sidebar.getByTestId("conversation-list-archived").click();
    await expect(page).toHaveURL(/\/chat\/archived$/);
    await expect(page.getByRole("heading", { name: "Archived Chats" })).toBeVisible();
  });

  test("a sent message streams a reply and the conversation survives a reload", async ({ page }) => {
    await openChat(page);
    const prompt = `hello ${Date.now()}`;
    const id = await send(page, prompt);
    await expect(lastReply(page)).toContainText(`fake-reply: ${prompt}`);
    await expect(page).toHaveURL(new RegExp(`/chat/${id}$`));

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(chat(page)).toHaveAttribute("data-chat-conversation-id", id);
    await expect(page.getByTestId("chat-user-message").last()).toContainText(prompt);
    await expect(lastReply(page)).toContainText(`fake-reply: ${prompt}`);
  });

  test("Stop mid-stream keeps the message and does not auto-resume on reload", async ({ page }) => {
    let chatCalls = 0;
    page.on("request", (request) => {
      if (new URL(request.url()).pathname === "/api/chat" && request.method() === "POST") chatCalls += 1;
    });
    await openChat(page);
    const prompt = `stop me [slow] ${Date.now()}`;
    await send(page, prompt);
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    await expect(stop).toBeVisible();
    await expect.poll(() => chatCalls).toBe(1);
    await stop.click();
    await expect(chat(page)).toHaveAttribute("data-chat-status", /ready|error/);

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("chat-message-log")).toContainText(prompt);
    await expect(chat(page)).toHaveAttribute("data-chat-status", "ready");
    await expect(stop).toBeHidden();
    // Give an erroneous auto-resume time to fire before asserting it did not.
    await page.waitForTimeout(1500);
    expect(chatCalls).toBe(1);
    await expect(chat(page)).toHaveAttribute("data-chat-status", "ready");
  });

  test("a message sent while a reply streams is queued, then sent", async ({ page }) => {
    await openChat(page);
    await send(page, `first [slow] ${Date.now()}`);
    await expect(chat(page)).toHaveAttribute("data-chat-status", /submitted|streaming/);

    const queuedPrompt = `queued-pong-${Date.now()}`;
    await composer(page).fill(queuedPrompt);
    await composer(page).press("Enter");
    await expect(composer(page)).toHaveValue("");
    await expect(page.getByTestId("chat-queued-message")).toHaveText(new RegExp(queuedPrompt));

    // When the first reply finishes, the queued prompt is sent and answered.
    await expect(page.getByTestId("chat-queued-message")).toHaveCount(0, { timeout: 30_000 });
    await expect(lastReply(page)).toContainText(`fake-reply: ${queuedPrompt}`, { timeout: 30_000 });
  });

  test("archiving the active conversation resets the new-chat surface", async ({ page }) => {
    await openChat(page);
    const prompt = `archive-reset-${Date.now()}`;
    const id = await send(page, prompt);
    await expect(lastReply(page)).toContainText(`fake-reply: ${prompt}`);

    const item = page.getByTestId("chat-sidebar").locator(`[data-conversation-id="${id}"]`);
    await item.locator("..").getByRole("button", { name: "Conversation actions" }).click();
    await page.getByRole("menuitem", { name: "Archive", exact: true }).click();

    await expect(page).toHaveURL(/\/chat$/);
    await expect(chat(page)).toHaveAttribute("data-chat-conversation-id", "new");
    await expect(chat(page)).not.toContainText(prompt);
    await expect(page.getByTestId("chat-suggested-prompts")).toBeVisible();
  });

  test("navigating away mid-reply and back shows the assistant message", async ({ page }) => {
    await openChat(page);
    const prompt = `navigation-resilience ${Date.now()}`;
    const id = await send(page, prompt);

    await page.goto("/chat/archived", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("chat-archived-page")).toBeVisible();

    await page.goto(`/chat/${id}`, { waitUntil: "domcontentloaded" });
    await expect(lastReply(page)).toContainText(`fake-reply: ${prompt}`);
  });

  test("a failed reply shows an error that can be retried to recovery or dismissed", async ({ page }) => {
    await openChat(page);
    const prompt = `flaky [fail-once] ${Date.now()}`;
    await send(page, prompt);
    const error = page.getByTestId("chat-error");
    await expect(error).toBeVisible();

    await page.getByTestId("chat-error-retry").click();
    await expect(lastReply(page)).toContainText("fake-reply: flaky");
    await expect(error).toHaveCount(0);

    await openChat(page);
    await send(page, `broken [fail] ${Date.now()}`);
    await expect(error).toBeVisible();
    await page.getByTestId("chat-error-dismiss").click();
    await expect(error).toHaveCount(0);
  });
});

declare global { interface Window { __micStopped: boolean } }

/** A silent microphone. MediaRecorder itself is real, so a real recording is uploaded. */
function installFakeMicrophone() {
  window.__micStopped = false;
  navigator.mediaDevices.getUserMedia = async () => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const destination = context.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    const [track] = destination.stream.getAudioTracks();
    const stop = track!.stop.bind(track);
    track!.stop = () => { window.__micStopped = true; stop(); };
    return destination.stream;
  };
}

type Upload = { audioType: string; audioBytes: number; vocabulary: { prompt?: string; keywords?: string[] } | null };

async function routeDictation(page: Page, reply: (upload: Upload) => { status: number; body: unknown }) {
  const uploads: Upload[] = [];
  await page.route("**/api/wiki/dictation", async route => {
    const request = route.request();
    const body = request.postDataBuffer()!;
    const boundary = request.headers()["content-type"]!.split("boundary=")[1]!;
    const parts = body.toString("latin1").split(`--${boundary}`);
    const audio = parts.find(part => part.includes('name="audio"'))!;
    const vocabulary = parts.find(part => part.includes('name="vocabulary"'));
    const upload: Upload = {
      audioType: audio.match(/Content-Type: ([^\r\n]+)/i)![1]!,
      audioBytes: audio.split("\r\n\r\n").slice(1).join("\r\n\r\n").length,
      vocabulary: vocabulary ? JSON.parse(Buffer.from(vocabulary.split("\r\n\r\n")[1]!.replace(/\r\n$/, ""), "latin1").toString("utf8")) : null,
    };
    uploads.push(upload);
    const { status, body: json } = reply(upload);
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(json) });
  });
  return uploads;
}

test.describe("chat dictation (recorded, then transcribed)", () => {
  test.beforeEach(async ({ page }) => passGate(page));

  test("records, uploads the audio with the case vocabulary, and adds the tidied text; Escape discards", async ({ page }) => {
    await page.addInitScript(installFakeMicrophone);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const uploads = await routeDictation(page, () => ({ status: 200, body: { text: "Is zanidatamab an option?", raw: "Um, is, uh, zanidatamab an option?" } }));
    // Registered last, so it runs first and holds the reply until released.
    await page.route("**/api/wiki/dictation", async route => {
      await held;
      await route.fallback();
    });
    // Synthetic stand-ins for the vocabulary pages.
    await page.route("**/api/page-copy?*", async route => {
      const slug = new URL(route.request().url()).searchParams.get("slug");
      const body = slug === "about/overview/for-experts"
        ? "# For experts\n\nThe patient in this synthetic case is being treated after KEYNOTE-522 with zanidatamab, and Dr. Quellmalz reviews pathology.\n"
        : slug === "about/Terminology" ? "**Residual cancer burden (RCB)** — how much cancer remains.\n" : "";
      await route.fulfill({ status: body ? 200 : 404, contentType: "text/markdown", body });
    });
    await openChat(page);
    await composer(page).fill("Note:");

    const mic = page.getByTestId("chat-dictation-button");
    const status = page.getByTestId("chat-dictation-status");
    await mic.click();
    await expect(mic).toHaveAttribute("data-state", "recording");
    await expect(status).toContainText(/Recording 0:0\d/);
    await expect(page.getByTestId("chat-submit-button")).toBeDisabled();
    await page.waitForTimeout(1200);

    // Stop uploads the recording; nothing changes until the transcript is back.
    await mic.click();
    await expect(mic).toHaveAttribute("data-state", "transcribing");
    await expect(status).toHaveText("Transcribing and tidying…");
    await expect(composer(page)).toHaveValue("Note:");
    expect(await page.evaluate(() => window.__micStopped)).toBe(true);
    release();
    await expect(composer(page)).toHaveValue("Note: Is zanidatamab an option?");
    await expect(mic).toHaveAttribute("data-state", "idle");
    await expect(composer(page)).toBeFocused();

    expect(uploads).toHaveLength(1);
    expect(uploads[0]!.audioType).toMatch(/^audio\/(webm|ogg|mp4)/);
    expect(uploads[0]!.audioBytes).toBeGreaterThan(100);
    expect(uploads[0]!.vocabulary!.keywords).toEqual(expect.arrayContaining(["KEYNOTE-522", "zanidatamab", "Quellmalz", "Residual cancer burden", "RCB"]));
    expect(uploads[0]!.vocabulary!.prompt).toContain("synthetic case");

    // Escape mid-recording discards it without uploading.
    await mic.click();
    await expect(mic).toHaveAttribute("data-state", "recording");
    await page.keyboard.press("Escape");
    await expect(mic).toHaveAttribute("data-state", "idle");
    await expect(composer(page)).toHaveValue("Note: Is zanidatamab an option?");
    await page.waitForTimeout(300);
    expect(uploads).toHaveLength(1);
  });

  test("a failed transcription keeps the recording for a retry", async ({ page }) => {
    await page.addInitScript(installFakeMicrophone);
    let attempts = 0;
    const uploads = await routeDictation(page, () => (++attempts === 1
      ? { status: 502, body: { error: "Dictation couldn't transcribe that. Try again" } }
      : { status: 200, body: { text: "Retry worked.", raw: "retry worked" } }));
    await openChat(page);
    const mic = page.getByTestId("chat-dictation-button");
    await mic.click();
    await expect(mic).toHaveAttribute("data-state", "recording");
    await page.waitForTimeout(600);
    await mic.click();
    await expect(page.getByTestId("chat-dictation-status")).toContainText("Dictation couldn't transcribe that. Try again.");
    await page.getByTestId("chat-dictation-retry").click();
    await expect(composer(page)).toHaveValue("Retry worked.");
    expect(uploads).toHaveLength(2);
    expect(uploads[1]!.audioBytes).toBe(uploads[0]!.audioBytes);
  });

  test("a dictation backend without a key explains itself", async ({ page }) => {
    await page.addInitScript(installFakeMicrophone);
    await routeDictation(page, () => ({ status: 503, body: { error: "Dictation isn't available right now" } }));
    await openChat(page);
    const mic = page.getByTestId("chat-dictation-button");
    await mic.click();
    await expect(mic).toHaveAttribute("data-state", "recording");
    await page.waitForTimeout(600);
    await mic.click();
    await expect(page.getByTestId("chat-dictation-status")).toContainText("Dictation isn't available right now.");
    await expect(mic).toHaveAttribute("data-state", "idle");
  });
});
