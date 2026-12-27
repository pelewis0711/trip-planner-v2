import { describe, expect, it } from "vitest";
import { TRIPS } from "@/data/trips";
import { formatMoney, fromInput, toInput } from "@/lib/calc/currency";
import { activeFilterCount, buildFilterGroups, emptyFilters, filtersFromParams, filtersToParams } from "@/lib/filters";
import { bestMonths } from "@/lib/tripDisplay";
import { semesterIsValid } from "@/components/SemesterDatesForm";

describe("amounts typed in the display currency", () => {
  it("come back exactly as typed, and are stored in USD", () => {
    for (const c of ["USD", "EUR", "GBP"] as const) {
      expect(toInput(fromInput("1000", c), c)).toBe("1000");
      expect(toInput(fromInput("148.5", c), c)).toBe("148.5");
    }
    expect(fromInput("920", "EUR")).toBeCloseTo(1000);
    expect(formatMoney(fromInput("1000", "EUR")!, "EUR")).toBe("€1,000");
  });
  it("treat empty as not set, and never go negative", () => {
    expect(fromInput("", "USD")).toBeNull();
    expect(fromInput("-5", "USD")).toBe(0);
    expect(toInput(null, "EUR")).toBe("");
  });
  it("put the minus sign before the symbol", () => {
    expect(formatMoney(-60, "USD")).toBe("-$60");
    expect(formatMoney(-0.2, "USD")).toBe("$0");
  });
});

describe("catalog filters in the page address", () => {
  const groups = buildFilterGroups(TRIPS);
  it("survive a round trip", () => {
    const f = emptyFilters();
    for (const o of groups[0].opts.slice(0, 2)) f.region.add(o.val);
    f.cost.add("b");
    expect(filtersFromParams(new URLSearchParams(filtersToParams(f).toString()), groups)).toEqual(f);
  });
  it("ignore values that aren't real options", () => {
    const f = filtersFromParams(new URLSearchParams("region=Atlantis&cost=b&cost=__proto__"), groups);
    expect(activeFilterCount(f, "")).toBe(1);
  });
});

it("shows a run of months as a range", () => {
  expect(bestMonths([3, 4, 5])).toBe("Mar–May");
  expect(bestMonths([3, 5])).toBe("Mar, May");
  expect(bestMonths([4])).toBe("Apr");
});

it("rejects semesters and breaks that end before they start", () => {
  const ok = { start: "2027-01-24", end: "2027-05-24", breaks: [] };
  expect(semesterIsValid(ok)).toBe(true);
  expect(semesterIsValid({ ...ok, end: "2027-01-01" })).toBe(false);
  expect(semesterIsValid({ ...ok, breaks: [{ id: "b", label: "x", start: "2027-03-05", end: "2027-03-01", kind: "break" }] })).toBe(false);
});
