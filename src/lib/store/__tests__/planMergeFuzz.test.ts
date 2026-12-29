import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SEMESTER, generateSlots } from "@/lib/calc/semester";
import { mergePlanContent, planContent, sameContent, type PlanContent } from "@/lib/planMerge";
import { usePlanStore, type Plan } from "@/lib/store/plan";
import type { Slot } from "@/data/slots";
import { TRIPS } from "@/data/trips";

// The rule these check, over random edits to every field of a plan: whatever
// was saved first is in the result, and whatever of mine isn't was announced.

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
afterAll(() => usePlanStore.setState(initial, true));

let seed = 0;
const n = (max: number) => {
  seed = (seed * 48271) % 2147483647;
  return seed % max;
};
const pick = <T,>(xs: T[]) => xs[n(xs.length)];
const CITIES = ["rome", "paris", "budapest", "vienna"];
const activity = (trip: string) => pick(TRIPS.find((t) => t.id === trip)!.a.map((a) => a[2]));

type Op = [string, () => void];
/** One random thing a student can do. Few weekends, so that they collide. */
function op(dates: "same semester" | "semester changes"): Op {
  const ids = store().plans.p.slots!.map((s) => s.id);
  const id = n(5) ? ids[n(Math.min(5, ids.length))] : pick(ids);
  const stops = store().plans.p.placements[id]?.stops ?? [];
  const i = n(Math.max(1, stops.length));
  const trip = stops[i]?.tripId;
  const v = 1 + n(900);
  const s = store();
  const ops: (Op | false)[] = [
    ["add", () => s.addStop(id, pick(CITIES.filter((c) => !stops.some((x) => x.tripId === c))) ?? "london")],
    ["add", () => s.addStop(id, pick(CITIES.filter((c) => !stops.some((x) => x.tripId === c))) ?? "london")],
    ["remove", () => s.removeStop(id, i)],
    ["clear weekend", () => s.clearSlot(id)],
    ["swap", () => (s.clearSlot(id), s.addStop(id, pick(CITIES)))],
    ["nights", () => s.updateStop(id, i, { nights: v % 9 })],
    ["lodging", () => s.updateStop(id, i, { l: v % 4 })],
    ["food", () => s.updateStop(id, i, { fd: v % 3 })],
    !!trip && ["activity", () => s.toggleAct(id, i, activity(trip))],
    !!trip && ["dish", () => s.toggleSig(id, i, 0)],
    ["order", () => s.moveStop(id, 0, 1)],
    ["paid", () => s.setActual(id, pick(["tr", "lo", "fo", "ac"]), v)],
    ["travelers", () => s.setTravelersFor(id, 1 + (v % 8))],
    ["note", () => s.updateSlotNote(id, `note ${v}`)],
    ["rename", () => s.renameSlot(id, `Name ${v}`)],
    ["delete weekend", () => s.deleteSlot(id)],
    ["custom", () => s.addSlot(`Mine ${v}`, [3, 1 + (v % 9)], [3, 12], "special")],
    ["budget", () => s.setBudget(v)],
    ["name", () => s.renamePlan("p", `Plan ${v}`)],
    ["home", () => s.setHome(pick(["Rome", "Paris", "Madrid"]))],
    ["bag", () => s.setBag(pick(["none", "cabin", "checked"]))],
    ["live", () => s.setUseLivePrices(!!(v % 2))],
    ["party", () => s.setDefaultTravelers(1 + (v % 8))],
    ["redate", () => s.updateSlotDates(id, [2, 1 + (v % 20)], [2, 22])],
    dates === "semester changes" && ["semester", () => {
      const start = pick(["2027-01-10", "2027-01-24", "2027-02-10", "2027-02-20"]);
      const extra = { id: "x", label: "Reading week", start: "2027-02-22", end: "2027-03-01", kind: "break" as const };
      s.regenerateSlotsFor("p", { ...DEFAULT_SEMESTER, start, breaks: [...DEFAULT_SEMESTER.breaks, ...(v % 2 ? [extra] : [])] });
    }],
  ];
  return pick(ops.filter((x): x is Op => !!x));
}
function edited(from: PlanContent, count: number, dates: Parameters<typeof op>[0]): [PlanContent, string] {
  usePlanStore.setState({ ...initial, plans: { p: { ...copy(from), id: "p", created: 1, updated: 1 } as Plan }, activeId: "p" }, true);
  const done: string[] = [];
  for (let i = 0; i < count; i++) {
    const [name, run] = op(dates);
    run();
    done.push(name);
  }
  return [copy(planContent(store().plans.p)), done.join(", ")];
}

const keyOf = (s: Slot, by: "id" | "date") => (by === "id" || /^custom_(?!kept)/.test(s.id) ? s.id : `${s.s}-${s.e}`);
const sameDates = (a: Slot, b: Slot) => sameContent([a.s, a.e], [b.s, b.e]);

/** Everything a student could have typed or chosen, one entry each. */
function facts(p: PlanContent, by: "id" | "date"): Map<string, unknown> {
  const out = new Map<string, unknown>(
    Object.entries({
      name: p.name, home: p.home, bag: p.bag, budget: p.budget, semester: JSON.stringify(p.semester),
      live: !!p.useLivePrices, party: p.defaultTravelers ?? 1,
    })
  );
  for (const s of p.slots ?? []) {
    const k = keyOf(s, by);
    if (k === s.id) out.set(`${k} dates`, `${s.s}-${s.e}`);
    if (s.note) out.set(`${k} note`, s.note);
    if (!/^Weekend \d+$/.test(s.label)) out.set(`${k} label`, s.label);
    const pl = p.placements[s.id];
    for (const [key, v] of Object.entries(pl?.actual ?? {})) if (v != null) out.set(`${k} paid ${key}`, v);
    if (pl?.travelers) out.set(`${k} travelers`, pl.travelers);
    const seen: Record<string, number> = {};
    for (const x of pl?.stops ?? []) {
      const t = `${k} ${x.tripId}${(seen[x.tripId] = (seen[x.tripId] ?? 0) + 1)}`;
      for (const f of ["nights", "l", "fd"] as const) out.set(`${t} ${f}`, x[f]);
      x.act.forEach((a) => out.set(`${t} ${a}`, true));
      out.set(`${t} dish`, x.sig[0]);
    }
  }
  return out;
}

/** Each trip by its weekend, with the weekend's dates and everything entered for it. */
function tripsOf(p: PlanContent) {
  const out = new Map<string, { trip: string; date: string; on: string; entered: unknown }>();
  for (const s of p.slots!) {
    const pl = p.placements[s.id];
    const seen: Record<string, number> = {};
    for (const x of pl?.stops ?? []) {
      const k = `${s.id} ${x.tripId}${(seen[x.tripId] = (seen[x.tripId] ?? 0) + 1)}`;
      out.set(k, { trip: x.tripId, date: s.date, on: `${s.s}-${s.e}`, entered: [x, pl.actual ?? null, pl.travelers ?? null] });
    }
  }
  return out;
}

/** Trips that are on other dates in the result than where one side had them,
 * without a message, unless whoever set the new dates could see them there. */
function silentMoves(mine: PlanContent, theirs: PlanContent, base: PlanContent | undefined, out: PlanContent, told: string[]) {
  const [was, after] = [base && tripsOf(base), tripsOf(out)];
  return [mine, theirs].flatMap((side) =>
    [...tripsOf(side)].flatMap(([k, had]) => {
      const now = after.get(k);
      if (!now || [...after.values()].some((x) => x.trip === had.trip && x.on === had.on)) return [];
      const before = was?.get(k);
      // theirs on other dates than the result means I set the new ones
      if (before && sameContent(had.entered, before.entered) && (side === theirs || had.on === before.on)) return [];
      const name = TRIPS.find((t) => t.id === had.trip)!.n;
      return told.some((x) => [name, had.date, now.date].every((y) => x.includes(y))) ? [] : [`${k} ${had.date} -> ${now.date}`];
    })
  );
}

beforeEach(() => void (seed = 20261228));

describe.each([
  ["same semester", true],
  ["same semester", false],
  ["semester changes", true],
] as const)("random clashes: %s, common copy known: %s", (dates, known) => {
  it("keeps what was saved first and announces the rest", () => {
    usePlanStore.setState(initial, true);
    store().setOnboardingDefaults("Prague", DEFAULT_SEMESTER, true, "USD");
    const start = copy(planContent(store().plans[store().activeId]));
    const by = dates === "same semester" ? "id" : "date";
    const wrong: string[] = [];
    for (let round = 0; round < 3000; round++) {
      const [base] = edited(start, 6, dates);
      const [mine, did] = edited(base, 1 + n(3), dates);
      const [theirs, theyDid] = edited(base, 1 + n(3), dates);
      const told: string[] = [];
      const out = mergePlanContent(mine, theirs, known ? { base } : {}, (text, usd) => void told.push(`${text} ${usd ?? ""}`));
      const bad = (what: string) => wrong.push(`#${round} ${what} | I: ${did} | they: ${theyDid} | told: ${told.join(" / ")}`);

      for (const x of silentMoves(mine, theirs, known ? base : undefined, out, told)) bad(`trip moved silently: ${x}`);

      const [b, m, t, o] = [base, mine, theirs, out].map((x) => facts(x, by));
      /** Whether `plan`, the result or the common copy, has this from `side`.
       * Matched by date, a weekend somebody gave new dates is also looked for
       * under its id, and two weekends on the same dates are both looked at. */
      const has = (plan: PlanContent, side: PlanContent, k: string, v: unknown) => {
        if ((plan === out ? o : b).get(k) === v) return true;
        if (by === "id") return false;
        const [key, ...rest] = k.split(" ");
        return side.slots!.filter((x) => keyOf(x, by) === key).some((x) => {
          const was = base.slots!.find((y) => y.id === x.id);
          const redated = !!was && [mine, theirs].some((p) => p.slots!.some((y) => y.id === x.id && !sameDates(y, was)));
          return plan.slots!
            .filter((w) => (sameDates(w, x) && keyOf(w, by) !== w.id) || (redated && w.id === x.id))
            .some((w) => facts({ ...plan, slots: [w] }, by).get([keyOf(w, by), ...rest].join(" ")) === v);
        });
      };
      /** The name of an empty, note-free weekend the semester's dates made by
       * themselves. Nobody typed it, so it can go without a message. */
      const automatic = (side: PlanContent, k: string) =>
        by === "date" &&
        k.endsWith(" label") &&
        side.slots!
          .filter((x) => `${keyOf(x, by)} label` === k)
          .every((x) => !x.note && !side.placements[x.id] && generateSlots(side.semester!).some((g) => g.label === x.label && sameDates(g, x)));
      // without the common copy, "never set" on one side isn't a change
      const unset = (k: string, v: unknown) => !known && ((k === "budget" && v === null) || v === false);
      for (const [k, v] of t) if ((!known || !has(base, theirs, k, v)) && !unset(k, v) && !has(out, theirs, k, v)) bad(`saved first, lost: ${k}=${v}`);
      const words: Record<string, string> = { name: "The plan's name", home: "The home city", bag: "The bag", budget: "The budget", semester: "The semester", party: "The number of travelers" };
      /** Whether a message names the weekend, or the setting, this is about. */
      const announced = (k: string) => {
        if (words[k]) return told.some((x) => x.startsWith(words[k]));
        const key = k.split(" ")[0];
        const about = [mine, theirs, base, out].flatMap((p) => p.slots!.filter((x) => x.id === key || `${x.s}-${x.e}` === key));
        return told.some((x) => about.some((y) => x.includes(y.date) || x.includes(y.label)));
      };
      for (const [k, v] of m) {
        const changed = known ? !has(base, mine, k, v) : t.get(k) !== v;
        if (changed && !unset(k, v) && !has(out, mine, k, v) && !automatic(mine, k) && !announced(k)) bad(`mine, lost silently: ${k}=${v}`);
        if (b.get(k) === v && t.get(k) === v && known && !has(out, base, k, v)) bad(`nobody touched: ${k}=${v}`);
      }
      const slots = out.slots!;
      if (new Set(slots.map((s) => s.id)).size !== slots.length) bad("two weekends share an id");
      for (const id of Object.keys(out.placements)) if (!slots.some((s) => s.id === id)) bad(`trip on no weekend: ${id}`);
      const deleted = (p: PlanContent, s: Slot) => !!p.deletedAutoSlots?.some((d) => sameContent([d.s, d.e], [s.s, s.e]));
      for (const s of slots) {
        const was = base.slots!.find((x) => x.id === s.id);
        // after a semester change the same id can be another weekend
        const now = by === "id" ? was : s;
        // the list only has dates, so it can't tell two weekends on the same ones apart
        // (two in any of the copies, or one copy with a weekend on listed dates)
        const on = (p: PlanContent) => p.slots!.filter((x) => sameDates(x, s));
        const twin =
          new Set([base, mine, theirs].flatMap((p) => on(p).map((x) => x.id))).size > 1 ||
          [mine, theirs].some((p) => deleted(p, s) && on(p).length > 0);
        if (known && !twin && was && now && deleted(out, now) && !deleted(base, now)) bad(`kept but still on the deleted list: ${s.id}`);
      }
      const again: string[] = [];
      if (!sameContent(mergePlanContent(out, theirs, { base: theirs }, (x) => void again.push(x)), out) || again.length) bad("not stable");
    }
    expect(wrong.length, wrong.slice(0, 5).join("\n")).toBe(0);
  }, 60000);
});
