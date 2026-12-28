// Combines two edited copies of one plan (two people, or one person on two
// devices), using the last copy both started from to tell who changed what.
//
// The rule: a change made on only one side is kept, removals included. If both
// sides changed the same thing, trips are both kept; for anything that can only
// have one value, the copy already saved to the account wins and the student
// whose change wasn't kept is told what it was. Never drop one silently.
import { TRIPS } from "@/data/trips";
import type { Slot } from "@/data/slots";
import { rangesOverlap, sameRange, slotRange } from "@/lib/calc/changeSemester";
import type { Placement, Placements, SlotActuals, Stop } from "@/lib/calc/types";
import type { Plan } from "@/lib/store/plan";

/** Everything a student can change in a plan. This is what gets saved and
 * merged, so a new Plan field has to be added here and in mergePlanContent. */
export type PlanContent = Pick<
  Plan,
  | "name"
  | "home"
  | "bag"
  | "budget"
  | "placements"
  | "semester"
  | "slots"
  | "deletedAutoSlots"
  | "useLivePrices"
  | "defaultTravelers"
>;

export const planContent = (p: PlanContent): PlanContent => ({ name: p.name, ...planFields(p) });

/** The same without the name, which has a database column of its own. */
export function planFields(p: Omit<PlanContent, "name">): Omit<PlanContent, "name"> {
  return {
    home: p.home,
    bag: p.bag,
    budget: p.budget,
    placements: p.placements,
    semester: p.semester,
    slots: p.slots,
    deletedAutoSlots: p.deletedAutoSlots,
    useLivePrices: p.useLivePrices,
    defaultTravelers: p.defaultTravelers,
  };
}

/** What this browser knows about the account's copy of a plan. */
export interface KnownCopy {
  /** The account's copy as last read or saved here. */
  base: PlanContent;
  /** A save that was sent but whose answer hasn't arrived (or got lost). */
  sent?: PlanContent;
}

/** Something the student should know about after two copies were combined. */
export interface MergeNotice {
  planId: string;
  text: string;
  /** Their own amount that wasn't kept, in USD. */
  usd?: number;
}
type Notify = (text: string, usd?: number) => void;

const isEmpty = (x: unknown) => x == null || (Array.isArray(x) && !x.length);

/** Same content, whatever the key order (the database reorders keys) and
 * whether an empty field is missing, null or an empty list. */
export function sameContent(a: unknown, b: unknown): boolean {
  if (a === b || (isEmpty(a) && isEmpty(b))) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && a.length !== (b as unknown[]).length) return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => sameContent(x[k], y[k]));
}

/** One piece of the plan in each copy. `base` is undefined where there was
 * nothing before, or where it isn't known what there was. */
interface Copies<T> {
  base?: T;
  sent?: T;
  mine?: T;
  theirs?: T;
}

function each<T, U>(c: Copies<T>, fn: (x: T) => U | undefined): Copies<U> {
  const at = (x: T | undefined) => (x === undefined ? undefined : fn(x));
  return { base: at(c.base), sent: at(c.sent), mine: at(c.mine), theirs: at(c.theirs) };
}

const theirsUnchanged = (c: Copies<unknown>) => sameContent(c.theirs, c.base) || sameContent(c.theirs, c.sent);

/** For a value that can't be combined. */
function pick<T>(c: Copies<T>, conflict: (mine: T | undefined) => void): T | undefined {
  if (sameContent(c.mine, c.theirs) || theirsUnchanged(c)) return c.mine;
  if (!sameContent(c.mine, c.base)) conflict(c.mine);
  return c.theirs;
}

/** For a yes/no: with only two answers, two different changes can't happen. */
function pickFlag<T>(c: Copies<T>, is: (x: T) => boolean | undefined): boolean {
  const at = (x: T | undefined) => x !== undefined && !!is(x);
  return !!pick({ base: at(c.base), sent: at(c.sent), mine: at(c.mine), theirs: at(c.theirs) }, () => {});
}

/** Their order first unless only this side reordered; then whatever is left. */
function mergedKeys(c: Copies<Iterable<string>>): string[] {
  const lists = each(c, (x) => [...x]);
  const [first, second] = theirsUnchanged(lists) ? [lists.mine, lists.theirs] : [lists.theirs, lists.mine];
  return [...new Set([...(first ?? []), ...(second ?? [])])];
}

const TRIP_NAME = new Map(TRIPS.map((t) => [t.id, t.n]));
const tripName = (id: string) => TRIP_NAME.get(id) ?? "a trip";
const slotName = (s: Slot | undefined) => (s ? `${s.label} (${s.date})` : "a weekend");
const changedTwice = (what: string) => `${what} was also changed somewhere else, and that version was kept.`;

// ---------------------------------------------------------------- trips

/** Stops by trip, numbered in case one weekend has the same trip twice. */
function byTrip(stops: Stop[]): Map<string, Stop> {
  const out = new Map<string, Stop>();
  for (const s of stops) {
    let n = 1;
    while (out.has(`${s.tripId}#${n}`)) n++;
    out.set(`${s.tripId}#${n}`, s);
  }
  return out;
}

function mergeStop(c: Copies<Stop>, mine: Stop, theirs: Stop, where: string, notify: Notify): Stop {
  const what = `${tripName(mine.tripId)}, ${where}`;
  const act = each(c, (s) => new Set(s.act));
  const sig = Array.from({ length: Math.max(mine.sig.length, theirs.sig.length) }, (_, i) =>
    !!pick(each(c, (s) => s.sig[i]), () => notify(changedTwice(`The list of foods to try in ${what},`)))
  );
  return {
    ...theirs,
    nights: pick(each(c, (s) => s.nights), (n) => notify(`${changedTwice(`The number of nights for ${what},`)} Yours was ${n}.`)) ?? theirs.nights,
    l: pick(each(c, (s) => s.l), () => notify(changedTwice(`The place to stay for ${what},`))) ?? theirs.l,
    fd: pick(each(c, (s) => s.fd), () => notify(changedTwice(`The food budget for ${what},`))) ?? theirs.fd,
    act: mergedKeys(act).filter((id) => pickFlag(act, (x) => x.has(id))),
    sig,
  };
}

function mergeStops(c: Copies<Stop[]>, where: string, notify: Notify): Stop[] {
  const maps = each(c, byTrip);
  const stops: Stop[] = [];
  const added = { mine: [] as string[], theirs: [] as string[] };
  for (const key of mergedKeys(each(maps, (m) => m.keys()))) {
    const s = each(maps, (m) => m.get(key));
    if (s.mine && s.theirs) {
      stops.push(mergeStop(s, s.mine, s.theirs, where, notify));
      continue;
    }
    const kept = pick(s, (mine) =>
      mine
        ? notify(`${tripName(mine.tripId)} was removed from ${where} somewhere else, so your changes to it weren't kept.`)
        : notify(`You removed ${tripName(s.theirs!.tripId)} from ${where}, but it was changed somewhere else, so it was kept.`)
    );
    if (!kept) continue;
    stops.push(kept);
    if (!s.base && !s.sent) added[s.mine ? "mine" : "theirs"].push(tripName(kept.tripId));
  }
  if (added.mine.length && added.theirs.length) {
    notify(
      `You added ${added.mine.join(" and ")} to ${where}, and ${added.theirs.join(" and ")} was added there somewhere else. Both were kept.`
    );
  }
  return stops;
}

const PAID: [keyof SlotActuals, string][] = [
  ["tr", "travel"],
  ["lo", "lodging"],
  ["fo", "food"],
  ["ac", "activities"],
];

function mergePlacement(c: Copies<Placement>, where: string, notify: Notify): Placement | undefined {
  if (sameContent(c.mine, c.theirs) || theirsUnchanged(c)) return c.mine;
  if (sameContent(c.mine, c.base)) return c.theirs;
  const stops = mergeStops(each(c, (p) => p.stops), where, notify);
  if (!stops.length) return undefined;

  const actual: SlotActuals = {};
  for (const [key, label] of PAID) {
    const amount = pick(each(c, (p) => p.actual?.[key] ?? undefined), (mine) =>
      notify(changedTwice(`What you paid for ${label}, ${where},`), mine)
    );
    if (amount !== undefined) actual[key] = amount;
  }
  const travelers = pick(each(c, (p) => p.travelers), (n) =>
    notify(`${changedTwice(`The number of travelers for ${where}`)}${n ? ` Yours was ${n}.` : ""}`)
  );
  return { stops, ...(Object.keys(actual).length && { actual }), ...(travelers !== undefined && { travelers }) };
}

// ------------------------------------------------------------- calendar

const isCustom = (id: string) => id.startsWith("custom_");
const dates = (x: Pick<Slot, "s" | "e">) => [...x.s, ...x.e].join("_");

/** With different semesters the same id can mean other dates (older versions of
 * the app renumbered weekends). Gives `plan`'s weekends the ids the same DATES
 * have in `target`, so a trip is never moved to a different weekend. `extra`
 * collects the weekends `target` doesn't have, with their dates. */
function onCalendarOf(plan: PlanContent, target: PlanContent, extra: Map<string, string>): PlanContent {
  if (sameContent(plan.semester, target.semester)) return plan;
  const rangeIn = (s: Slot, p: PlanContent) => {
    const semester = p.semester ?? plan.semester ?? target.semester;
    return semester ? slotRange(s, semester) : { start: dates(s), end: "" };
  };
  const auto = (target.slots ?? []).filter((s) => !isCustom(s.id)).map((s) => ({ id: s.id, on: rangeIn(s, target) }));
  const taken = new Set<string>();
  const slots: Slot[] = [];
  const placements: Placements = {};
  for (const slot of plan.slots ?? []) {
    let id = slot.id;
    if (!isCustom(id)) {
      const on = rangeIn(slot, plan);
      const match =
        auto.find((t) => sameRange(t.on, on)) ??
        // a weekend or break whose dates were edited is still the same one
        auto.find((t) => t.id === id && rangesOverlap(t.on, on));
      if (match && !taken.has(match.id)) id = match.id;
      else {
        // its own id if that's free: votes and comments are stored by it
        const mine = `${on.start}_${on.end}`;
        if (taken.has(id) || auto.some((t) => t.id === id) || (extra.get(id) ?? mine) !== mine) id = `custom_kept_${dates(slot)}`;
        if (taken.has(id)) id += `_${slot.id}`;
        extra.set(id, mine);
      }
    }
    taken.add(id);
    slots.push({ ...slot, id });
    if (plan.placements[slot.id]) placements[id] = plan.placements[slot.id];
  }
  return { ...plan, slots, placements };
}

function mergeSlot(c: Copies<Slot>, mine: Slot, theirs: Slot, notify: Notify): Slot {
  const name = slotName(theirs);
  const when = pick(each(c, (s) => ({ s: s.s, e: s.e })), () => notify(`${changedTwice(`When ${theirs.label} is`)} Yours was ${mine.date}.`));
  const note = pick(each(c, (s) => s.note), (n) => notify(`${changedTwice(`The note on ${name}`)}${n ? ` Yours was "${n}".` : ""}`));
  return {
    ...theirs,
    ...(when && !sameContent(when, { s: theirs.s, e: theirs.e }) && { ...when, date: mine.date }),
    label: pick(each(c, (s) => s.label), (l) => notify(`${changedTwice(`The name of ${name}`)} Yours was "${l}".`)) ?? theirs.label,
    note,
  };
}

const byDate = (a: Slot, b: Slot) => a.s[0] - b.s[0] || a.s[1] - b.s[1];

/** `base` undefined means nobody knows what the two copies started from: then
 * anything found in only one of them is kept. */
export function mergePlanContent(
  mine: PlanContent,
  theirs: PlanContent,
  known: { base?: PlanContent; sent?: PlanContent },
  notify: Notify
): PlanContent {
  const raw: Copies<PlanContent> = { mine, theirs, base: known.base, sent: known.sent ?? known.base };
  if (sameContent(mine, theirs) || (raw.base && theirsUnchanged(raw))) return mine;
  if (raw.base && sameContent(mine, raw.base)) return theirs;

  const semester = pick(each(raw, (p) => p.semester), (s) =>
    notify(`${changedTwice("The semester")}${s ? ` Yours was ${s.start} to ${s.end}.` : ""}`)
  );
  const extra = new Map<string, string>();
  const calendar = sameContent(semester, theirs.semester) ? theirs : mine;
  const c = each(raw, (p) => onCalendarOf(p, calendar, extra));

  const slotsById = each(c, (p) => new Map((p.slots ?? []).map((s) => [s.id, s])));
  const slotIds = mergedKeys(each(slotsById, (m) => m.keys()));
  const slotIn = (id: string) => slotsById.theirs?.get(id) ?? slotsById.mine?.get(id);

  const placements: Placements = {};
  for (const id of mergedKeys(each(c, (p) => Object.keys(p.placements)))) {
    const p = mergePlacement(each(c, (x) => x.placements[id]), slotName(slotIn(id)), notify);
    if (!p) continue;
    placements[id] = p;
    // a break whose dates one side edited takes the other side's trip along
    const other = calendar === theirs ? c.mine : c.theirs;
    const [now, was] = [calendar, other].map((x) => x?.slots?.find((s) => s.id === id));
    if (now && was && other !== calendar && dates(now) !== dates(was) && !sameContent(other?.placements[id], c.base?.placements[id])) {
      notify(`${now.label} was changed from ${was.date} to ${now.date}, and the trip in it moved along. Check your bookings.`);
    }
  }

  const slots: Slot[] = [];
  const restored = new Set<string>();
  for (const id of slotIds) {
    const s = each(slotsById, (m) => m.get(id));
    if (s.mine && s.theirs) {
      slots.push(mergeSlot(s, s.mine, s.theirs, notify));
      continue;
    }
    const either = (s.mine ?? s.theirs)!;
    const hasTrip = !!placements[id]?.stops.length;
    // a weekend outside the semester's dates only stays if there's a trip in it
    if (extra.has(id) && !hasTrip) continue;
    const kept = pick(s, (m) => {
      if (m && hasTrip) return; // put back below
      if (m) notify(`${slotName(m)} was deleted somewhere else, so your changes to it weren't kept.${m.note ? ` Your note was "${m.note}".` : ""}`);
      else notify(`You deleted ${slotName(either)}, but it was changed somewhere else, so it was kept.`);
    });
    if (kept) slots.push(kept);
    else if (hasTrip) {
      // never leave a trip on a weekend nobody can see
      slots.push(either);
      restored.add(dates(either));
      notify(`${slotName(either)} was taken off the calendar in one place but has a trip from another, so it was kept.`);
    }
  }
  const inOrder = [theirs, mine].some((p) => {
    const order = (p.slots ?? []).map((s) => s.id).filter((id) => slots.some((s) => s.id === id));
    return sameContent(order, slots.map((s) => s.id));
  });
  if (!inOrder) slots.sort(byDate);

  const deletedByDate = each(c, (p) => new Map((p.deletedAutoSlots ?? []).map((d) => [dates(d), d])));
  const deletedKeys = each(deletedByDate, (m) => new Set(m.keys()));
  const deletedAutoSlots = mergedKeys(deletedKeys)
    .filter((k) => pickFlag(deletedKeys, (x) => x.has(k)) && !restored.has(k))
    .map((k) => (deletedByDate.theirs?.get(k) ?? deletedByDate.mine?.get(k))!);

  const live = pickFlag(c, (p) => p.useLivePrices);
  const travelers = pick(each(c, (p) => p.defaultTravelers ?? 1), (n) => notify(`${changedTwice("The number of travelers")} Yours was ${n}.`));
  return {
    name: pick(each(c, (p) => p.name), (n) => notify(`${changedTwice("The plan's name")} Yours was "${n}".`)) ?? theirs.name,
    home: pick(each(c, (p) => p.home), (h) => notify(`${changedTwice("The home city")}${h ? ` Yours was ${h}.` : ""}`)) ?? theirs.home,
    bag: pick(each(c, (p) => p.bag), (b) =>
      notify(`${changedTwice("The bag choice")} Yours was ${b === "none" ? "no bag" : b === "checked" ? "a checked bag" : "a cabin bag"}.`)
    ) ?? theirs.bag,
    budget: pick(each(c, (p) => p.budget ?? undefined), (b) => notify(changedTwice("The budget"), b)) ?? null,
    placements,
    semester,
    slots,
    deletedAutoSlots,
    // "never set" and the default mean the same: don't save a plan just for that
    useLivePrices: live === !!theirs.useLivePrices ? theirs.useLivePrices : live,
    defaultTravelers: travelers === (theirs.defaultTravelers ?? 1) ? theirs.defaultTravelers : travelers,
  };
}

/** Brings the account's copy of a plan into the one in this browser. `unsaved`
 * means the browser knows it has an edit that never reached the account. */
export function mergeServerCopy(
  local: Plan,
  server: Plan,
  known: KnownCopy | undefined,
  unsaved: boolean
): { plan: Plan; notices: MergeNotice[] } {
  let from: { base?: PlanContent; sent?: PlanContent } = known ?? {};
  if (!known) {
    // Saved by a version that didn't remember the account's copy. If nobody has
    // saved since this browser last did, the account's copy is what we started from.
    if ((local.lastEditedAt ?? null) === (server.lastEditedAt ?? null)) from = { base: planContent(server) };
    else if (local.updated <= server.updated && !unsaved) return { plan: server, notices: [] };
  }
  const notices: MergeNotice[] = [];
  const merged = mergePlanContent(planContent(local), planContent(server), from, (text, usd) =>
    notices.push({ planId: local.id, text, ...(usd !== undefined && { usd }) })
  );
  if (sameContent(merged, planContent(server))) return { plan: server, notices };
  // Newer than both, so browsers on an older version of the app (newest copy
  // wins) take the combined one.
  const bump = sameContent(merged, planContent(local)) ? 0 : 1;
  return { plan: { ...server, ...merged, updated: Math.max(local.updated + bump, server.updated + 1) }, notices };
}
