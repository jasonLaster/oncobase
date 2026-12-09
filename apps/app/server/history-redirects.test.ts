import { describe, expect, test } from "bun:test";
import history from "../redirects-history.json";
import { historyRedirectResponse } from "./history-redirects.ts";

const request = (pathname: string, method = "GET") => new Request(`https://diana-tnbc.com${pathname}?x=1`, { method });

describe("historyRedirectResponse", () => {
  test("redirects an old page URL to its current page, keeping the query", async () => {
    const exact = history.find((entry) => !entry.source.includes(":path*"))!;
    const response = (await historyRedirectResponse(request(exact.source)))!;
    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe(`https://diana-tnbc.com${exact.destination}?x=1`);
  });

  test("redirects pages under a folder that moved as a whole", async () => {
    const pattern = history.find((entry) => entry.source.includes(":path*"))!;
    const response = (await historyRedirectResponse(request(`${pattern.source.replace(":path*", "")}a-page`)))!;
    expect(response.headers.get("location")).toBe(`https://diana-tnbc.com${pattern.destination.replace(":path*", "a-page")}?x=1`);
  });

  test("leaves current pages, the API, other sites and writes alone", async () => {
    expect(await historyRedirectResponse(request("/about/overview/current-status"))).toBeNull();
    expect(await historyRedirectResponse(request("/about/Index"))).toBeNull();
    expect(await historyRedirectResponse(request("/api/file"))).toBeNull();
    const exact = history.find((entry) => !entry.source.includes(":path*"))!;
    expect(await historyRedirectResponse(request(exact.source), "kevin")).toBeNull();
    expect(await historyRedirectResponse(request(exact.source, "POST"))).toBeNull();
  });
});
