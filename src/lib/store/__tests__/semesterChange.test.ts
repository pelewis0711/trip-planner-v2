import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SEMESTER, generateSlots, type SemesterConfig } from "@/lib/calc/semester";
import { semesterWarning, weekendRows } from "@/lib/calc/changeSemester";
import { parsePlanFile } from "@/lib/planIO";
import { slotsToBeLost, usePlanStore, type Plan } from "@/lib/store/plan";

// Weekend ids ("w5") are only a count, so new semester dates used to put the
// trip in "w5" on whatever weekend became the fifth, without a word.

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const plan = () => store().plans[store().activeId];
const S: SemesterConfig = DEFAULT_SEMESTER; // Jan 24 to May 24, 2027
const trip = (p: Plan, id: string) => p.placements[id]?.stops.map((s) => s.tripId).join();
/** Every trip with the dates it's on. */
const where = (p = plan()) => Object.fromEntries((p.slots ?? []).filter((s) => trip(p, s.id)).map((s) => [trip(p, s.id), s.date]));
const slotOn = (date: string, p = plan()) => p.slots!.find((s) => s.date === date);
const change = (next: Partial<SemesterConfig>) => store().regenerateSlotsFor(plan().id, { ...plan().semester!, ...next });
const lost = (next: Partial<SemesterConfig>) => slotsToBeLost(plan(), { ...plan().semester!, ...next }).map((s) => trip(plan(), s.id));
const noOrphans = () => expect(Object.keys(plan().placements).filter((id) => !plan().slots!.some((s) => s.id === id))).toEqual([]);

beforeEach(() => {
  usePlanStore.setState(initial, true);
  store().setOnboardingDefaults("Prague", S, true, "USD");
  store().addStop("w2", "vienna"); // Feb 6–7
  store().addStop("w5", "rome"); // Feb 27–28
});

describe("changing the semester", () => {
  it("starting later leaves trips on their dates, with everything about them", () => {
    store().setActual("w5", "tr", 120);
    store().setTravelersFor("w5", 3);
    store().updateSlotNote("w5", "Exam Monday");
    const before = plan().placements.w5;
    expect(lost({ start: "2027-02-02" })).toEqual([]);
    change({ start: "2027-02-02" });
    expect(where()).toEqual({ vienna: "Feb 6–7", rome: "Feb 27–28" });
    const s = slotOn("Feb 27–28")!;
    expect(plan().placements[s.id]).toEqual(before);
    expect(s).toMatchObject({ note: "Exam Monday", label: "Weekend 4" });
    noOrphans();
  });

  it("starting earlier does too", () => {
    change({ start: "2027-01-04" });
    expect(where()).toEqual({ vienna: "Feb 6–7", rome: "Feb 27–28" });
    expect(slotOn("Jan 9–10")).toMatchObject({ label: "Weekend 1" });
  });

  it("adding a break before a trip doesn't push it to the next weekend", () => {
    const breaks = [...S.breaks, { id: "x", label: "Reading week", start: "2027-02-12", end: "2027-02-14", kind: "break" as const }];
    expect(lost({ breaks })).toEqual([]);
    change({ breaks });
    expect(where()).toEqual({ vienna: "Feb 6–7", rome: "Feb 27–28" });
  });

  it("names every trip whose weekend is gone, and only those", () => {
    expect(lost({ start: "2027-02-14" })).toEqual(["vienna"]);
    const breaks = [...S.breaks, { id: "x", label: "Reading week", start: "2027-02-22", end: "2027-02-28", kind: "break" as const }];
    expect(lost({ breaks })).toEqual(["rome"]);
    change({ start: "2027-02-14" });
    expect(where()).toEqual({ rome: "Feb 27–28" });
    noOrphans();
  });

  it("the same days a year later are different dates", () => {
    // Feb 6–7 is a weekend again in 2038
    const next = { start: "2038-01-24", end: "2038-05-24", breaks: [] };
    expect(generateSlots({ ...S, ...next }).map((s) => s.date)).toContain("Feb 6–7");
    expect(lost(next)).toEqual(["vienna", "rome"]);
  });

  it("saving the same dates again changes nothing", () => {
    store().renameSlot("w3", "Mom visits");
    store().updateSlotDates("w5", [2, 26], [2, 28]);
    store().updateSlotNote("w7", "Exam");
    store().deleteSlot("w8");
    store().addSlot("Concert", [3, 3], [3, 4], "special");
    const { slots, placements, deletedAutoSlots } = plan();
    expect(lost({})).toEqual([]);
    change({});
    expect(plan()).toMatchObject({ slots, placements, deletedAutoSlots });
    expect(plan().slots).toHaveLength(slots!.length);
  });

  it("a weekend the student re-dated keeps its dates and its trip", () => {
    store().updateSlotDates("w5", [2, 26], [2, 28]);
    expect(lost({ start: "2027-02-02" })).toEqual([]);
    change({ start: "2027-02-02" });
    expect(where()).toMatchObject({ rome: "Feb 26–28" });
    expect(slotOn("Feb 27–28")).toBeUndefined(); // not offered twice
    store().updateSlotDates("w5", [3, 2], [3, 3]); // midweek
    change({ start: "2027-02-01" });
    expect(where()).toMatchObject({ rome: "Mar 2–3" });
  });

  it("custom weekends and their trips stay", () => {
    store().addSlot("Concert", [3, 23], [3, 24], "special");
    store().addStop(slotOn("Mar 23–24")!.id, "budapest");
    expect(lost({ end: "2027-03-10", breaks: [] })).toEqual([]);
    change({ end: "2027-03-10", breaks: [] });
    expect(where()).toMatchObject({ budapest: "Mar 23–24", rome: "Feb 27–28" });
  });

  it("a trip in a break stays while the break does, whatever the break's id", () => {
    store().addStop("cb_brk", "paris");
    const [brk] = S.breaks;
    change({ start: "2027-02-02", breaks: [{ ...brk, id: "other", label: "Easter break" }] });
    expect(where()).toMatchObject({ paris: brk && "Mar 26–Apr 4" });
    expect(slotOn("Mar 26–Apr 4")!.label).toBe("Easter break");
    // a different break that happens to reuse the id is not the same one
    expect(lost({ breaks: [{ ...brk, id: "other", start: "2027-04-10", end: "2027-04-14" }] })).toEqual(["paris"]);
  });

  it("a weekend's id is never given to other dates: votes and comments are stored by it", () => {
    const seen = new Map<string, string>();
    const check = () =>
      plan().slots!.forEach((s) => {
        expect(seen.get(s.id) ?? s.date, s.id).toBe(s.date);
        seen.set(s.id, s.date);
      });
    check();
    for (const start of ["2027-02-14", "2027-01-04", "2027-02-02", "2027-01-24"]) {
      change({ start });
      check();
      expect(new Set(plan().slots!.map((s) => s.id)).size).toBe(plan().slots!.length);
    }
    expect(slotOn("Feb 27–28")!.id).toBe("w5"); // so anything said about it is still there
  });
});

describe("what the student is asked", () => {
  const ask = (next: Partial<SemesterConfig>) => semesterWarning(plan(), { ...plan().semester!, ...next });

  it("nothing, when no trip is affected", () => {
    for (const next of [{}, { start: "2027-02-02" }, { start: "2027-01-04" }, { end: "2027-05-30" }]) expect(ask(next)).toBeNull();
  });

  it("names the trips that would be removed, with their dates", () => {
    expect(ask({ start: "2027-02-14" })).toMatch(/will be removed: Vienna \(Weekend 2, Feb 6–7\)\.\s+Save anyway\?$/);
  });

  it("says so when a trip's break moves, and keeps the trip", () => {
    store().addStop("cb_brk", "paris");
    const breaks = S.breaks.map((b) => (b.id === "brk" ? { ...b, start: "2027-03-20", end: "2027-03-29" } : b));
    expect(ask({ breaks })).toMatch(/will move to new dates: Paris \(SPRING BREAK, from Mar 26–Apr 4 to Mar 20–29\)\./);
    change({ breaks });
    expect(where()).toMatchObject({ paris: "Mar 20–29" });
  });

  it("says so when a hand-made weekend ends up in another year", () => {
    store().clearAll();
    store().addSlot("Concert", [3, 3], [3, 4], "special");
    store().addStop(slotOn("Mar 3–4")!.id, "budapest");
    expect(ask({ start: "2028-01-24", end: "2028-05-24", breaks: [] })).toContain("Budapest (Concert, from Mar 3–4, 2027 to Mar 3–4, 2028)");
  });
});

describe("first setup, where nobody can be asked", () => {
  it("never drops a trip a plan without a calendar already had", () => {
    const stops = [{ tripId: "rome", nights: 2, act: [], sig: [], l: 0, fd: 0 }];
    usePlanStore.setState(initial, true);
    usePlanStore.setState({ plans: { x: { ...plan(), id: "x", created: 1, placements: { s01: { stops } } } }, activeId: "x" });
    store().setOnboardingDefaults("Prague", { start: "2027-02-14", end: "2027-05-24", breaks: [] }, true, "USD");
    expect(where()).toEqual({ rome: "Jan 30–31" });
  });

  it("settings changes leave a plan that's already set up alone", () => {
    const before = plan();
    store().setOnboardingDefaults("Rome", { start: "2027-02-14", end: "2027-05-24", breaks: [] }, true, "USD");
    expect(plan()).toBe(before);
  });
});

it("Compare lines weekends up by date, whatever their ids", () => {
  const first = plan();
  const second = store().duplicatePlan(first.id);
  store().switchPlan(second);
  change({ start: "2027-01-04" });
  store().addSlot("Also", [2, 27], [2, 28], "special");
  const row = weekendRows([first, plan()]).find((r) => r.ids[0].includes("w5"))!;
  expect(row.ids[1]).toHaveLength(2);
  expect(row.ids[1]).toContain("w5");
  // a different semester's fifth weekend is another row
  usePlanStore.setState(initial, true);
  store().setOnboardingDefaults("Rome", { start: "2027-01-04", end: "2027-05-24", breaks: [] }, true, "USD");
  const rows = weekendRows([first, plan()]);
  expect(rows.find((r) => r.ids[0].includes("w5"))!.ids[1]).toEqual(["w8"]);
});

describe("importing a plan", () => {
  const file = (p: object) => JSON.stringify({ kind: "study-abroad-plan", version: 2, plan: p });
  const imported = (p: object) => {
    const known = new Set(Object.keys(store().plans));
    store().importPlans(parsePlanFile(file(p)));
    return Object.values(store().plans).find((x) => !known.has(x.id))!;
  };

  it.each([["with", "Prague"], ["without", ""]])("keeps its own dates (%s a home city)", (_, home) => {
    change({ start: "2027-01-04", breaks: [] });
    store().renameSlot(slotOn("Feb 27–28")!.id, "Rome!");
    store().deleteSlot(slotOn("Mar 6–7")!.id);
    const p = imported({ ...plan(), home });
    expect(where(p)).toEqual({ vienna: "Feb 6–7", rome: "Feb 27–28" });
    expect(p).toMatchObject({ semester: plan().semester, slots: plan().slots, deletedAutoSlots: plan().deletedAutoSlots });
  });

  it("puts a first-version file's trips on their dates, even without a home city", () => {
    const stops = [{ tripId: "rome", nights: 2, act: [], sig: [], l: 0, fd: 0 }];
    expect(where(imported({ home: "Nowhere", placements: { s01: { stops } } }))).toEqual({ rome: "Jan 30–31" });
  });

  it("ignores a broken or hostile calendar in the file", () => {
    const p = imported({
      ...plan(),
      semester: { start: "0001-01-01", end: "9999-12-31", breaks: [] },
      slots: [{ id: "__proto__", s: [1, 1], e: [1, 2] }, { id: "w5", label: 5, s: [13, 40], e: "x", kind: "boom" }, null],
    });
    expect(p.semester).toEqual(DEFAULT_SEMESTER);
    expect(p.slots!.length).toBeGreaterThan(10);
  });
});
