import { describe, expect, test } from "bun:test";
import { rootRouteFor } from "./root-route";

describe("rootRouteFor", () => {
  test("only reader routes start session verification", () => {
    expect(rootRouteFor("/", false)).toBe("reader");
    expect(rootRouteFor("/share", false)).toBe("share");
    expect(rootRouteFor("/share", true)).toBe("share");
    expect(rootRouteFor("/wiki/some/page", false)).toBe("reader");
    expect(rootRouteFor("/search", true)).toBe("reader");
    expect(rootRouteFor("/login", false)).toBe("login");
    expect(rootRouteFor("/sign-in", false)).toBe("sign-in");
    expect(rootRouteFor("/terms-and-conditions", false)).toBe("terms");
    expect(rootRouteFor("/education", false)).toBe("education");
    expect(rootRouteFor("/education/topic", false)).toBe("education");
    expect(rootRouteFor("/tools/pathology-viewer", false)).toBe("pathology");
    expect(rootRouteFor("/tools/pdf-viewer", false)).toBe("pdf");
    expect(rootRouteFor("/tools/pdf-viewer", true)).toBe("password");
    expect(rootRouteFor("/tools/dicom-viewer", false)).toBe("dicom");
    expect(rootRouteFor("/tools/dicom-compare", false)).toBe("dicom");
  });

  test("an education-only response sends other wiki routes to the password gate", () => {
    expect(rootRouteFor("/wiki/private", true)).toBe("password");
    expect(rootRouteFor("/wiki/education/topic", true)).toBe("reader");
    expect(rootRouteFor("/login", true)).toBe("login");
    expect(rootRouteFor("/sign-in", true)).toBe("sign-in");
  });

  test("a signed-out landing response renders the landing page only at the root", () => {
    expect(rootRouteFor("/", false, true)).toBe("login");
    expect(rootRouteFor("/", false, false)).toBe("reader");
    expect(rootRouteFor("/wiki/some/page", false, true)).toBe("reader");
  });

  test("oncobase.io never reaches the reader", () => {
    expect(rootRouteFor("/", false, false, "oncobase")).toBe("oncobase-home");
    expect(rootRouteFor("/features", false, false, "oncobase")).toBe("features");
    expect(rootRouteFor("/design-guide", false, false, "oncobase")).toBe("design-guide");
    expect(rootRouteFor("/claims", false, false, "oncobase")).toBe("claims");
    expect(rootRouteFor("/claims/how-it-works", false, false, "oncobase")).toBe("claims-guide");
    expect(rootRouteFor("/claims/decisions", false, false, "oncobase")).toBe("claims-decisions");
    expect(rootRouteFor("/claims/workbench", false, false, "oncobase")).toBe("claims-workbench");
    expect(rootRouteFor("/claims/explorer", false, false, "oncobase")).toBe("claims-explorer");
    expect(rootRouteFor("/claims/reasoning", false, false, "oncobase")).toBe("claims-reasoning");
    expect(rootRouteFor("/claims/quality", false, false, "oncobase")).toBe("claims-quality");
    expect(rootRouteFor("/claims/ingestion", false, false, "oncobase")).toBe("claims-ingestion");
    expect(rootRouteFor("/claims/docs", false, false, "oncobase")).toBe("claims-docs");
    expect(rootRouteFor("/claims/docs/kernel", false, false, "oncobase")).toBe("claims-docs");
    expect(rootRouteFor("/claims/docs/nope", false, false, "oncobase")).toBe("not-found");
    expect(rootRouteFor("/claims", false)).toBe("reader");
    expect(rootRouteFor("/claims/how-it-works", false)).toBe("reader");
    expect(rootRouteFor("/compare", false, false, "oncobase")).toBe("compare");
    for (const pathname of ["/wiki/index", "/sign-in", "/login", "/education", "/search", "/tools/dicom-viewer", "/nope"]) {
      expect(rootRouteFor(pathname, false, false, "oncobase"), pathname).toBe("not-found");
      expect(rootRouteFor(pathname, true, true, "oncobase"), pathname).toBe("not-found");
    }
  });

  test("Diana's site no longer has the features or compare pages", () => {
    expect(rootRouteFor("/features", false)).toBe("reader");
    expect(rootRouteFor("/compare", false)).toBe("reader");
  });
});
