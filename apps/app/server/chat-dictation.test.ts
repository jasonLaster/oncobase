import { expect, test } from "bun:test";
import { chatDictationSessionConfig, DICTATION_MODEL, handleChatDictation } from "./api/chat-dictation";

test("dictation opens a transcription-only session the browser cannot widen", () => {
  const session = chatDictationSessionConfig();
  expect(session.type).toBe("transcription");
  expect(session.audio.input.transcription.model).toBe(DICTATION_MODEL);
  // One transcript per recording: the composer commits when the reader stops.
  expect(session.audio.input.turn_detection).toBeNull();
  expect(session.audio.input.transcription.prompt.length).toBeLessThanOrEqual(1024);
  expect(JSON.stringify(session)).not.toContain("tools");
});

test("dictation refuses other origins", async () => {
  const response = await handleChatDictation(new Request("https://wiki.example/api/wiki/dictation", {
    method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/sdp" }, body: "v=0",
  }));
  expect(response.status).toBe(403);
});
