import { describe, expect, test } from "bun:test";
import { createTweetsJevRankHandler, describeTweetCandidate } from "./tweets-jev-rank";
import { isTweetsRequest } from "./tweets-site";

describe("tweets.oncobase.io host matching", () => {
  test("matches tweets.oncobase.io and tweets.oncobase.localhost only", () => {
    expect(isTweetsRequest(new Request("https://tweets.oncobase.io/", { headers: { Host: "tweets.oncobase.io" } }))).toBe(true);
    expect(isTweetsRequest(new Request("http://tweets.oncobase.localhost:3000/", { headers: { Host: "tweets.oncobase.localhost:3000" } }))).toBe(true);
    expect(isTweetsRequest(new Request("https://oncobase.io/", { headers: { Host: "oncobase.io" } }))).toBe(false);
    expect(isTweetsRequest(new Request("https://diana-tnbc.com/", { headers: { Host: "diana-tnbc.com" } }))).toBe(false);
  });
});

describe("POST /api/tweets/jev-rank", () => {
  test("ranks candidates using the Jev decision model", async () => {
    const handler = createTweetsJevRankHandler({
      decide: async (_input, questions) => ({
        model: "typesafe-ai/jev",
        answers: new Map([
          [questions[0]!.name, { type: "score", name: questions[0]!.name, score: 0.2 }],
          [questions[1]!.name, { type: "score", name: questions[1]!.name, score: 2.7 }],
        ]),
      }),
    });

    const res = await handler(
      new Request("https://tweets.oncobase.io/api/tweets/jev-rank", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: "HER3 ADC resistance",
          candidates: [
            { id: "x:a:1", handle: "teamoncology", text: "Good morning from clinic", rank: 1 },
            { id: "x:b:2", handle: "PTarantinoMD", text: "HER3-DXd biomarker and ADC resistance in TNBC", rank: 2 },
          ],
        }),
      }),
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.model).toBe("typesafe-ai/jev");
    expect(json.results[0].id).toBe("x:b:2");
    expect(json.results[0].level).toBe("exact");
    expect(json.results[1].id).toBe("x:a:1");
    expect(json.results[1].level).toBe("unrelated");
  });

  test("rejects non-POST requests and invalid payloads", async () => {
    const handler = createTweetsJevRankHandler();
    expect((await handler(new Request("https://tweets.oncobase.io/api/tweets/jev-rank"))).status).toBe(405);
    expect(
      (
        await handler(
          new Request("https://tweets.oncobase.io/api/tweets/jev-rank", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ query: "a", candidates: [] }),
          }),
        )
      ).status,
    ).toBe(400);
  });
});

test("discovery ranks by interest without a search-position boost", async () => {
  const handler = createTweetsJevRankHandler({
    decide: async (_input, questions) => {
      expect(questions[0]!.instructions).toContain("interesting");
      return {
        model: "typesafe-ai/jev",
        answers: new Map(questions.map(({ name }, index) => [name, { type: "score", name, score: 2 + index / 100 }])),
      };
    },
  });
  const response = await handler(new Request("https://tweets.oncobase.io/api/tweets/jev-rank", {
    method: "POST",
    body: JSON.stringify({
      mode: "discover",
      query: "Interesting oncology research",
      candidates: [
        { id: "first", handle: "one", text: "Older update" },
        { id: "second", handle: "two", text: "A new trial result" },
      ],
    }),
  }));
  expect(response.status).toBe(200);
  expect((await response.json()).results[0].id).toBe("second");
});


test("a truncated emoji cannot invalidate a batch of ranking questions", () => {
  const text = describeTweetCandidate({
    id: "boundary", handle: "author", title: "Trial 🔬",
    text: "a".repeat(339) + "🧬", quoteText: "b".repeat(159) + "📊",
  });
  expect(text).toContain("Trial 🔬");
  expect(() => encodeURIComponent(text)).not.toThrow();
});
