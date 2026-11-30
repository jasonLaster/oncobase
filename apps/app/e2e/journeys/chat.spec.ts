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

type DictationFake = { sent: Array<{ type: string; session?: { audio?: { input?: { transcription?: { keywords?: string[]; prompt?: string } } } } }>; closed: boolean; emit: (event: unknown) => void };
declare global { interface Window { __dictation: DictationFake } }

/** Stands in for the WebRTC call to OpenAI's transcription session. */
function installFakeDictation() {
  let channel: { readyState: string; onopen?: () => void; onmessage?: (event: { data: string }) => void } | undefined;
  const fake: DictationFake = { sent: [], closed: false, emit: event => channel!.onmessage?.({ data: JSON.stringify(event) }) };
  window.__dictation = fake;
  navigator.mediaDevices.getUserMedia = async () => new AudioContext().createMediaStreamDestination().stream;
  window.RTCPeerConnection = class {
    connectionState = "new";
    addTrack() {}
    createDataChannel() {
      const created = {
        readyState: "connecting",
        send: (data: string) => {
          const event = JSON.parse(data);
          fake.sent.push(event);
          // The real session echoes the update back.
          if (event.type === "session.update") setTimeout(() => fake.emit({ type: "session.updated", session: event.session }));
        },
        close() { created.readyState = "closed"; },
      };
      channel = created;
      return created;
    }
    async createOffer() { return { type: "offer", sdp: "v=0\r\nfake-offer\r\n" }; }
    async setLocalDescription() {}
    async setRemoteDescription() { setTimeout(() => { channel!.readyState = "open"; channel!.onopen?.(); }); }
    close() { fake.closed = true; }
  } as never;
}

test.describe("chat dictation (fake Realtime transcription)", () => {
  test.beforeEach(async ({ page }) => passGate(page));

  test("the mic dictates into the composer with the case vocabulary, and Escape discards", async ({ page }) => {
    await page.addInitScript(installFakeDictation);
    const offers: string[] = [];
    await page.route("**/api/wiki/dictation", async route => {
      offers.push(route.request().postData() ?? "");
      await route.fulfill({ status: 200, contentType: "application/sdp", body: "v=0\r\nfake-answer\r\n" });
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
    await mic.click();
    await expect(mic).toHaveAttribute("data-state", "listening");
    expect(offers).toEqual(["v=0\r\nfake-offer\r\n"]);
    const update = await page.evaluate(() => window.__dictation.sent.find(event => event.type === "session.update"));
    const transcription = update!.session!.audio!.input!.transcription!;
    expect(transcription.keywords).toEqual(expect.arrayContaining(["KEYNOTE-522", "zanidatamab", "Quellmalz", "Residual cancer burden", "RCB"]));
    expect(transcription.prompt).toContain("synthetic case");

    // Text streams in while the reader speaks; the box is read-only meanwhile.
    await page.evaluate(() => {
      window.__dictation.emit({ type: "conversation.item.input_audio_transcription.delta", delta: " Is zanidatamab" });
      window.__dictation.emit({ type: "conversation.item.input_audio_transcription.delta", delta: " an option" });
    });
    await expect(composer(page)).toHaveValue("Note: Is zanidatamab an option");
    await expect(composer(page)).toHaveAttribute("readonly", "");
    await expect(page.getByTestId("chat-submit-button")).toBeDisabled();

    // Stop commits the audio and the final transcript replaces the live text.
    await mic.click();
    await expect.poll(() => page.evaluate(() => window.__dictation.sent.some(event => event.type === "input_audio_buffer.commit"))).toBe(true);
    await page.evaluate(() => window.__dictation.emit({ type: "conversation.item.input_audio_transcription.completed", transcript: "Is zanidatamab an option?" }));
    await expect(composer(page)).toHaveValue("Note: Is zanidatamab an option?");
    await expect(mic).toHaveAttribute("data-state", "idle");
    await expect(composer(page)).toBeFocused();
    expect(await page.evaluate(() => window.__dictation.closed)).toBe(true);

    // Escape mid-recording discards what was dictated.
    await mic.click();
    await expect(mic).toHaveAttribute("data-state", "listening");
    await page.evaluate(() => window.__dictation.emit({ type: "conversation.item.input_audio_transcription.delta", delta: "never mind" }));
    await expect(composer(page)).toHaveValue("Note: Is zanidatamab an option? never mind");
    await composer(page).press("Escape");
    await expect(composer(page)).toHaveValue("Note: Is zanidatamab an option?");
    await expect(mic).toHaveAttribute("data-state", "idle");
  });

  test("a dictation backend without a key explains itself", async ({ page }) => {
    await page.addInitScript(installFakeDictation);
    await page.route("**/api/wiki/dictation", route => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await openChat(page);
    await page.getByTestId("chat-dictation-button").click();
    await expect(page.getByTestId("chat-dictation-status")).toHaveText("Dictation isn't available right now.");
    await expect(page.getByTestId("chat-dictation-button")).toHaveAttribute("data-state", "idle");
  });
});
