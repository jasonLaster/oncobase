"use client";

import { Button } from "@oncobase/ui/button";
import { Loader2Icon, MicIcon, SquareIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  DictationError,
  dictationFailureMessage,
  startDictation,
  type ChatDictationConfig,
  type DictationSession,
  type DictationVocabulary,
} from "../dictation";

export type DictationState = "idle" | "connecting" | "listening" | "finishing";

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

const join = (before: string, spoken: string) => {
  if (!spoken) return before;
  if (!before.trim()) return spoken;
  return `${before.replace(/\s+$/, "")} ${spoken}`;
};

/** Records into the composer: the transcript streams into the text box while
 * the reader speaks and is replaced by the final transcript when they stop. */
export function useDictation({ config, value, onValueChange, onDone }: {
  config?: ChatDictationConfig;
  value: string;
  onValueChange: (value: string) => void;
  onDone?: () => void;
}) {
  const [state, setState] = useState<DictationState>("idle");
  const [error, setError] = useState<string | null>(null);
  const session = useRef<DictationSession | null>(null);
  const base = useRef("");
  const run = useRef(0);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;

  useEffect(() => () => { run.current++; session.current?.cancel(); }, []);
  // Warm the vocabulary so the first recording doesn't wait for it.
  useEffect(() => { if (config) void loadVocabulary(config); }, [config]);

  const start = useCallback(async () => {
    if (!config) return;
    const id = ++run.current;
    setError(null);
    setState("connecting");
    base.current = valueRef.current;
    try {
      const vocabulary = await loadVocabulary(config);
      const next = await startDictation({
        apiUrl: config.apiUrl,
        vocabulary,
        onTranscript: text => { if (run.current === id) onValueChangeRef.current(join(base.current, text)); },
        onDropped: () => {
          if (run.current !== id) return;
          session.current = null;
          setState("idle");
          setError(dictationFailureMessage.network);
        },
      });
      if (run.current !== id) { next.cancel(); return; }
      session.current = next;
      setState("listening");
    } catch (failure) {
      if (run.current !== id) return;
      setState("idle");
      setError(dictationFailureMessage[failure instanceof DictationError ? failure.failure : "network"]);
    }
  }, [config]);

  const stop = useCallback(async () => {
    const current = session.current;
    if (!current) return;
    const id = run.current;
    session.current = null;
    setState("finishing");
    const text = await current.finish();
    if (run.current !== id) return;
    onValueChangeRef.current(join(base.current, text));
    setState("idle");
    onDone?.();
  }, [onDone]);

  const cancel = useCallback(() => {
    run.current++;
    session.current?.cancel();
    session.current = null;
    onValueChangeRef.current(base.current);
    setState("idle");
  }, []);

  return { state, error, start, stop, cancel, dismissError: () => setError(null) };
}

const BUTTON_CLASS =
  "flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent p-0 text-[var(--text-muted)] transition-colors outline-none hover:bg-[var(--sidebar-hover,rgba(0,0,0,0.05))] hover:text-[var(--foreground)] focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0";
const LISTENING_CLASS = "bg-red-600 text-white hover:bg-red-700 hover:text-white dark:bg-red-500";

export function DictationButton({ state, onStart, onStop, disabled }: {
  state: DictationState;
  onStart: () => void;
  onStop: () => void;
  disabled?: boolean;
}) {
  const listening = state === "listening";
  const busy = state === "connecting" || state === "finishing";
  let label = "Dictate";
  if (state === "connecting") label = "Starting microphone";
  else if (listening) label = "Stop dictating";
  else if (state === "finishing") label = "Finishing transcript";
  return (
    <Button
      type="button"
      aria-label={label}
      title={listening ? "Stop and add the text" : "Dictate your question (transcribed by OpenAI)"}
      aria-pressed={listening}
      disabled={disabled || busy}
      onClick={listening ? onStop : onStart}
      className={`${BUTTON_CLASS} ${listening ? LISTENING_CLASS : ""}`}
      data-test-id="chat-dictation-button"
      data-state={state}
    >
      {busy ? (
        <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : listening ? (
        <SquareIcon className="size-3.5 fill-current" aria-hidden="true" />
      ) : (
        <MicIcon className="size-4" aria-hidden="true" />
      )}
    </Button>
  );
}
