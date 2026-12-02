import { describe, expect, test } from "bun:test";
import { formatFileLabel } from "./file-labels.ts";

describe("formatFileLabel", () => {
  test("year-month prefixes read as a month and year", () => {
    expect(formatFileLabel("2026-11-adjuvant-planning")).toBe("November 2026 – Adjuvant planning");
    expect(formatFileLabel("2026-11")).toBe("November 2026");
  });

  test("full ISO date prefixes read as a calendar date", () => {
    expect(formatFileLabel("2026-11-21-tdxd-spatial-resistance")).toBe("November 21st, 2026 – Tdxd spatial resistance");
    expect(formatFileLabel("2026-05-02")).toBe("May 2nd, 2026");
  });

  test("month-day prefixes use the same separator; plain names are unchanged", () => {
    expect(formatFileLabel("11-05-trop2-her3-ihc")).toBe("November 5th – trop2 her3 ihc");
    expect(formatFileLabel("03-diagnosis")).toBe("diagnosis");
    expect(formatFileLabel("survival-statistics")).toBe("survival statistics");
  });

  test("numeric names that are not dates keep the ordering-prefix behaviour", () => {
    expect(formatFileLabel("2026-13-notes")).toBe("13 notes");
  });
});
