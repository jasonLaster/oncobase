import { describe, expect, test } from "bun:test";
import { shareableUrl } from "./share-link";

describe("shareableUrl", () => {
  test("adds the site token on diana-tnbc.com and keeps the hash after it", () => {
    expect(shareableUrl("https://diana-tnbc.com/tools/pdf-viewer?path=a.pdf&v=1#page=3"))
      .toBe("https://diana-tnbc.com/tools/pdf-viewer?path=a.pdf&v=1&token=diana#page=3");
  });

  test("does not duplicate an existing token", () => {
    expect(shareableUrl("https://diana-tnbc.com/wiki/x?token=diana")).toBe("https://diana-tnbc.com/wiki/x?token=diana");
  });

  test("leaves other hosts without a token", () => {
    expect(shareableUrl("https://harold.diana-tnbc.com/wiki/x")).toBe("https://harold.diana-tnbc.com/wiki/x");
    expect(shareableUrl("http://localhost:5173/wiki/x?token=old")).toBe("http://localhost:5173/wiki/x");
  });
});
