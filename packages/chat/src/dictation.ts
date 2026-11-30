/** Dictation for the chat composer: the browser records the whole message,
 * then the host app's server transcribes and tidies it. The browser never holds
 * a key; the host decides which vocabulary to send with the recording. */

export type DictationVocabulary = {
  /** Describes the recording and its setting. */
  prompt?: string;
  /** Literal terms that may be spoken: names, drugs, genes, trials, acronyms. */
  keywords?: string[];
};

export type ChatDictationConfig = {
  /** Same-origin endpoint that takes multipart `audio` + `vocabulary` and returns `{ text }`. */
  apiUrl: string;
  /** Loaded once per page and reused for later recordings. */
  loadVocabulary?: () => Promise<DictationVocabulary>;
};

export type DictationFailure = "unsupported" | "mic-denied" | "no-mic" | "busy" | "unavailable" | "too-long" | "network";

export class DictationError extends Error {
  constructor(readonly failure: DictationFailure) { super(failure); }
}

export const dictationFailureMessage: Record<DictationFailure, string> = {
  unsupported: "This browser can't record audio.",
  "mic-denied": "Microphone access was blocked. Allow it in your browser's site settings.",
  "no-mic": "No microphone was found.",
  busy: "Dictation is busy. Try again in a few minutes.",
  unavailable: "Dictation isn't available right now.",
  "too-long": "That recording was too long to transcribe.",
  network: "Dictation couldn't transcribe that. Try again.",
};

/** Recordings stop by themselves here, safely under the upload limit. */
export const MAX_RECORDING_MS = 10 * 60_000;
const MAX_KEYWORD_CHARS = 80;
const MAX_KEYWORDS = 2000;

/** Dedupes and trims the vocabulary to what the server accepts. */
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
  return { ...(text ? { prompt: text } : {}), ...(clean.length ? { keywords: clean } : {}) };
}

/** Opus where the browser has it (Chrome, Firefox); MP4/AAC on Safari. */
function recorderMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return undefined;
  return ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4", "audio/webm"].find(type => MediaRecorder.isTypeSupported(type));
}

const extensionFor = (type: string) => type.includes("ogg") ? "ogg" : type.includes("mp4") || type.includes("aac") ? "m4a" : type.includes("wav") ? "wav" : "webm";

export type DictationRecording = {
  /** Stops recording and resolves with the cleaned-up transcript. */
  finish: () => Promise<string>;
  /** Sends the finished recording again, after a failed upload. */
  retry: () => Promise<string>;
  /** Stops without transcribing. */
  cancel: () => void;
  microphone: MediaStream;
};

export async function startDictation({ apiUrl, vocabulary, onLimit }: {
  apiUrl: string;
  /** Resolved when the recording finishes, so a slow load never delays it. */
  vocabulary?: Promise<DictationVocabulary | undefined>;
  /** The recording reached its length limit; the caller should finish it. */
  onLimit?: () => void;
}): Promise<DictationRecording> {
  if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) throw new DictationError("unsupported");
  let microphone: MediaStream;
  try {
    microphone = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    throw new DictationError(name === "NotFoundError" || name === "OverconstrainedError" ? "no-mic" : "mic-denied");
  }

  const mimeType = recorderMimeType();
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(microphone, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32_000 });
  } catch {
    microphone.getTracks().forEach(track => track.stop());
    throw new DictationError("unsupported");
  }
  const chunks: Blob[] = [];
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });
  const release = () => microphone.getTracks().forEach(track => track.stop());
  recorder.start(1000);
  const limit = setTimeout(() => onLimit?.(), MAX_RECORDING_MS);
  let done = false;
  const stop = async () => {
    if (done) return;
    done = true;
    clearTimeout(limit);
    if (recorder.state !== "inactive") recorder.stop();
    await stopped;
    release();
  };

  const transcribe = async () => {
    const type = (recorder.mimeType || mimeType || "audio/webm").split(";")[0]!;
    const audio = new Blob(chunks, { type });
    if (!audio.size) return "";
    const words = await vocabulary?.catch(() => undefined);
    const form = new FormData();
    form.set("audio", new File([audio], `dictation.${extensionFor(type)}`, { type }));
    if (words) form.set("vocabulary", JSON.stringify(sanitizeVocabulary(words)));
    let response: Response;
    try {
      response = await fetch(apiUrl, { method: "POST", body: form, credentials: "same-origin" });
    } catch { throw new DictationError("network"); }
    if (!response.ok) {
      throw new DictationError(response.status === 429 ? "busy" : response.status === 503 ? "unavailable" : response.status === 413 ? "too-long" : "network");
    }
    const body = (await response.json().catch(() => ({}))) as { text?: string };
    return body.text?.trim() ?? "";
  };

  return {
    microphone,
    cancel: () => { void stop(); },
    finish: async () => { await stop(); return transcribe(); },
    retry: transcribe,
  };
}
