/** Dictation for the chat composer: the microphone streams to an OpenAI
 * Realtime transcription session over WebRTC, and the transcript streams back
 * on a data channel. The host app's server opens the call, so the browser never
 * holds a key, and the host decides which vocabulary to send. */

export type DictationVocabulary = {
  /** Describes the recording and its setting. OpenAI caps it at 1024 characters. */
  prompt?: string;
  /** Literal terms that may be spoken: names, drugs, genes, trials, acronyms. */
  keywords?: string[];
};

export type ChatDictationConfig = {
  /** Same-origin endpoint that relays a WebRTC SDP offer and returns the answer. */
  apiUrl: string;
  /** Loaded once per page and reused for later recordings. */
  loadVocabulary?: () => Promise<DictationVocabulary>;
};

export type DictationFailure = "unsupported" | "mic-denied" | "no-mic" | "busy" | "unavailable" | "network";

export class DictationError extends Error {
  constructor(readonly failure: DictationFailure) { super(failure); }
}

export const dictationFailureMessage: Record<DictationFailure, string> = {
  unsupported: "This browser can't record audio.",
  "mic-denied": "Microphone access was blocked. Allow it in your browser's site settings.",
  "no-mic": "No microphone was found.",
  busy: "Dictation is busy. Try again in a few minutes.",
  unavailable: "Dictation isn't available right now.",
  network: "Dictation couldn't connect. Try again.",
};

export const MAX_PROMPT_CHARS = 1024;
const MAX_KEYWORD_CHARS = 80;
const MAX_KEYWORDS = 2000;

/** Keeps the vocabulary within what the API accepts. Keywords may not contain
 * `<`, `>` or line breaks, and an oversized prompt fails the whole update. */
export function sanitizeVocabulary({ prompt, keywords }: DictationVocabulary): DictationVocabulary {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const raw of keywords ?? []) {
    const keyword = raw.replace(/[<>\r\n]+/g, " ").replace(/\s+/g, " ").trim();
    const key = keyword.toLowerCase();
    if (!keyword || keyword.length > MAX_KEYWORD_CHARS || seen.has(key)) continue;
    seen.add(key);
    clean.push(keyword);
    if (clean.length >= MAX_KEYWORDS) break;
  }
  const text = prompt?.replace(/\s+/g, " ").trim();
  return {
    ...(text ? { prompt: text.length > MAX_PROMPT_CHARS ? `${text.slice(0, MAX_PROMPT_CHARS - 1).replace(/\s+\S*$/, "")}…` : text } : {}),
    ...(clean.length ? { keywords: clean } : {}),
  };
}

export type DictationSession = {
  /** Stops the microphone and resolves with the final transcript. */
  finish: () => Promise<string>;
  /** Stops without a transcript. */
  cancel: () => void;
  microphone: MediaStream;
};

type RealtimeEvent = {
  type: string; delta?: string; transcript?: string;
  session?: { audio?: { input?: { transcription?: { keywords?: string[] } } } };
};

const SETUP_TIMEOUT_MS = 20_000;
const FINAL_TIMEOUT_MS = 15_000;

export async function startDictation({ apiUrl, vocabulary, onTranscript, onDropped }: {
  apiUrl: string;
  vocabulary?: DictationVocabulary;
  /** Called with the transcript so far as text streams in. */
  onTranscript: (text: string) => void;
  /** The connection failed mid-recording. */
  onDropped: () => void;
}): Promise<DictationSession> {
  if (typeof RTCPeerConnection === "undefined" || !navigator.mediaDevices?.getUserMedia) throw new DictationError("unsupported");
  let microphone: MediaStream;
  try {
    microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    throw new DictationError(name === "NotFoundError" || name === "OverconstrainedError" ? "no-mic" : "mic-denied");
  }
  // Muted until the vocabulary is in place, so the first words get it too.
  const setMuted = (muted: boolean) => microphone.getAudioTracks().forEach(track => { track.enabled = !muted; });
  setMuted(true);

  const connection = new RTCPeerConnection();
  const channel = connection.createDataChannel("oai-events");
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    channel.close();
    connection.close();
    microphone.getTracks().forEach(track => track.stop());
  };
  microphone.getTracks().forEach(track => connection.addTrack(track, microphone));

  let streamed = "";
  let final: { resolve: (text: string) => void } | null = null;
  let configured!: () => void;
  const ready = new Promise<void>(resolve => { configured = resolve; });
  channel.onmessage = message => {
    let event: RealtimeEvent;
    try { event = JSON.parse(String(message.data)) as RealtimeEvent; } catch { return; }
    // Only the update carrying our vocabulary counts, not the session's own.
    if (event.type === "session.updated" && event.session?.audio?.input?.transcription?.keywords?.length) configured();
    else if (event.type === "conversation.item.input_audio_transcription.delta" && event.delta) {
      streamed += event.delta;
      onTranscript(streamed.trim());
    } else if (event.type === "conversation.item.input_audio_transcription.completed") {
      final?.resolve((event.transcript ?? streamed).trim());
    } else if (event.type === "conversation.item.input_audio_transcription.failed" || event.type === "error") {
      // An empty buffer refuses the commit; keep whatever already streamed.
      final?.resolve(streamed.trim());
    }
  };
  const dropped = () => { if (!closed) { close(); onDropped(); } };
  connection.onconnectionstatechange = () => { if (connection.connectionState === "failed") dropped(); };

  try {
    const opened = new Promise<void>((resolve, reject) => {
      channel.onopen = () => resolve();
      setTimeout(() => reject(new DictationError("network")), SETUP_TIMEOUT_MS);
    });
    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);
    let response: Response;
    try {
      response = await fetch(apiUrl, { method: "POST", headers: { "Content-Type": "application/sdp" }, body: offer.sdp, credentials: "same-origin" });
    } catch { throw new DictationError("network"); }
    if (!response.ok) throw new DictationError(response.status === 429 ? "busy" : response.status === 503 ? "unavailable" : "network");
    await connection.setRemoteDescription({ type: "answer", sdp: await response.text() });
    await opened;
    const words = vocabulary ? sanitizeVocabulary(vocabulary) : {};
    if (words.keywords) {
      // The server's session already set the model; this only adds context.
      channel.send(JSON.stringify({ type: "session.update", session: { type: "transcription", audio: { input: { transcription: {
        model: "gpt-live-transcribe", languages: ["en"], delay: "low", ...words,
      } } } } }));
      // A rejected update still leaves a working session, so don't wait forever.
      await Promise.race([ready, new Promise(resolve => setTimeout(resolve, 3000))]);
    }
  } catch (error) {
    close();
    throw error instanceof DictationError ? error : new DictationError("network");
  }
  channel.onclose = dropped;
  setMuted(false);

  return {
    microphone,
    cancel: close,
    finish: async () => {
      if (closed) return streamed.trim();
      setMuted(true);
      const text = await new Promise<string>(resolve => {
        final = { resolve };
        channel.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
        setTimeout(() => resolve(streamed.trim()), FINAL_TIMEOUT_MS);
      });
      close();
      return text;
    },
  };
}
