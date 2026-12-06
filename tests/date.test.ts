import { describe, expect, it } from "vitest";
import {
  addDays,
  dateRange,
  daysBetween,
  formatDisplayDate,
  formatShortDate,
  formatUtcYmd,
  isValidYmd,
  parseYmd,
} from "@/lib/date";

describe("date utilities", () => {
  it("validates YYYY-MM-DD syntax, calendar correctness, and year bounds (1970-2100)", () => {
    expect(isValidYmd("2026-06-15")).toBe(true);
    expect(isValidYmd("2024-02-29")).toBe(true); // leap year
    expect(isValidYmd("1970-01-01")).toBe(true);
    expect(isValidYmd("2100-12-31")).toBe(true);

    // Invalid calendar dates & formats
    expect(isValidYmd("2025-02-29")).toBe(false);
    expect(isValidYmd("2026-04-31")).toBe(false);
    expect(isValidYmd("2026-13-01")).toBe(false);
    expect(isValidYmd("2026-6-1")).toBe(false);
    expect(isValidYmd("not-a-date")).toBe(false);

    // Out-of-bounds years rejected to prevent DoS allocations
    expect(isValidYmd("0100-01-01")).toBe(false);
    expect(isValidYmd("1969-12-31")).toBe(false);
    expect(isValidYmd("2101-01-01")).toBe(false);
    expect(isValidYmd("9999-12-31")).toBe(false);
  });

  it("adds days across leap years, month/year boundaries, and rejects out-of-range shifts", () => {
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2025-02-28", 1)).toBe("2025-03-01");
    expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");

    expect(() => addDays("2026-01-01", 1.5)).toThrow();
    expect(() => addDays("2100-12-31", 1)).toThrow();
    expect(() => addDays("1970-01-01", -1)).toThrow();
  });

  it("zero-pads year in formatUtcYmd", () => {
    expect(formatUtcYmd(new Date(Date.UTC(2026, 0, 5)))).toBe("2026-01-05");
  });

  it("computes daysBetween and dateRange accurately and caps massive spans", () => {
    expect(daysBetween("2026-03-07", "2026-03-09")).toBe(2);
    expect(daysBetween("2026-03-09", "2026-03-07")).toBe(-2);

    expect(dateRange("2026-06-05", "2026-06-03")).toEqual([]);
    expect(dateRange("2026-06-01", "2026-06-03")).toEqual([
      "2026-06-01",
      "2026-06-02",
      "2026-06-03",
    ]);

    // Span exceeding default maxDays throws RangeError
    expect(() => dateRange("2000-01-01", "2020-01-01")).toThrow(RangeError);
    expect(() => parseYmd("9999-12-31")).toThrow();
  });

  it("formats short and display dates cleanly in UTC without TZ drift", () => {
    expect(formatShortDate("2026-06-01")).toBe("Jun 1");
    expect(formatDisplayDate("2026-06-01", "2026-06-01")).toBe("Today");
    expect(formatDisplayDate("2026-05-31", "2026-06-01")).toBe("Yesterday");
    expect(formatDisplayDate("2026-06-02", "2026-06-01")).toBe("Tomorrow");
    expect(formatDisplayDate("2026-05-20", "2026-06-01")).toContain("May 20");
  });
});
