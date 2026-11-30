"use client";

import { Button } from "@oncobase/ui/button";
import { Loader2Icon, MicIcon, SquareIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  DictationError,
  dictationFailureMessage,
  startDictation,
  type ChatDictationConfig,
  type DictationRecording,
  type DictationVocabulary,
} from "../dictation";

export type DictationState = "idle" | "starting" | "recording" | "transcribing";

const vocabularyCache = new WeakMap<ChatDictationConfig, Promise<DictationVocabulary | undefined>>();

/** Loads the host's vocabulary once. A failed load still lets dictation run. */
function loadVocabulary(config: ChatDictationConfig) {
  let cached = vocabularyCache.get(config);
  if (!cached) {
    cached = config.loadVocabulary
      ? config.loadVocabulary().catch(() => { vocabularyCache.delete(config); return undefined; })
      : Promise.resolve(undefined);
    vocabularyCache.set(config, cached);
  }
  return cached;
}

/** Adds dictated text after what the reader already typed. */
export const appendDictation = (before: string, spoken: string) => {
  if (!spoken) return before;
  if (!before.trim()) return spoken;
  return `${before.replace(/\s+$/, "")} ${spoken}`;
};

export const formatElapsed = (ms: number) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Records a message, then adds its cleaned-up transcript to the composer. */
export function useDictation({ config, onValueChange, valueRef, onDone }: {
  config?: ChatDictationConfig;
  onValueChange: (value: string) => void;
  /** The composer's current text, read when the transcript arrives. */
  valueRef: { current: string };
  onDone?: () => void;
}) {
  const [state, setState] = useState<DictationState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [startedAt, setStartedAt] = useState(0);
  const [failed, setFailed] = useState<DictationRecording | null>(null);
  const recording = useRef<DictationRecording | null>(null);
  const run = useRef(0);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;

  useEffect(() => () => { run.current++; recording.current?.cancel(); }, []);
  // Warm the vocabulary so the first recording doesn't wait for it.
  useEffect(() => { if (config) void loadVocabulary(config); }, [config]);

  const deliver = useCallback(async (id: number, send: () => Promise<string>, current: DictationRecording) => {
    setState("transcribing");
    try {
      const text = await send();
      if (run.current !== id) return;
      setFailed(null);
      setState("idle");
      if (text) onValueChangeRef.current(appendDictation(valueRef.current, text));
      else setError("No speech was heard.");
      onDoneRef.current?.();
    } catch (failure) {
      if (run.current !== id) return;
      setState("idle");
      setFailed(current);
      setError(dictationFailureMessage[failure instanceof DictationError ? failure.failure : "network"]);
    }
  }, [valueRef]);

  const stop = useCallback(() => {
    const current = recording.current;
    if (!current) return;
    recording.current = null;
    void deliver(run.current, current.finish, current);
  }, [deliver]);

  const start = useCallback(async () => {
    if (!config) return;
    const id = ++run.current;
    setError(null);
    setFailed(null);
    setState("starting");
    try {
      const next = await startDictation({
        apiUrl: config.apiUrl,
        vocabulary: loadVocabulary(config),
        onLimit: () => { if (run.current === id) stop(); },
      });
      if (run.current !== id) { next.cancel(); return; }
      recording.current = next;
      setStartedAt(Date.now());
      setState("recording");
    } catch (failure) {
      if (run.current !== id) return;
      setState("idle");
      setError(dictationFailureMessage[failure instanceof DictationError ? failure.failure : "network"]);
    }
  }, [config, stop]);

  const retry = useCallback(() => {
    if (!failed) return;
    setError(null);
    void deliver(++run.current, failed.retry, failed);
  }, [deliver, failed]);

  const cancel = useCallback(() => {
    run.current++;
    recording.current?.cancel();
    recording.current = null;
    setFailed(null);
    setState("idle");
  }, []);

  // Escape discards a recording wherever focus is, including on the mic button.
  useEffect(() => {
    if (state !== "recording") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      cancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [state, cancel]);

  return { state, error, startedAt, canRetry: !!failed, start, stop, retry, cancel };
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, []);
  return <span className="tabular-nums">{formatElapsed(now - since)}</span>;
}

/** The footer line beside the buttons: elapsed time, progress or a failure. */
export function DictationStatus({ dictation }: { dictation: ReturnType<typeof useDictation> }) {
  const { state, error, startedAt, canRetry, retry } = dictation;
  let content: ReactNode = null;
  if (state === "recording") {
    content = (
      <>
        <span className="inline-block size-2 shrink-0 animate-pulse rounded-full bg-red-600 motion-reduce:animate-none" aria-hidden="true" />
        <span className="truncate">Recording <Elapsed since={startedAt} /> · stop to transcribe, Esc to discard</span>
      </>
    );
  } else if (state === "starting") {
    content = "Starting microphone…";
  } else if (state === "transcribing") {
    content = "Transcribing and tidying…";
  } else if (error) {
    content = (
      <>
        <span className="truncate">{error}</span>
        {canRetry ? (
          <Button type="button" onClick={retry} className="shrink-0 cursor-pointer underline underline-offset-2 hover:text-[var(--foreground)]" data-test-id="chat-dictation-retry">
            Retry
          </Button>
        ) : null}
      </>
    );
  }
  return (
    <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-normal" aria-live="polite" data-test-id="chat-dictation-status">
      {content}
    </span>
  );
}

const BUTTON_CLASS =
  "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent p-0 text-[var(--text-muted)] transition-colors outline-none hover:bg-[var(--sidebar-hover,rgba(0,0,0,0.05))] hover:text-[var(--foreground)] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0";
const RECORDING_CLASS = "bg-red-600 text-white hover:bg-red-700 hover:text-white dark:bg-red-500";

export function DictationButton({ state, onStart, onStop, disabled }: {
  state: DictationState;
  onStart: () => void;
  onStop: () => void;
  disabled?: boolean;
}) {
  const recording = state === "recording";
  const busy = state === "starting" || state === "transcribing";
  let label = "Dictate";
  if (state === "starting") label = "Starting microphone";
  else if (recording) label = "Stop and transcribe";
  else if (state === "transcribing") label = "Transcribing";
  return (
    <Button
      type="button"
      aria-label={label}
      title={recording ? "Stop and transcribe" : "Dictate your question (transcribed by OpenAI)"}
      aria-pressed={recording}
      disabled={disabled || busy}
      onClick={recording ? onStop : onStart}
      className={`${BUTTON_CLASS} ${recording ? RECORDING_CLASS : ""}`}
      data-test-id="chat-dictation-button"
      data-state={state}
    >
      {busy ? (
        <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : recording ? (
        <SquareIcon className="size-3.5 fill-current" aria-hidden="true" />
      ) : (
        <MicIcon className="size-4" aria-hidden="true" />
      )}
    </Button>
  );
}
