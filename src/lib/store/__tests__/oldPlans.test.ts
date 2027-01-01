import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SEMESTER, generateSlots, type SemesterConfig } from "@/lib/calc/semester";
import { makeCtx } from "@/lib/calc/context";
import { blendedTotals, grandTotals } from "@/lib/calc/costs";
import { schengenDays } from "@/lib/calc/schengen";
import { parsePlanFile } from "@/lib/planIO";
import { usePlanStore, type Plan } from "@/lib/store/plan";

// Plans saved before there was a leave day: no `semester.leaveDay`. The
// expected values are what the app showed for these plans before that field.

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const plan = () => store().plans[store().activeId];
const ctx = makeCtx("Prague");

const OLD: SemesterConfig = DEFAULT_SEMESTER;

const stop = (tripId: string, nights: number) => ({ tripId, nights, act: [], sig: [], l: 1, fd: 1 });

const saved = (): Plan => {
  const slots = generateSlots(OLD).map((s) => (s.id === "w5" ? { ...s, note: "Exam Monday" } : s));
  return {
    id: "old",
    name: "My spring",
    home: "Prague",
    bag: "cabin",
    budget: 3000,
    semester: OLD,
    slots,
    deletedAutoSlots: [],
    created: 1,
    updated: 1,
    placements: {
      w2: { stops: [stop("vienna", 1)] },
      w5: { stops: [stop("rome", 2)], travelers: 3, actual: { tr: 120 } },
      cb_brk: { stops: [stop("barcelona", 4), stop("rome", 3)], travelers: 2 },
      cb_post: { stops: [stop("athens", 3)] },
    },
  };
};

/** Everything a student can see about the plan. */
function shown(p = plan()) {
  const t = grandTotals(p.placements, ctx);
  const b = blendedTotals(p.placements, ctx);
  return {
    dates: (p.slots ?? []).map((s) => {
      const pl = p.placements[s.id];
      const stops = (pl?.stops ?? []).map((x) => `${x.tripId} x${x.nights}`).join(", ");
      const extra = [s.note, pl?.travelers && `${pl.travelers} going`, pl?.actual && JSON.stringify(pl.actual)];
      return [s.id, s.date, stops, ...extra].filter(Boolean).join(" | ");
    }),
    totals: { ...t },
    blended: { ...b },
    visaDays: schengenDays(p.placements, p.home, ctx.tripOf),
    orphans: Object.keys(p.placements).filter((id) => !(p.slots ?? []).some((s) => s.id === id)),
  };
}

const change = (next: Partial<SemesterConfig>) =>
  store().regenerateSlotsFor(plan().id, { ...plan().semester!, ...next });

beforeEach(() => {
  usePlanStore.setState(initial, true);
  usePlanStore.setState({ plans: { old: saved() }, activeId: "old" });
});

describe("a plan saved before there was a leave day", () => {
  it("opens with the same weekends, trips, notes, totals and visa days", () => {
    expect(shown()).toMatchInlineSnapshot(`
      {
        "blended": {
          "blend": 2279,
          "blendGroup": 3959,
          "booked": 1,
          "est": 2346,
          "estGroup": 4160,
        },
        "dates": [
          "w1 | Jan 30–31",
          "w2 | Feb 6–7 | vienna x1",
          "w3 | Feb 13–14",
          "w4 | Feb 20–21",
          "w5 | Feb 27–28 | rome x2 | Exam Monday | 3 going | {"tr":120}",
          "w6 | Mar 6–7",
          "w7 | Mar 13–14",
          "w8 | Mar 20–21",
          "cb_brk | Mar 26–Apr 4 | barcelona x4, rome x3 | 2 going",
          "w9 | Apr 10–11",
          "w10 | Apr 17–18",
          "w11 | Apr 24–25",
          "w12 | May 1–2",
          "w13 | May 8–9",
          "cb_post | May 15–24 | athens x3",
        ],
        "orphans": [],
        "totals": {
          "act": 0,
          "count": 4,
          "food": 804,
          "lodg": 783,
          "lodgGroup": 1274,
          "stops": 5,
          "total": 2346,
          "totalGroup": 4160,
          "travel": 759,
        },
        "visaDays": 18,
      }
    `);
    expect(plan().semester!.leaveDay).toBeUndefined();
  });

  it("survives a file export and import unchanged", () => {
    const before = shown();
    store().importPlans(parsePlanFile(JSON.stringify({ plan: saved() })));
    const copy = Object.values(store().plans).find((p) => p.id !== "old" && Object.keys(p.placements).length)!;
    expect(shown(copy)).toEqual(before);
    expect(copy.semester!.leaveDay).toBeUndefined();
  });

  it("keeps everything when the semester starts later", () => {
    change({ start: "2027-02-02" });
    expect(shown()).toMatchInlineSnapshot(`
      {
        "blended": {
          "blend": 2279,
          "blendGroup": 3959,
          "booked": 1,
          "est": 2346,
          "estGroup": 4160,
        },
        "dates": [
          "w2 | Feb 6–7 | vienna x1",
          "w3 | Feb 13–14",
          "w4 | Feb 20–21",
          "w5 | Feb 27–28 | rome x2 | Exam Monday | 3 going | {"tr":120}",
          "w6 | Mar 6–7",
          "w7 | Mar 13–14",
          "w8 | Mar 20–21",
          "cb_brk | Mar 26–Apr 4 | barcelona x4, rome x3 | 2 going",
          "w9 | Apr 10–11",
          "w10 | Apr 17–18",
          "w11 | Apr 24–25",
          "w12 | May 1–2",
          "w13 | May 8–9",
          "cb_post | May 15–24 | athens x3",
        ],
        "orphans": [],
        "totals": {
          "act": 0,
          "count": 4,
          "food": 804,
          "lodg": 783,
          "lodgGroup": 1274,
          "stops": 5,
          "total": 2346,
          "totalGroup": 4160,
          "travel": 759,
        },
        "visaDays": 18,
      }
    `);
  });

  it("keeps everything when the semester ends later", () => {
    change({ end: "2027-06-05" });
    expect(shown()).toMatchInlineSnapshot(`
      {
        "blended": {
          "blend": 2279,
          "blendGroup": 3959,
          "booked": 1,
          "est": 2346,
          "estGroup": 4160,
        },
        "dates": [
          "w1 | Jan 30–31",
          "w2 | Feb 6–7 | vienna x1",
          "w3 | Feb 13–14",
          "w4 | Feb 20–21",
          "w5 | Feb 27–28 | rome x2 | Exam Monday | 3 going | {"tr":120}",
          "w6 | Mar 6–7",
          "w7 | Mar 13–14",
          "w8 | Mar 20–21",
          "cb_brk | Mar 26–Apr 4 | barcelona x4, rome x3 | 2 going",
          "w9 | Apr 10–11",
          "w10 | Apr 17–18",
          "w11 | Apr 24–25",
          "w12 | May 1–2",
          "w13 | May 8–9",
          "cb_post | May 15–24 | athens x3",
          "w2027-05-29 | May 29–30",
        ],
        "orphans": [],
        "totals": {
          "act": 0,
          "count": 4,
          "food": 804,
          "lodg": 783,
          "lodgGroup": 1274,
          "stops": 5,
          "total": 2346,
          "totalGroup": 4160,
          "travel": 759,
        },
        "visaDays": 18,
      }
    `);
  });

  it("handles a break that moves by a week as before", () => {
    change({ breaks: OLD.breaks.map((b) => (b.id === "brk" ? { ...b, start: "2027-04-02", end: "2027-04-11" } : b)) });
    expect(shown()).toMatchInlineSnapshot(`
      {
        "blended": {
          "blend": 2279,
          "blendGroup": 3959,
          "booked": 1,
          "est": 2346,
          "estGroup": 4160,
        },
        "dates": [
          "w1 | Jan 30–31",
          "w2 | Feb 6–7 | vienna x1",
          "w3 | Feb 13–14",
          "w4 | Feb 20–21",
          "w5 | Feb 27–28 | rome x2 | Exam Monday | 3 going | {"tr":120}",
          "w6 | Mar 6–7",
          "w7 | Mar 13–14",
          "w8 | Mar 20–21",
          "w2027-03-27 | Mar 27–28",
          "cb_brk | Apr 2–11 | barcelona x4, rome x3 | 2 going",
          "w10 | Apr 17–18",
          "w11 | Apr 24–25",
          "w12 | May 1–2",
          "w13 | May 8–9",
          "cb_post | May 15–24 | athens x3",
        ],
        "orphans": [],
        "totals": {
          "act": 0,
          "count": 4,
          "food": 804,
          "lodg": 783,
          "lodgGroup": 1274,
          "stops": 5,
          "total": 2346,
          "totalGroup": 4160,
          "travel": 759,
        },
        "visaDays": 18,
      }
    `);
  });

  it("handles a semester that ends earlier as before", () => {
    change({ end: "2027-05-18" });
    expect(shown()).toMatchInlineSnapshot(`
      {
        "blended": {
          "blend": 2279,
          "blendGroup": 3959,
          "booked": 1,
          "est": 2346,
          "estGroup": 4160,
        },
        "dates": [
          "w1 | Jan 30–31",
          "w2 | Feb 6–7 | vienna x1",
          "w3 | Feb 13–14",
          "w4 | Feb 20–21",
          "w5 | Feb 27–28 | rome x2 | Exam Monday | 3 going | {"tr":120}",
          "w6 | Mar 6–7",
          "w7 | Mar 13–14",
          "w8 | Mar 20–21",
          "cb_brk | Mar 26–Apr 4 | barcelona x4, rome x3 | 2 going",
          "w9 | Apr 10–11",
          "w10 | Apr 17–18",
          "w11 | Apr 24–25",
          "w12 | May 1–2",
          "w13 | May 8–9",
          "cb_post | May 15–24 | athens x3",
        ],
        "orphans": [],
        "totals": {
          "act": 0,
          "count": 4,
          "food": 804,
          "lodg": 783,
          "lodgGroup": 1274,
          "stops": 5,
          "total": 2346,
          "totalGroup": 4160,
          "travel": 759,
        },
        "visaDays": 18,
      }
    `);
  });

  it("handles a break added over a trip as before", () => {
    change({ breaks: [...OLD.breaks, { id: "mid", label: "Midterm", start: "2027-02-05", end: "2027-02-08", kind: "break" }] });
    expect(shown()).toMatchInlineSnapshot(`
      {
        "blended": {
          "blend": 1993,
          "blendGroup": 3673,
          "booked": 1,
          "est": 2060,
          "estGroup": 3874,
        },
        "dates": [
          "w1 | Jan 30–31",
          "cb_mid_2027-02-05 | Feb 5–8",
          "w3 | Feb 13–14",
          "w4 | Feb 20–21",
          "w5 | Feb 27–28 | rome x2 | Exam Monday | 3 going | {"tr":120}",
          "w6 | Mar 6–7",
          "w7 | Mar 13–14",
          "w8 | Mar 20–21",
          "cb_brk | Mar 26–Apr 4 | barcelona x4, rome x3 | 2 going",
          "w9 | Apr 10–11",
          "w10 | Apr 17–18",
          "w11 | Apr 24–25",
          "w12 | May 1–2",
          "w13 | May 8–9",
          "cb_post | May 15–24 | athens x3",
        ],
        "orphans": [],
        "totals": {
          "act": 0,
          "count": 3,
          "food": 688,
          "lodg": 669,
          "lodgGroup": 1160,
          "stops": 4,
          "total": 2060,
          "totalGroup": 3874,
          "travel": 703,
        },
        "visaDays": 16,
      }
    `);
  });
});
