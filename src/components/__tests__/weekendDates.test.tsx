// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import TripDetailSheet from "@/components/TripDetailSheet";
import SlotItinerary from "@/components/itinerary/SlotItinerary";
import { TRIPS } from "@/data/trips";
import { bookingComUrl, googleFlightsUrl } from "@/lib/calc/booking";
import { makeCtx } from "@/lib/calc/context";
import { blendedTotals, slotCosts, travelersFor, tripPriceRange } from "@/lib/calc/costs";
import { iso, legDateFor, nightsLeft, slotSpanDays, slotYear, stopDates } from "@/lib/calc/dates";
import MonthGrid from "@/components/calendar/MonthGrid";
import { buildXlsxSheets } from "@/lib/excel";
import { formatMoney } from "@/lib/calc/currency";
import { generateSlots, type LeaveDay, type SemesterConfig } from "@/lib/calc/semester";
import { backLate, cutNotice } from "@/lib/calc/warnings";
import { migratePersistedPlans, usePlanStore } from "@/lib/store/plan";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const plan = () => store().plans[store().activeId];
const semester = (leaveDay?: LeaveDay): SemesterConfig => ({
  start: "2027-01-25",
  end: "2027-05-23",
  breaks: [{ id: "b", label: "MIDTERM", start: "2027-03-29", end: "2027-04-02", kind: "break" }],
  ...(leaveDay ? { leaveDay } : {}),
});
const start = (leaveDay?: LeaveDay) => {
  usePlanStore.setState(initial, true);
  store().setOnboardingDefaults("Prague", semester(leaveDay), true, "USD");
};
const weekend = (month: number, day: number) => plan().slots!.find((s) => s.e[0] === month && s.e[1] === day)!;

beforeEach(() => start("fri"));

describe("weekend days", () => {
  it.each([["thu", 4], ["fri", 5], ["sat", 6]] as const)("%s weekends start that day and end Sunday", (day, weekday) => {
    const first = generateSlots(semester(day))[0];
    expect(new Date(2027, first.s[0] - 1, first.s[1]).getDay()).toBe(weekday);
    expect(new Date(2027, first.e[0] - 1, first.e[1]).getDay()).toBe(0);
  });

  it.each(["thu", "fri", "sat"] as const)("%s: a Monday to Friday break leaves no free day off the calendar", (day) => {
    const slots = generateSlots(semester(day));
    const free = day === "thu" ? [4, 5, 6, 0] : day === "fri" ? [5, 6, 0] : [6, 0];
    const missing: string[] = [];
    for (let d = new Date(2027, 0, 25); d <= new Date(2027, 4, 14); d.setDate(d.getDate() + 1)) {
      if (!free.includes(d.getDay())) continue;
      const covered = slots.some((s) => new Date(2027, s.s[0] - 1, s.s[1]) <= d && d <= new Date(2027, s.e[0] - 1, s.e[1]));
      if (!covered) missing.push(iso(d));
    }
    expect(missing).toEqual([]);
  });

  it("new trips take the nights left, and say when they run long", () => {
    const slot = weekend(2, 28); // Fri Feb 26 to Sun Feb 28
    store().addStop(slot.id, "rome");
    expect(plan().placements[slot.id].stops[0].nights).toBe(2);
    expect(backLate(slot, plan().placements[slot.id].stops)).toBeNull();
    expect(cutNotice("Rome", 3, 2, slot)).toBe("Rome is usually 3 nights. This weekend fits 2.");
    store().addStop(slot.id, "vienna");
    expect(plan().placements[slot.id].stops[1].nights).toBe(0);
    start("sat");
    const short = weekend(2, 28);
    store().addStop(short.id, "vienna");
    store().updateStop(short.id, 0, { nights: 2 });
    expect(backLate(short, plan().placements[short.id].stops)).toBe("Gets you back Monday, Mar 1.");
  });

  it("Berlin from Prague on a normal weekend comes home Sunday in every link", () => {
    const slot = weekend(2, 28);
    store().addStop(slot.id, "berlin");
    const stops = plan().placements[slot.id].stops;
    const sd = stopDates(slot, stops);
    expect(iso(sd[0].in)).toBe("2027-02-26");
    expect(iso(sd[0].out)).toBe("2027-02-28");
    const back = legDateFor(sd, 1, 2, 1);
    expect(googleFlightsUrl("Berlin", "Prague", back)).toContain(encodeURIComponent("Feb 28"));
    expect(bookingComUrl("Berlin", iso(sd[0].in), iso(sd[0].out))).toContain("checkout=2027-02-28");
  });
});

describe("a plan made before this release", () => {
  const totals = () => blendedTotals(plan().placements, makeCtx(plan().home, plan().bag), plan().defaultTravelers);
  const snapshot = () => structuredClone({ slots: plan().slots, placements: plan().placements, totals: totals() });
  beforeEach(() => {
    start(undefined);
    store().addStop(plan().slots![1].id, "vienna");
    store().addStop(plan().slots![4].id, "rome");
  });

  it("keeps Saturday weekends through reload, sign-in merge and new semester dates", () => {
    expect(new Date(2027, plan().slots![0].s[0] - 1, plan().slots![0].s[1]).getDay()).toBe(6);
    const before = snapshot();
    const saved = JSON.parse(JSON.stringify({ plans: store().plans, activeId: store().activeId }));
    usePlanStore.setState(migratePersistedPlans(saved, 6) as Partial<typeof initial>);
    expect(snapshot()).toEqual(before);
    store().mergeRemote([JSON.parse(JSON.stringify(plan()))]);
    expect(snapshot()).toEqual(before);
    store().regenerateSlotsFor(plan().id, { ...plan().semester!, end: "2027-05-30" });
    const after = snapshot();
    expect(after.placements).toEqual(before.placements);
    expect(after.totals).toEqual(before.totals);
    expect(after.slots![0]).toEqual(before.slots![0]);
  });
});

describe("the price in trip details", () => {
  it.each([["rome", 1], ["rome", 3], ["vienna", 1], ["vienna", 3]] as const)("%s for %i matches the calendar", async (tripId, travelers) => {
    const slot = weekend(2, 28);
    store().setDefaultTravelers(travelers);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const trip = TRIPS.find((t) => t.id === tripId)!;
    await act(async () => root.render(createElement(TripDetailSheet, { trip, onClose: () => {} })));
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Weekend to add this trip to"]')!;
    await act(async () => {
      select.value = slot.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const shown = [...container.querySelectorAll("p")].find((p) => p.textContent!.includes("per person with your picks"))!.firstChild!.textContent;
    await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent!.trim() === "Add to weekend")!.click());
    const cost = slotCosts(slot.id, plan().placements[slot.id].stops, makeCtx("Prague", plan().bag), travelers);
    expect(travelersFor(plan().placements[slot.id], plan().defaultTravelers ?? 1)).toBe(travelers);
    expect(shown).toBe(formatMoney(cost.total, "USD"));
    await act(async () => root.unmount());
    container.remove();
  });

  it("warns after adding a trip onto days another trip uses, and keeps both", async () => {
    const first = weekend(2, 28);
    store().addStop(first.id, "rome");
    store().addSlot("Extra days", first.s, first.e, "special");
    const extra = plan().slots!.find((s) => s.label === "Extra days")!;
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    const trip = TRIPS.find((t) => t.id === "vienna")!;
    await act(async () => root.render(createElement(TripDetailSheet, { trip, onClose: () => {} })));
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Weekend to add this trip to"]')!;
    await act(async () => {
      select.value = extra.id;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent!.trim() === "Add to weekend")!.click());
    expect(container.textContent).toContain("Shares days with Rome");
    expect(plan().placements[first.id].stops[0].tripId).toBe("rome");
    expect(plan().placements[extra.id].stops[0].tripId).toBe("vienna");
    await act(async () => root.unmount());
    container.remove();
  });
});

describe("the price range on Itinerary", () => {
  it.each([1, 3])("uses the stop's cut nights for %i", async (travelers) => {
    const slot = weekend(2, 14);
    store().addStop(slot.id, "rome");
    const placement = plan().placements[slot.id];
    expect(placement.stops[0].nights).toBe(2);
    const ctx = makeCtx("Prague", plan().bag);
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    await act(async () => root.render(createElement(SlotItinerary, { slot, placement, ctx, travelers })));
    const range = tripPriceRange(ctx.tripOf("rome")!, ctx, { travelers, nights: 2, slotId: slot.id });
    expect(range.floor).toBe(slotCosts(slot.id, placement.stops, ctx, travelers).total);
    expect(container.textContent).toContain(`Any picks: ${formatMoney(range.floor, "USD")}–${formatMoney(range.ceiling, "USD")}`);
    await act(async () => root.unmount());
    container.remove();
  });
});

describe("a break over New Year", () => {
  const fall: SemesterConfig = {
    start: "2026-09-07",
    end: "2027-01-15",
    breaks: [{ id: "h", label: "Holiday Break", start: "2026-12-19", end: "2027-01-05", kind: "break" }],
    leaveDay: "fri",
  };

  it("counts its days, fills a new trip's nights and only warns when they run past it", () => {
    usePlanStore.setState(initial, true);
    store().setOnboardingDefaults("Prague", fall, true, "USD");
    const slot = plan().slots!.find((s) => s.id === "cb_h")!;
    expect(slotSpanDays(slot)).toBe(19);

    store().addStop(slot.id, "rome");
    const stops = plan().placements[slot.id].stops;
    expect(stops[0].nights).toBe(3);
    expect(nightsLeft(slot, stops)).toBe(15);
    expect(backLate(slot, stops, 2026)).toBeNull();
    expect(backLate(slot, [{ ...stops[0], nights: 19 }], 2026)).toBe("Gets you back Wednesday, Jan 6.");
  });
});

describe("a January weekend in a fall semester", () => {
  const fall: SemesterConfig = { start: "2026-09-07", end: "2027-01-29", breaks: [], leaveDay: "fri" };
  const januaryWeekend = () => {
    usePlanStore.setState(initial, true);
    store().setOnboardingDefaults("Prague", fall, true, "USD");
    const slot = weekend(1, 10);
    store().addStop(slot.id, "rome");
    return { slot, placement: plan().placements[slot.id] };
  };
  const render = async (element: ReturnType<typeof createElement>, check: (el: HTMLElement) => void) => {
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);
    await act(async () => root.render(element));
    check(container);
    await act(async () => root.unmount());
    container.remove();
  };

  it("takes the next year, also for a saved plan without a leave day", () => {
    const { slot } = januaryWeekend();
    expect(slotYear(slot, fall)).toBe(2027);
    expect(slotYear(slot, { start: fall.start, end: fall.end, breaks: [] })).toBe(2027);
    expect(slotYear(weekend(9, 13), fall)).toBe(2026);
    expect(slotYear(slot)).toBe(2027);
  });

  it("shows the right weekday, booking dates and return day", async () => {
    const { slot, placement } = januaryWeekend();
    const stops = [{ ...placement.stops[0], nights: 3 }];
    expect(backLate(slot, stops, slotYear(slot, fall))).toBe("Gets you back Monday, Jan 11.");
    const ctx = makeCtx("Prague", plan().bag);
    await render(createElement(SlotItinerary, { slot, placement: { ...placement, stops }, ctx, travelers: 1, semester: fall }), (el) => {
      const links = [...el.querySelectorAll("a")].map((a) => decodeURIComponent(a.href)).join(" ");
      expect(el.textContent).toContain("Fri, Jan 8");
      expect(el.textContent).toContain("Gets you back Monday, Jan 11.");
      expect(links).toContain("2027-01-08");
      expect(links).not.toContain("2026");
    });
  });

  it("puts January 2027 after December 2026 on the calendar", async () => {
    januaryWeekend();
    const props = { slots: plan().slots!, placements: plan().placements, armed: false, targetId: null, semester: fall, tripName: (id: string) => id, onActivate: () => {}, onDropTrip: () => {} };
    await render(createElement(MonthGrid, props), (el) => {
      const months = [...el.querySelectorAll("h3")].map((h) => h.textContent);
      expect(months.slice(-2)).toEqual(["December 2026", "January 2027"]);
      expect(el.querySelector('[aria-label^="January 8,"]')?.getAttribute("aria-label")).toContain("rome");
    });
  });

  it("fills the spreadsheet month view through January", () => {
    januaryWeekend();
    const { cal } = buildXlsxSheets(plan());
    const rows = cal.map((r) => String(r[0]));
    expect(rows[0]).toContain("2026–2027");
    expect(rows).toContain("September 2026");
    expect(rows).toContain("January 2027");
    const january = cal.slice(rows.indexOf("January 2027"));
    expect(january.flat().some((c) => String(c).startsWith("8 · "))).toBe(true);
  });
});
