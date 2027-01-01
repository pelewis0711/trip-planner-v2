// What happens to a plan's calendar, and the trips in it, when its semester
// dates change.
//
// Weekend ids ("w5") began as a running count, so generating a new calendar
// hands the same id to other dates. A weekend that is still in the semester
// therefore keeps the id it has, whatever its new number, and new weekends get
// an id made from their date. An id must never come to mean other dates: trips,
// and the votes and comments stored in the database, are found by it.
import { TRIPS } from "@/data/trips";
import { LEGACY_SLOTS, type Slot } from "@/data/slots";
import type { Placements } from "./types";
import { slotYear } from "./dates";
import type { Plan } from "@/lib/store/plan";
import { generateSlots, isBeyond, type SemesterConfig } from "./semester";

type CalendarPlan = Pick<Plan, "semester" | "slots" | "placements" | "deletedAutoSlots">;

export interface CalendarChange {
  slots: Slot[];
  placements: Placements;
  deletedAutoSlots: NonNullable<Plan["deletedAutoSlots"]>;
  /** Weekends with a trip in them that the new semester doesn't have. */
  lost: Slot[];
  /** The same without a trip, but with a note or a name the student gave it. */
  lostNotes: Slot[];
  /** Weekends whose trip stays in them but whose dates change. */
  moved: { slot: Slot; from: string; to: string }[];
}

export const isCustomSlot = (id: string) => id.startsWith("custom_");

interface Range {
  start: string;
  end: string;
}
const pad = (n: number) => String(n).padStart(2, "0");

/** A slot only stores month and day: its full dates, in the year that puts it
 * in the semester (or nearest to it). */
export function slotRange(slot: Pick<Slot, "s" | "e">, semester: SemesterConfig): Range {
  const year = slotYear(slot, semester);
  const endYear = slot.e[0] < slot.s[0] ? year + 1 : year;
  return { start: `${String(year).padStart(4, "0")}-${pad(slot.s[0])}-${pad(slot.s[1])}`, end: `${String(endYear).padStart(4, "0")}-${pad(slot.e[0])}-${pad(slot.e[1])}` };
}

export const sameRange = (a: Range, b: Range) => a.start === b.start && a.end === b.end;
export const rangesOverlap = (a: Range, b: Range) => a.start <= b.end && b.start <= a.end;

const byDate = (a: Slot, b: Slot) => a.s[0] - b.s[0] || a.s[1] - b.s[1] || a.e[0] - b.e[0] || a.e[1] - b.e[1] || (a.id < b.id ? -1 : 1);

/** No two slots share a name the app gave them: a weekend's number or a break's
 * name. A `fixed` or hand-made slot keeps its name and the others move on to a
 * free one. Names the student typed are left alone, and only names change,
 * never order, dates or ids. */
export function uniqueNames(slots: Slot[], fixed: (s: Slot) => boolean, semester?: SemesterConfig): Slot[] {
  const breakNames = new Set(semester?.breaks.map((b) => b.label));
  const automatic = (s: Slot) => !isCustomSlot(s.id) && (/^Weekend \d+$/.test(s.label) || breakNames.has(s.label));
  const used = new Set(slots.filter((s) => !automatic(s)).map((s) => s.label));
  const names = new Map<Slot, string>();
  const inDateOrder = [...slots].sort(byDate);
  for (const slot of [...inDateOrder.filter(fixed), ...inDateOrder.filter((s) => !fixed(s))]) {
    if (!automatic(slot)) continue;
    const numbered = /^Weekend (\d+)$/.exec(slot.label);
    let label = slot.label;
    for (let n = numbered ? Number(numbered[1]) + 1 : 2; used.has(label); n++)
      label = numbered ? `Weekend ${n}` : `${slot.label} ${n}`;
    used.add(label);
    if (label !== slot.label) names.set(slot, label);
  }
  return slots.map((s) => (names.has(s) ? { ...s, label: names.get(s)! } : s));
}

/** The other slots with a trip on any of the days `slot` covers. Only for
 * warning the student: nothing is blocked or removed. */
export function sharedDaysWarning(slot: Slot, slots: Slot[], placements: Placements, semester: SemesterConfig): string | null {
  const days = slotRange(slot, semester);
  const others = slots.filter(
    (s) => s.id !== slot.id && !!placements[s.id]?.stops.length && rangesOverlap(days, slotRange(s, semester))
  );
  if (!others.length) return null;
  const names = others.map((s) => {
    const trips = placements[s.id].stops.map((stop) => TRIP_NAME.get(stop.tripId) ?? "a trip");
    return `${trips.join(" and ")} (${s.label}, ${s.date})`;
  });
  return `Shares days with ${names.join(" and ")}.`;
}

/** The plan's calendar for `semester`. Only `lost` trips and `lostNotes` are dropped, so ask the
 * student first (semesterWarning); `keepLost` keeps those too, for when nobody
 * can be asked. */
export function changeSemester(plan: CalendarPlan, semester: SemesterConfig, keepLost = false): CalendarChange {
  const hasTrip = (s: Slot) => !!plan.placements[s.id]?.stops.length;
  const before = plan.semester ?? semester;
  const sameWindow = !!plan.semester && before.start === semester.start && before.end === semester.end;
  const deletedAutoSlots = sameWindow ? (plan.deletedAutoSlots ?? []) : [];
  const isDeleted = (s: Slot) =>
    deletedAutoSlots.some((d) => d.s[0] === s.s[0] && d.s[1] === s.s[1] && d.e[0] === s.e[0] && d.e[1] === s.e[1]);

  type Dated = { slot: Slot; on: Range };
  const datedId = ({ slot, on }: Dated) => `${slot.kind === "weekend" ? "w" : `${slot.id}_`}${on.start}`;
  const dated = (slot: Slot, sem: SemesterConfig): Dated => ({ slot, on: slotRange(slot, sem) });
  // what the old and new dates produce by themselves, without the student's edits
  const generatedBefore = plan.semester ? generateSlots(plan.semester).map((s) => dated(s, before)) : [];
  const madeBefore = generatedBefore.map((g) => g.slot);
  const generated = generateSlots(semester).map((s) => dated(s, semester));
  const free = new Set(generated.filter((g) => !isDeleted(g.slot)));
  // trips from before plans had their own calendar are in the old fixed one
  const old = plan.slots?.length ? plan.slots : LEGACY_SLOTS.filter(hasTrip);

  const kept: Slot[] = old.filter((s) => isCustomSlot(s.id));
  const lost: Slot[] = [];
  const lostNotes: Slot[] = [];
  const moved: CalendarChange["moved"] = [];
  const ownSlots = old.filter((s) => !isCustomSlot(s.id)).map((s) => dated(s, before));
  const open = new Set(ownSlots);
  const inUse = (g: Dated) => ownSlots.some((o) => sameRange(o.on, g.on));
  /** What the dates produced before the student edited it. An id can outlive the
   * number it was made from, so it's checked last. */
  const madeFrom = (o: Dated) =>
    generatedBefore.find((g) => sameRange(g.on, o.on)) ??
    generatedBefore.find((g) => g.slot.kind === "weekend" && g.slot.label === o.slot.label && !inUse(g)) ??
    generatedBefore.find((g) => datedId(g) === o.slot.id) ??
    generatedBefore.find((g) => g.slot.id === o.slot.id && !inUse(g));
  // a number added to tell two breaks apart isn't the student's wording
  const isRenamed = (o: Dated) => {
    const made = madeFrom(o)?.slot.label;
    return !/^Weekend \d+$/.test(o.slot.label) && made !== o.slot.label && made !== o.slot.label.replace(/ \d+$/, "");
  };

  /** `o` is `g` in the new calendar; `ownDates` if the student set its dates. */
  const claim = (o: Dated, g: Dated, ownDates: boolean) => {
    const renamed = isRenamed(o);
    const { id, note, label } = o.slot;
    kept.push({
      ...(ownDates ? o.slot : g.slot),
      id,
      label: renamed ? label : g.slot.label,
      ...(note !== undefined && { note }),
    });
    if (!ownDates && hasTrip(o.slot) && !sameRange(o.on, g.on)) {
      moved.push({ slot: o.slot, from: o.slot.date, to: g.slot.date });
    }
    open.delete(o);
    free.delete(g);
  };

  // the same dates: the same weekend
  for (const o of [...open]) {
    const g = [...free].find((x) => sameRange(x.on, o.on));
    if (g) claim(o, g, false);
  }
  for (const o of [...open]) {
    const was = madeFrom(o);
    if (o.slot.kind === "weekend") {
      // the student moved its dates a little: still theirs, not offered twice
      const g =
        (sameWindow && was && [...free].find((x) => sameRange(x.on, was.on))) ||
        [...free].find((x) => x.slot.kind === "weekend" && rangesOverlap(x.on, o.on));
      if (g && !(was && sameRange(was.on, o.on))) claim(o, g, true);
    } else {
      // a break whose dates were edited is still that break, unless it's now at
      // another time altogether
      const g = was && [...free].find((x) => x.slot.id === was.slot.id);
      if (g && sameRange(g.on, was.on)) claim(o, g, true);
      else if (g && rangesOverlap(g.on, o.on)) claim(o, g, false);
    }
  }
  // With a leave day, a break takes over the weekends it touches and changing the
  // day shifts every weekend. A trip or note whose days are still in the semester
  // stays exactly as it was.
  const hasLeaveDay = !!(plan.semester?.leaveDay || semester.leaveDay);
  const held: Dated[] = [];
  const heldIds = new Set<string>();
  for (const o of open) {
    const { slot, on } = o;
    const wroteOn = !!slot.note || (!!plan.semester && isRenamed(o));
    const ownDates = !generatedBefore.some((g) => sameRange(g.on, on)) && !(plan.semester && isBeyond(slot, plan.semester, madeBefore));
    const inSemester = on.start >= semester.start && on.end <= semester.end;
    const holds = hasLeaveDay && inSemester && (hasTrip(slot) || wroteOn);
    const stays = holds || generated.some((g) => sameRange(g.on, on)) || (ownDates && (sameWindow || inSemester));
    if (holds && slot.kind === "weekend") held.push(o);
    if (holds) heldIds.add(slot.id);
    // an empty weekend only stays for dates the student chose
    if (!hasTrip(slot) && !wroteOn && !(plan.semester && ownDates && stays)) continue;
    if (!stays) (hasTrip(slot) ? lost : lostNotes).push(slot);
    if (stays || keepLost) kept.push(slot);
  }
  // hand-made weekends always stay, but have no year of their own
  for (const slot of kept) {
    if (!isCustomSlot(slot.id) || !hasTrip(slot)) continue;
    const [from, to] = [before, semester].map((x) => slotRange(slot, x).start.split("-")[0]);
    if (from !== to) moved.push({ slot, from: `${slot.date}, ${from}`, to: `${slot.date}, ${to}` });
  }

  const taken = new Set(old.map((s) => s.id));
  for (const { slot, on } of free) {
    // don't offer the days of a weekend that stayed a second time
    if (slot.kind === "weekend" && held.some((h) => rangesOverlap(h.on, on))) continue;
    // a first calendar keeps the plain ids, so every new plan's look the same
    let id = old.length ? datedId({ slot, on }) : slot.id;
    while (taken.has(id)) id += "_2";
    taken.add(id);
    kept.push({ ...slot, id });
  }

  // A slot kept on its own days can still carry a number the new calendar has
  // given to other days. The kept one keeps its name.
  const slots = uniqueNames(kept.sort(byDate), (s) => heldIds.has(s.id), semester);
  const placements: Placements = {};
  for (const s of slots) if (plan.placements[s.id]) placements[s.id] = plan.placements[s.id];
  return { slots, placements, deletedAutoSlots, lost, lostNotes, moved };
}

const TRIP_NAME = new Map(TRIPS.map((t) => [t.id, t.n]));

/** What to ask before saving new semester dates; null if nothing of theirs is affected. */
export function semesterWarning(plan: CalendarPlan, semester: SemesterConfig): string | null {
  const { lost, lostNotes, moved } = changeSemester(plan, semester);
  if (!lost.length && !lostNotes.length && !moved.length) return null;
  const trips = (s: Slot) => plan.placements[s.id].stops.map((x) => TRIP_NAME.get(x.tripId) ?? "a trip").join(" and ");
  // the year only matters when it's the year that changes
  const year = (s: SemesterConfig | undefined) => s?.start.split("-")[0];
  const inYear = plan.semester && year(plan.semester) !== year(semester) ? `, ${year(plan.semester)}` : "";
  const parts = [];
  if (lost.length) {
    const names = lost.map((s) => `${trips(s)} (${s.label}, ${s.date}${inYear})`).join("; ");
    parts.push(`These trips aren't on a date in the new semester and will be removed: ${names}.`);
  }
  if (lostNotes.length) {
    const names = lostNotes.map((s) => `${s.label} (${s.date}${inYear})${s.note ? `, note "${s.note}"` : ""}`).join("; ");
    const why = lost.length ? "which will be removed too" : "which aren't in the new semester and will be removed";
    parts.push(`You wrote something on these weekends, ${why}: ${names}.`);
  }
  if (moved.length) {
    const names = moved.map((m) => `${trips(m.slot)} (${m.slot.label}, from ${m.from} to ${m.to})`).join("; ");
    parts.push(`These trips will move to new dates: ${names}.`);
  }
  return `${parts.join("\n\n")}\n\nSave anyway?`;
}

export interface CompareRow {
  slot: Slot;
  /** For each plan, its weekends on exactly these dates. */
  ids: string[][];
}

/** The weekends of several plans side by side. Matched by date, since the same
 * weekend can have another id or number in another plan. */
export function weekendRows(plans: Plan[]): CompareRow[] {
  const rows: (CompareRow & { on: Range })[] = [];
  plans.forEach((p, i) => {
    for (const slot of p.slots ?? []) {
      const year = p.semester ?? plans.find((x) => x.semester)?.semester;
      const on = year ? slotRange(slot, year) : { start: slot.s.map(pad).join("-"), end: slot.e.map(pad).join("-") };
      let row = rows.find((r) => sameRange(r.on, on));
      if (!row) rows.push((row = { slot, on, ids: plans.map(() => []) }));
      row.ids[i].push(slot.id);
    }
  });
  return rows.sort((a, b) => a.on.start.localeCompare(b.on.start));
}

