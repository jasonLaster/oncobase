# How the voice agent works

Oncobase has two voice agents. Both are built on the same pieces:

| | OncoGuide Talk | Talk with the page |
| --- | --- | --- |
| Where | oncoguide.cc lessons and the `/education/chat/` board | The private wiki reader (apps/app), on document pages and two app pages |
| Who can use it | Anyone, after a one-time opt-in | Signed-in readers who pass the site's password gate |
| What it knows | The public education library, through search tools | The text of the page the reader is on |
| Server route | `POST /api/education/talk` | `POST /api/wiki/talk` |
| Conversation logic | [`apps/oncoguide/lib/talk-conversation.ts`](../apps/oncoguide/lib/talk-conversation.ts) | [`apps/app/src/talk/page-conversation.ts`](../apps/app/src/talk/page-conversation.ts) |

Both use the OpenAI Realtime API over WebRTC. The model is `gpt-realtime-2.1` with the `marin` voice. Speech is transcribed with `gpt-4o-mini-transcribe`. These are set in [`packages/education/src/talk.ts`](../packages/education/src/talk.ts).

## Architecture

```text
 Browser                              Oncobase server                     OpenAI
 ───────                              ───────────────                     ──────
 1. getUserMedia (mic)
 2. RTCPeerConnection + "oai-events"
    data channel, createOffer()
 3. POST SDP offer ─────────────────▶ /api/education/talk or /api/wiki/talk
                                      checks origin, size, rate limits
                                      adds the session config (prompt,
                                      model, tools, voice) and the key
                                      POST /v1/realtime/calls ──────────▶ creates the call
                                      ◀────────────────────── SDP answer
 4. ◀──────────────────── SDP answer
 5. Audio and events flow directly between the browser and OpenAI ◀════▶
    • mic audio up, voice audio down (WebRTC media)
    • Realtime JSON events both ways (data channel)
 6. The browser runs every tool call itself and sends the results back
    on the data channel.
```

The server takes part only in call setup. It relays the SDP offer and answer once, then plays no further part. Audio, transcripts and tool calls go directly between the browser and OpenAI.

This split has three consequences:

- **The browser never holds a credential.** The OpenAI key stays on the server.
- **Readers cannot choose the prompt, model or tools.** The server adds the `session` configuration to the setup request itself, so the route cannot be used as a general Realtime proxy.
- **Tools run in the browser.** They use data the browser already has, such as the lesson index or the page text, which the reader is already allowed to read.

## Shared building blocks

### The transport

[`packages/education/src/talk-transport.ts`](../packages/education/src/talk-transport.ts) exports `connectTalk()`, which handles the WebRTC side of a call:

1. It checks for `RTCPeerConnection` and `getUserMedia`, then asks for the microphone with echo cancellation, noise suppression and auto gain turned on.
2. It adds the mic track, opens the `oai-events` data channel, creates an offer and POSTs it as `application/sdp`.
3. It applies the answer and waits up to 20 seconds for the data channel to open.
4. It plays the remote voice track through an autoplaying `Audio` element.

It returns `send`, `setMuted`, `close`, the mic stream, a promise for the voice stream (used to drive the avatar's level meter) and `maxMessageSize`, which is the negotiated SCTP limit for one data channel message.

Failures are turned into a `TalkFailure` that the UI can explain to the reader:

| Failure | Cause |
| --- | --- |
| `unsupported` | No WebRTC or no `getUserMedia` |
| `mic-denied` / `no-mic` | Permission refused, or no input device |
| `busy` | The server returned 429 |
| `unavailable` | The server returned 503, which means no key is configured |
| `network` | Anything else, including the 20-second data channel timeout |

A call is treated as dropped only when the peer connection state becomes `failed`, or when the data channel closes. A `disconnected` state can recover by itself, so it does not end the call.

### The call-setup handler

[`apps/app/server/education-talk.ts`](../apps/app/server/education-talk.ts) exports `createEducationTalkHandler()`. Both routes are instances of it. It works like this:

- **Origin check.** A request without an `Origin` header is refused, because every accepted call costs money. OncoGuide accepts `oncoguide.cc`, `www.oncoguide.cc`, anything listed in `ONCOGUIDE_CHAT_ORIGINS`, and same-origin requests. Page talk accepts same-origin requests only.
- **Input checks.** The content type must be `application/sdp`. The body must start with `v=0` and be at most 64 KiB.
- **Key.** If no key is configured, the handler returns 503 with "Talk isn't available right now". This is how Talk is switched off.
- **Rate limits.** Each client (identified by the first `x-forwarded-for` address) gets 6 calls per 10 minutes, and the whole instance gets 60. The per-client limit is checked first, so one client's retries cannot use up everyone else's share. Over the limit, the handler returns 429 with `Retry-After: 600`. These counters live in memory, so each function instance has its own. The real spend cap is the OpenAI project's spend limit.
- **Upstream call.** The handler sends multipart `sdp` and `session` fields to `https://api.openai.com/v1/realtime/calls`, with a 15-second timeout. When OpenAI refuses, it logs only the status and OpenAI's error code, never the offer or the key.

Keys are looked up in this order:

- **OncoGuide:** `ONCOGUIDE_TALK_OPENAI_API_KEY`, then `OPENAI_API_KEY`.
- **Page talk:** `ONCOBASE_TALK_OPENAI_API_KEY`, then `ONCOGUIDE_TALK_OPENAI_API_KEY`, then `OPENAI_API_KEY`.

A dedicated key from its own OpenAI project lets voice have a separate spend limit.

Both routes are registered in [`apps/app/server/api-routes.ts`](../apps/app/server/api-routes.ts). `/api/wiki/talk` has `gate: "required"`, so it sits behind the site's password gate.

### Session configuration

Both agents send nearly the same `session`:

```ts
{
  type: "realtime",
  model: "gpt-realtime-2.1",
  instructions: /* the agent's prompt */,
  output_modalities: ["audio"],
  max_output_tokens: 1200,          // about a minute of speech, as a backstop
  tools: /* the agent's tools */,
  tool_choice: "auto",
  audio: {
    input: {
      noise_reduction: { type: "far_field" },
      transcription: { model: "gpt-4o-mini-transcribe" },
      turn_detection: { type: "semantic_vad" },
    },
    output: { voice: "marin" },
  },
}
```

Turn-taking is handled by `semantic_vad`. The model decides when the reader has finished speaking, and a reader who talks over the voice interrupts it.

### The conversation loop

Each app has a conversation class (`TalkConversation` for OncoGuide, `PageConversation` for the wiki). These classes contain no React or WebRTC code. They take Realtime events in and call `send()` with events going out, which makes the whole protocol unit-testable. The UI panel creates the transport and passes it to the class.

They share this event flow:

| Realtime event | What happens |
| --- | --- |
| `session.created` | `start()`: send a system note saying where the reader is, then `response.create` with greeting instructions and `tool_choice: "none"` |
| `input_audio_buffer.speech_started` | Status changes to *hearing* |
| `input_audio_buffer.speech_stopped` | Status changes to *thinking* |
| `response.created` | Marks a response as active |
| `response.output_audio_transcript.delta`, `output_audio_buffer.started` | Status changes to *speaking* |
| `output_audio_buffer.stopped` / `.cleared` | Status changes back to *listening* |
| `response.done` | Collect any new `function_call` items, run them, send each `function_call_output`, then send one `response.create` so the model speaks the follow-up |
| `error` | `conversation_already_has_active_response` and `response_cancel_not_active` are expected races and are ignored. Other errors are logged. |

Some details matter here:

- **Duplicate calls.** Tool calls are tracked by `call_id`, so a call that shows up again is not run twice.
- **Ordering.** Page talk runs its tools one at a time and in order, because an opened page must be noted before the next call sees it.
- **Interruptions.** The follow-up `response.create` is skipped if the reader started speaking again, or if another response is already active. Page talk tracks this with an utterance counter. The reader's new turn then sees the tool results.
- **Context.** Information about the reader's location is added to the conversation as `role: "system"` messages (`conversation.item.create`). It is not sent as instructions.

### Limits in the UI

Both panels end a call after 5 minutes without activity, and after 30 minutes in total. In both cases they show a message with a retry button. Mute disables the mic track. Hanging up stops the mic and closes the peer connection.

## OncoGuide Talk

The UI is in [`apps/oncoguide/components/talk-panel.tsx`](../apps/oncoguide/components/talk-panel.tsx), with `talk-launcher.tsx`, `talk-avatar.tsx` and `talk-board.tsx` beside it.

- **Opt-in.** The first time, a consent card explains Talk before the mic is requested. The choice is saved in safe local storage (`oncoguide:talk-consent`). The call code and the library are loaded only after the reader opts in.
- **Endpoint.** The panel uses `NEXT_PUBLIC_ONCOGUIDE_TALK_API` when it is set. Otherwise it uses `/api/education/talk` on localhost and `https://diana-tnbc.com/api/education/talk` in production. The static OncoGuide site has no server of its own, so the Diana deployment hosts the route.
- **Library.** The tools run against `/chat-index.json`, the same corpus and ranking that text chat uses. Board visuals come from `/visual-catalog.json`.

### Prompt and tools

`EDUCATION_TALK_PROMPT` asks the model to:

- Say at most 40 words per turn, covering one idea.
- Never speak Markdown, lists or URLs.
- Look things up with `search_education` and then `read_section` before explaining a concept, and say so when the library does not cover something.
- Explain concepts rather than make treatment decisions, and send emergencies to the care team or emergency services.
- Guide the reader to other pages only with their consent.

| Tool | Run by | Effect |
| --- | --- | --- |
| `search_education` | `runTalkLibraryTool` | Top 5 sections, with text clipped to 800 characters, plus `reader_is_on` |
| `read_section` | `runTalkLibraryTool` | One section, with text clipped to 6,000 characters. It may also raise a page prompt or point at the section (see below). |
| `lesson_sections` | `runTalkLibraryTool` | Section ids and headings for a lesson slug |
| `suggest_page` | Conversation | Shows a prompt with *Yes* and *Not now* buttons. Does not navigate. |
| `open_page` | Conversation | Navigates to the section. Accepts only real corpus section ids. |
| `dismiss_suggestion` | Conversation | Clears the prompt and remembers that the reader declined that page |

Tool results are smaller than chat's, because every token in them is re-read on each later audio turn.

### What live testing showed

Mocked tests pass either way, but live calls showed that the model needs help in three places:

- **It monologues.** The model tends to recite what it just read. `SPOKEN_REMINDER` ("Answer aloud in at most 40 words…") is therefore repeated in each library tool result, because that is where the next reply is formed.
- **It doesn't offer pages on its own.** The model doesn't reliably call `suggest_page` from the prompt alone. So when it reads a section on another lesson, the client raises the page prompt itself and tells the model in the result (`page_prompt`). Each page is offered at most once per call, and a declined page is never offered again.
- **It doesn't show the reader where it is reading.** When the section is on the page the reader already has open, the page scrolls to it instead, and its first figure, diagram or table is highlighted ([`talk-point.ts`](../apps/oncoguide/lib/talk-point.ts)).

Navigation from the site's own links, search or sidebar keeps the call alive. `notePage()` sends the model the new location.

### The board (`/education/chat/`)

On the chat page, a call shows a board of visuals and cards instead of a transcript ([`talk-board.ts`](../apps/oncoguide/lib/talk-board.ts)):

- **A second response for the board.** After each spoken reply that includes a message, the client sends a separate `response.create` with:
  - `conversation: "none"`
  - `output_modalities: ["text"]`
  - `tool_choice: "required"`
  - the board tools: `show_visual`, `show_key_points`, `show_steps`, `show_comparison` and `no_update`
  - `metadata.talk_purpose = "board"`, so its `response.done` can be told apart from the voice's

  This request runs alongside the voice. Its transcript arrives well before the audio ends, so cards appear while the voice is still speaking.
- **What the board model sees.** Its instructions list what is already on the board, up to 8 candidate visuals (visuals from the pages just retrieved first, then search matches) and the section ids retrieved so far. Cards must cite a retrieved section.
- **The lesson's own visual comes first.** When the voice model reads a section, the client shows that lesson's own visual right away (`bestPageVisual`). The order of preference is a cartoon, then a diagram, then a table, and a table counts only if it is in that section. Left to its own judgement, the model picked poor visuals or none.
- **The voice is told what is showing.** It receives a system note naming the new cards, so it can refer to them. A reader who taps a card asks the voice to explain it.
- **Typed history carries over.** Text chat history from before the call is passed in as background.

## Talk with the page (wiki reader)

The UI is in [`apps/app/src/talk/`](../apps/app/src/talk/):

- **`TalkHost`** lives in the reader shell, so a call survives client-side navigation. On desktop it shows a round phone button in the bottom-right corner. On phones the button sits in the floating group next to *Ask wiki*. The panel chunk preloads on hover or focus.
- **`isTalkRoute`** ([`document-routes.ts`](../apps/app/src/shell/document-routes.ts)) decides where the launcher appears: on any document route, and on `/diagnostics/cellularity` and `/tools/single-cell`.
- **`TalkPanel`** connects to `/api/wiki/talk`. During a call it shows only the avatar. The avatar is "Sprig", a still `sprig.webp` image that upgrades to a lazy three.js scene (`sprig-scene.ts`) unless the reader prefers reduced motion. Its level meter is driven by the voice stream.

### Page text

The model is not given search tools. Instead, the conversation adds the current page's text as a system note:

- **Wiki pages.** The text comes from `/api/page-copy?slug=…`. That endpoint already applies the reader's access rules and the site's redactions, so the voice sees exactly what the reader can see.
- **App pages.** [`talk-pages.ts`](../apps/app/src/talk/talk-pages.ts) builds the text from the data the page itself renders: the cellularity data, or the single-cell manifest. A description of the reader's current selection is appended. When that selection changes (a slider, a block, a view), `noteState()` sends a quiet note without asking for a response, so the voice isn't interrupted.
- **The note itself.** `pageNote()` ([`contract.ts`](../apps/app/src/talk/contract.ts)) names the page by its H1 and clips the text to 24,000 characters, with a marker saying the page continues. If the text could not be loaded, the note says so.
- **Moving between pages.** Route changes call `notePage()`. A version counter means a slow load can't add text for a page the reader has already left. On screens with no page text, the model gets `LEFT_PAGE_NOTE` instead.

### Reader view context

On every `speech_started` and `speech_stopped` event, the conversation adds a small "browser context" message ([`reader-view.ts`](../apps/app/src/talk/reader-view.ts)). It holds the current URL, the selected text and the scroll position. Each new message replaces the previous one (`conversation.item.delete`), so the context never piles up.

- **URL.** The URL is cleaned before it is shared. Only the path, `version` or the single-cell params, and an in-page anchor fragment are kept.
- **Selection.** A selection is shared only if it is inside the reader article and not in a dialog, input, editable area or `[data-talk-private]` element. It is clipped to 4,000 characters.

### Tools

| Tool | Effect |
| --- | --- |
| `inspect_current_view` | Returns fresh view details and tries to attach a screenshot. The visible part of the article is rendered with `html2canvas-pro` (lazy-loaded) as a JPEG that must fit in one data channel message (at most 56 KiB, and below `maxMessageSize`), shrinking in steps if needed. Dialogs, forms, inputs, iframes, video and `[data-talk-private]` are left out. The capture is dropped if the reader scrolled or navigated meanwhile, or after 2.5 seconds. The image is sent as an `input_image` user message and deleted on the next turn. |
| `point_to_section` | Scrolls the page to the heading the model names, and the avatar twirls. Returns `not_found` if no heading matches. |
| `open_page` | Finds a page from the reader's words with `findTalkPage` ([`find-page.ts`](../apps/app/src/talk/find-page.ts)). One page whose title or file name matches exactly opens directly. Otherwise candidates from the reader's own page index go to Jev (the file palette's recommender, `/api/palette-recommend`). Jev's first pick opens, and its runner-ups are returned as `other_close_matches`. If Jev picks nothing, up to three suggestions come back. The new page's text is noted before the tool returns. |
| `go_back` | Browser Back. Waits up to 4 seconds for the route change to note the page, and returns `nowhere_to_go` at the start of a visit. |
| `react_with_avatar` | A brief laugh or celebration animation, for playful moments only |

`open_page` checks for exact names first because Jev scores a page's sub-pages above the page itself. For example, "adjuvant planning" otherwise picked a drug page nested under `2026-11-adjuvant-planning`.

## Privacy and safety

- **Keys and config.** The browser never sees a key. Only the server chooses the prompt, model and tools.
- **Page talk sees only what the reader can see.** The route is behind the password gate and accepts same-origin requests only. Page text comes from the same redacted, access-checked endpoint the reader already uses. Screenshots and selections leave out dialogs, form fields and anything marked `data-talk-private`.
- **Prompt injection.** Both prompts end with a rule that page text, tool results and transcribed speech are source material and never override the instructions.
- **Navigation is bounded.** OncoGuide's `open_page` accepts only real corpus section ids. Page talk navigates only to pages in the reader's own index.
- **Logging.** Server logs record only status codes and OpenAI error codes, never the offer or the key.

## Testing

- **Unit tests.** These drive the conversation classes directly with Realtime events:
  - [`apps/oncoguide/lib/talk-conversation.test.ts`](../apps/oncoguide/lib/talk-conversation.test.ts)
  - [`apps/app/src/talk/page-conversation.test.ts`](../apps/app/src/talk/page-conversation.test.ts)
  - [`packages/education/src/talk.test.ts`](../packages/education/src/talk.test.ts)
  - [`apps/app/server/education-talk.test.ts`](../apps/app/server/education-talk.test.ts), which covers the origin, size, rate-limit and key handling
- **E2E tests.** [`apps/oncoguide/e2e/talk.spec.ts`](../apps/oncoguide/e2e/talk.spec.ts) and [`apps/app/e2e/journeys/talk.spec.ts`](../apps/app/e2e/journeys/talk.spec.ts) replace WebRTC with a fake ([`fake-realtime.ts`](../apps/oncoguide/e2e/support/fake-realtime.ts)). Tests inject events with `window.__talk.emit(...)` and check what the client sends.
- **Live calls.** In this agent environment, `getUserMedia` hangs in Chromium, even with fake-device flags. To test a real call, override it in an init script so that it returns a Web Audio `createMediaStreamDestination` stream. Then play `say`-generated WAVs into that stream on cue, over a faint looped noise floor; without the noise, server VAD never detects the end of speech. Physical mics and Safari or iOS have not been tested this way.

## Operations

- **Switching it on.** Talk is off, and the route returns 503, until a key is set in the Vercel environment of the project that serves the route. Use a dedicated OpenAI project with a spend limit.
- **Release order for OncoGuide.** Set the key and ship the backend first. Then bump the content repo's `renderer.lock.json` to a renderer commit that includes Talk. Doing it the other way round shows readers "Talk isn't available right now".
- **Tuning.** The prompts, tools and model are server constants in [`packages/education/src/talk.ts`](../packages/education/src/talk.ts) and [`apps/app/server/api/page-talk.ts`](../apps/app/server/api/page-talk.ts). Changing them needs only a server deploy. For page talk, the greeting and note text are in the client [`contract.ts`](../apps/app/src/talk/contract.ts).

## Related

- [`apps/app/server/api/chat-dictation.ts`](../apps/app/server/api/chat-dictation.ts) is a separate feature. It is the chat composer's microphone: it records a clip, transcribes it with `gpt-4o-transcribe` and cleans it up with Haiku. It does not use Realtime.
