import { createEducationTalkHandler } from "../education-talk";

/** OpenAI's streaming speech-to-text model. It streams deltas while the reader
 * speaks and accepts a `keywords` list for literal terms. */
export const DICTATION_MODEL = "gpt-live-transcribe";

/** The `session` field of POST /v1/realtime/calls. A transcription session
 * only turns speech into text: it has no model output and no tools, so the
 * vocabulary the browser later sends with `session.update` can't make it do
 * anything else. Without a commit, `turn_detection: null` keeps one transcript
 * for the whole recording, and deltas still stream while the reader speaks. */
export const chatDictationSessionConfig = () => ({
  type: "transcription",
  audio: {
    input: {
      noise_reduction: { type: "near_field" },
      transcription: {
        model: DICTATION_MODEL,
        languages: ["en"],
        delay: "low",
        prompt: "A reader dictating a question to a cancer-care research assistant. Expect oncology, pathology, genomics, drug, trial and clinician names.",
      },
      turn_detection: null,
    },
  },
});

/** Opens a dictation call for the chat composer's microphone button. The
 * route sits behind the site's password gate and only accepts its own origin. */
export const handleChatDictation = createEducationTalkHandler({
  apiKey: () => process.env.ONCOBASE_TALK_OPENAI_API_KEY || process.env.ONCOGUIDE_TALK_OPENAI_API_KEY || process.env.OPENAI_API_KEY,
  allowedOrigins: [],
  // Dictations are short, and people retry after a mistake.
  perClientLimit: 30,
  overallLimit: 120,
  session: chatDictationSessionConfig,
  label: "chat dictation",
});
