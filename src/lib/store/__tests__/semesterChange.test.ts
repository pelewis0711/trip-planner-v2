import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SEMESTER, generateSlots, type SemesterConfig } from "@/lib/calc/semester";
import { changeSemester, rangesOverlap, semesterWarning, sharedDaysWarning, slotRange, weekendRows } from "@/lib/calc/changeSemester";
import { mergePlanContent } from "@/lib/planMerge";
import { smartDefaultSemester } from "@/lib/calc/onboarding";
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

it("a weekend moved to other dates stays there without a trip too, and isn't offered twice", () => {
  store().updateSlotDates("w7", [3, 9], [3, 10]);
  const { slots } = plan();
  change({});
  expect(plan().slots).toEqual(slots);
  change({ end: "2027-05-30" });
  expect(slotOn("Mar 9–10")).toBeTruthy();
});

describe("random edits, then random semester dates", () => {
  let seed = 0;
  const n = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
  const pick = <T,>(xs: T[]) => xs[n(xs.length)];
  beforeEach(() => void (seed = 20261229));

  const edits: ((id: string) => void)[] = [
    (id) => store().addStop(id, pick(["rome", "paris", "budapest"])),
    (id) => store().addStop(id, pick(["rome", "paris", "budapest"])),
    (id) => store().clearSlot(id),
    (id) => store().setActual(id, "tr", 1 + n(500)),
    (id) => store().setTravelersFor(id, 1 + n(6)),
    (id) => store().updateSlotNote(id, `Note ${n(99)}`),
    (id) => store().renameSlot(id, `Name ${n(99)}`),
    (id) => store().updateSlotDates(id, [3, 1 + n(9)], [3, 10 + n(9)]),
    (id) => store().deleteSlot(id),
    () => store().addSlot(`Mine ${n(99)}`, [4, 1 + n(9)], [4, 10 + n(9)], "special"),
  ];
  const semesters = (): SemesterConfig => n(6) === 0 ? smartDefaultSemester(pick(["fall", "spring", "winter"]), new Date(pick([2026, 2027]), 6, 1)) : ({
    start: pick(["2027-01-10", "2027-01-24", "2027-02-10", "2027-02-20"]),
    end: pick(["2027-05-24", "2027-05-10", "2027-06-10"]),
    breaks: [...(n(4) ? S.breaks : []), ...(n(2) ? [{ id: "x", label: "Reading week", start: "2027-02-22", end: "2027-03-01", kind: "break" as const }] : [])],
  });

  it("keeps everything on its dates, or names it first", () => {
    const wrong: string[] = [];
    for (let round = 0; round < 1500; round++) {
      usePlanStore.setState(initial, true);
      store().setOnboardingDefaults("Prague", S, true, "USD");
      for (let again = 0; again < 3; again++) {
        for (let i = 0; i < 4 && plan().slots!.length; i++) pick(edits)(pick(plan().slots!).id);
        const before = plan();
        const next = n(5) ? semesters() : before.semester!;
        const { lost, lostNotes, moved } = changeSemester(before, next);
        const asked = semesterWarning(before, next) ?? "";
        change(next);
        const after = plan();
        const bad = (what: string) => wrong.push(`#${round}.${again} ${what} | ${JSON.stringify([before.semester, next])}`);

        for (const s of before.slots!) {
          const now = after.slots!.find((x) => x.id === s.id);
          const p = before.placements[s.id];
          const own = !!s.note || /^Name/.test(s.label);
          if ([...lost, ...lostNotes].some((x) => x.id === s.id)) {
            if (now) bad(`said ${s.id} would go, but it stayed`);
            if (!asked.includes(s.date) || !asked.includes(s.label)) bad(`not named: ${s.label}`);
            continue;
          }
          if (!now) {
            if (p?.stops.length || own) bad(`gone silently: ${s.id} ${s.label} ${s.date}`);
            continue;
          }
          if (p && after.placements[s.id] !== p) bad(`trip changed: ${s.id}`);
          if (s.note !== now.note || (/^Name/.test(s.label) && s.label !== now.label)) bad(`note or name changed: ${s.id}`);
          if (s.date !== now.date) {
            if (s.kind === "weekend") bad(`weekend moved: ${s.id}`);
            if (p?.stops.length && !(moved.some((m) => m.slot.id === s.id) && asked.includes(now.date))) bad(`moved silently: ${s.id}`);
          }
        }
        if (asked && !lost.length && !lostNotes.length && !moved.length) bad("asked for nothing");
        const ids = after.slots!.map((s) => s.id);
        if (new Set(ids).size !== ids.length) bad("two weekends share an id");
        if (Object.keys(after.placements).some((id) => !ids.includes(id))) bad("trip on no weekend");
        // every weekend of the new semester is there, unless deleted, re-dated or edited
        if (next.start !== before.semester!.start) {
          const on = after.slots!.map((s) => slotRange(s, next));
          for (const g of generateSlots(next).filter((x) => x.kind === "weekend").map((x) => slotRange(x, next)))
            if (!on.some((x) => x.start <= g.end && g.start <= x.end)) bad(`missing ${g.start}`);
        }
        change(next);
// (a weekend both renamed and moved doesn't say which one it was, so the
        // empty one in its old place may be offered again; a moved weekend's
        // automatic number can change)
        const known = (x: Plan) => JSON.stringify(x.slots!.filter((s) => after.slots!.some((y) => y.id === s.id)).map((s) => ({ ...s, label: s.label.replace(/^Weekend \d+$/, "") })));
        const extra = plan().slots!.length - after.slots!.length;
        const unclear = after.slots!.filter((s) => /^Name/.test(s.label) && !generateSlots(next).some((g) => g.date === s.date)).length;
        if (known(plan()) !== known(after) || extra > unclear) bad("saving again changed something");
      }
    }
    expect(wrong.length, wrong.slice(0, 6).join("\n")).toBe(0);
  }, 60000);
});

describe("what the student is asked", () => {
  const ask = (next: Partial<SemesterConfig>) => semesterWarning(plan(), { ...plan().semester!, ...next });

  it("nothing, when no trip is affected", () => {
    for (const next of [{}, { start: "2027-02-02" }, { start: "2027-01-04" }, { end: "2027-05-30" }]) expect(ask(next)).toBeNull();
  });

  it("names the trips that would be removed, with their dates", () => {
    expect(ask({ start: "2027-02-14" })).toMatch(/will be removed: Vienna \(Weekend 2, Feb 6–7\)\.\s+Save anyway\?$/);
  });

  it("names weekends with a note or a name of their own, even without a trip", () => {
    store().updateSlotNote("w1", "Mom visits");
    store().renameSlot("w3", "Exam weekend");
    const text = ask({ start: "2027-02-20" })!;
    expect(text).toMatch(/will be removed: Vienna \(Weekend 2, Feb 6–7\)\./);
    expect(text).toContain('You wrote something on these weekends, which will be removed too: Weekend 1 (Jan 30–31), note "Mom visits"; Exam weekend (Feb 13–14).');
    store().clearAll();
    expect(ask({ start: "2027-02-20" })).toMatch(/^You wrote something on these weekends, which aren't in the new semester and will be removed: /);
    expect(ask({ start: "2027-01-04" })).toBeNull();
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

  it("goes through the usual clean-up: an old file's automatic St. Patrick's window goes, unless it has a trip", () => {
    const patrick = { id: "sp", label: "ST. PATRICK'S", start: "2027-03-16", end: "2027-03-18", kind: "special" as const };
    const semester = { ...S, breaks: [...S.breaks, patrick] };
    const old = { ...plan(), semester, slots: generateSlots(semester) };
    const p = imported(old);
    expect(slotOn("Mar 16–18", p)).toBeUndefined();
    expect(p.semester!.breaks.map((b) => b.id)).toEqual(["brk", "post"]);
    expect(where(p)).toEqual(where());
    const placed = imported({ ...old, placements: { cb_sp: plan().placements.w2 } });
    expect(where(placed)).toEqual({ vienna: "Mar 16–18" });
  });

  it.each(["2037-05-24", "2030-05-24", "20270-05-24"])("keeps a plan whose last day was typed as %s, which can then be corrected", (end) => {
    store().regenerateSlotsFor(store().activeId, { ...DEFAULT_SEMESTER, end });
    const slot = plan().slots!.find((s) => s.kind === "weekend" && s.s[0] === 3)!;
    store().addStop(slot.id, "vienna");
    store().switchPlan(imported(plan()).id);
    expect(plan().semester!.end).toBe(end);
    expect(slotOn(slot.date)?.date).toBe(slot.date);
    expect(where()).toMatchObject({ vienna: slot.date, rome: "Feb 27–28" });
    expect(plan().slots!.length).toBeLessThan(400);
    const asked = semesterWarning(plan(), S);
    change(S);
    // still on its dates, or named first
    if (where().vienna !== slot.date) expect(asked).toContain(slot.date);
    expect(plan().semester).toEqual(S);
    expect(where()).toMatchObject({ rome: "Feb 27–28" });
  });

  it("ignores a broken or hostile calendar in the file", () => {
    const broken = (semester: unknown) => imported({
      ...plan(),
      semester,
      slots: [{ id: "__proto__", s: [1, 1], e: [1, 2] }, { id: "w5", label: 5, s: [13, 40], e: "x", kind: "boom" }, null],
    });
    const p = broken({ start: "0001-13-01", end: "soon", breaks: [] });
    expect(p.semester).toEqual(DEFAULT_SEMESTER);
    expect(p.slots!.length).toBeGreaterThan(10);
    // a date field can give these, so they're read, but they can't hang the page
    const long = broken({ start: "0001-01-01", end: "9999-12-31", breaks: [] });
    expect(long.semester!.end).toBe("9999-12-31");
    expect(long.slots!.length).toBeLessThan(400);
    expect(long.slots!.every((s) => s.kind !== ("boom" as string) && s.id !== "__proto__")).toBe(true);
  });
});

// a trip whose days are still in the semester is never removed
describe("semester changes with a leave day", () => {
  const post = S.breaks.filter((b) => b.kind === "post");
  const spring = (start: string, end = "2027-03-21") => ({ ...S.breaks[0], start, end });
  const withSpring = (start: string, end?: string) => ({ breaks: [spring(start, end), ...post] });
  const add = (date: string, tripId: string) => {
    const { id } = slotOn(date)!;
    store().addStop(id, tripId);
    return id;
  };
  let munich: string;

  beforeEach(() => {
    usePlanStore.setState(initial, true);
    store().setOnboardingDefaults("Prague", { ...S, leaveDay: "fri", ...withSpring("2027-03-15") }, true, "USD");
    munich = add("Mar 12–14", "munich");
    store().setActual(munich, "tr", 120);
    store().setTravelersFor(munich, 3);
    store().updateSlotNote(munich, "Tickets bought");
  });

  /** Saves, and checks the trip in `id` is exactly as it was and nothing was warned. */
  const keeps = (id: string, next: Partial<SemesterConfig>) => {
    const slot = plan().slots!.find((s) => s.id === id)!;
    const saved = plan().placements[id];
    expect(lost(next)).toEqual([]);
    expect(semesterWarning(plan(), { ...plan().semester!, ...next })).toBeNull();
    change(next);
    const now = plan().slots!.find((s) => s.id === id)!;
    expect(now).toMatchObject({ s: slot.s, e: slot.e, date: slot.date, kind: slot.kind });
    expect(plan().placements[id]).toEqual(saved);
    noOrphans();
    const again = { slots: plan().slots, placements: plan().placements };
    change({});
    expect({ slots: plan().slots, placements: plan().placements }).toEqual(again);
  };

  it("break starting earlier takes over the trip's weekend", () => {
    keeps(munich, withSpring("2027-03-13"));
    expect(slotOn("Mar 12–21")).toBeDefined();
    expect(slotOn("Mar 12–14")).toMatchObject({ id: munich, note: "Tickets bought" });
  });

  it("and moving the break back leaves one weekend with the trip", () => {
    keeps(munich, withSpring("2027-03-13"));
    keeps(munich, withSpring("2027-03-15"));
    expect(plan().slots!.filter((s) => s.date === "Mar 12–14")).toHaveLength(1);
  });

  it("break ending later takes over the next weekend", () => {
    const id = add("Mar 26–28", "rome");
    keeps(id, withSpring("2027-03-15", "2027-03-27"));
  });

  it("a break added over the weekend", () => {
    const week = { id: "x", label: "Reading week", start: "2027-03-08", end: "2027-03-14", kind: "break" as const };
    keeps(munich, { breaks: [...plan().semester!.breaks, week] });
  });

  it("two trips swallowed by one break both stay, apart", () => {
    const vienna = add("Mar 5–7", "vienna");
    const saved = plan().placements[vienna];
    keeps(munich, withSpring("2027-03-06"));
    expect(plan().placements[vienna]).toEqual(saved);
    expect(where()).toEqual({ vienna: "Mar 5–7", munich: "Mar 12–14" });
  });

  it.each(["thu", "sat", undefined] as const)("leave day changed to %s", (leaveDay) => {
    keeps(munich, { leaveDay });
    // the same days aren't offered a second time as an empty weekend
    expect(plan().slots!.filter((s) => s.kind === "weekend" && s.s[0] === 3 && s.s[1] >= 11 && s.s[1] <= 14)).toHaveLength(1);
  });

  it("leave day added to a plan without one", () => {
    change({ leaveDay: undefined });
    const id = add("Apr 10–11", "rome");
    keeps(id, { leaveDay: "thu" });
  });

  it("the break a trip is in is removed or moved away", () => {
    const id = add("Mar 15–21", "paris");
    const saved = plan().placements[id];
    for (const breaks of [post, [spring("2027-04-12", "2027-04-18"), ...post]]) {
      expect(lost({ breaks })).toEqual([]);
    }
    keeps(id, { breaks: post });
    expect(plan().placements[id]).toEqual(saved);
  });

  it("still names a trip whose days are outside the new semester", () => {
    expect(lost({ start: "2027-03-14" })).toEqual(["munich"]);
  });
});

describe("two slots on the same days", () => {
  const post = S.breaks.filter((b) => b.kind === "post");
  const spring = (start: string, end: string) => ({ ...S.breaks[0], start, end });
  const later = { breaks: [spring("2027-03-20", "2027-03-28"), ...post] };
  const labels = (p = plan()) => p.slots!.map((s) => s.label);
  const unique = (p = plan()) => expect(new Set(labels(p)).size).toBe(labels(p).length);
  const warning = (id: string) => sharedDaysWarning(plan().slots!.find((s) => s.id === id)!, plan().slots!, plan().placements, plan().semester!);
  // the break on its new dates is a new slot, so its id carries them
  const breakSlot = () => plan().slots!.find((s) => s.id.startsWith(`cb_${S.breaks[0].id}`) && s.date === "Mar 19–28")!;
  let munich: string;

  beforeEach(() => {
    usePlanStore.setState(initial, true);
    store().setOnboardingDefaults("Prague", { ...S, leaveDay: "fri", breaks: [spring("2027-03-29", "2027-04-04"), ...post] }, true, "USD");
    munich = slotOn("Mar 19–21")!.id;
    store().addStop(munich, "munich");
    store().setActual(munich, "tr", 120);
  });

  it("keeps the saved trip as it was and gives no two slots one name", () => {
    const slot = plan().slots!.find((s) => s.id === munich)!;
    const saved = plan().placements[munich];
    change(later);
    expect(plan().slots!.find((s) => s.id === munich)).toMatchObject({ s: slot.s, e: slot.e, date: slot.date });
    expect(plan().placements[munich]).toEqual(saved);
    unique();
    const once = plan().slots;
    change(later);
    expect(plan().slots).toEqual(once);
  });

  it("warns about a trip put on the same days, and still adds it", () => {
    change(later);
    const id = breakSlot().id;
    expect(warning(id)).toContain("Munich");
    store().addStop(id, "paris");
    expect(trip(plan(), id)).toBe("paris");
    expect(trip(plan(), munich)).toBe("munich");
    expect(warning(munich)).toContain("Paris");
  });

  it("says nothing when no days are shared", () => {
    expect(warning(munich)).toBeNull();
  });

  it.each(["thu", "sat", undefined] as const)("names stay unique and overlaps are warned with leave day %s", (leaveDay) => {
    change(later);
    change({ leaveDay });
    unique();
    for (const a of plan().slots!) {
      const shares = plan().slots!.some((b) => b.id !== a.id && trip(plan(), b.id) && rangesOverlap(slotRange(a, plan().semester!), slotRange(b, plan().semester!)));
      expect(warning(a.id) !== null).toBe(shares);
    }
  });

  it("a second break over the trip keeps names unique", () => {
    const week = { id: "x", label: "Spring break", start: "2027-03-13", end: "2027-03-19", kind: "break" as const };
    change({ breaks: [...plan().semester!.breaks, week] });
    unique();
    expect(trip(plan(), munich)).toBe("munich");
  });

  it("two devices that each used the same number get different names", () => {
    const base = plan();
    const other = base.slots!.find((s) => s.date === "Apr 9–11")!.id;
    const name = base.slots!.find((s) => s.id === munich)!.label;
    const theirs = {
      ...base,
      slots: base.slots!.map((s) => (s.id === other ? { ...s, label: name } : s)),
      placements: { ...base.placements, [other]: { stops: base.placements[munich].stops.map((x) => ({ ...x, tripId: "paris" })) } },
    };
    const merged = mergePlanContent(base, theirs, { base: { ...base, placements: {} } }, () => {});
    const names = merged.slots!.map((s) => s.label);
    expect(new Set(names).size).toBe(names.length);
    expect(merged.placements[munich]).toEqual(base.placements[munich]);
  });
});
