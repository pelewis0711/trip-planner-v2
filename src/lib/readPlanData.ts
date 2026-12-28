// Plans are stored as free-form JSON, and anyone who can edit a shared plan can
// save to it. This makes a plan's data safe to use before the app relies on it.
//
// Anything the app's own screens, imports or older versions could have saved
// has to come through. A refused plan can't be saved over, so refusing one a
// student made would leave them unable to correct it.
import { fmtMonthDay, isCalendarDate } from "@/lib/calc/semester";
import type { PlanRow } from "@/lib/supabase/sharing";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** For parts holding a student's trips and weekends: missing is fine, but if
 * it's something else entirely, guessing could throw away what they entered. */
class Unreadable extends Error {}
const missing = (v: unknown) => v === undefined || v === null;
function list(v: unknown, what: string): unknown[] {
  if (missing(v)) return [];
  if (Array.isArray(v)) return v;
  throw new Unreadable(what);
}
function object(v: unknown, what: string): Json {
  if (missing(v)) return {};
  if (isObject(v)) return v;
  throw new Unreadable(what);
}
function id(v: unknown, what: string): string {
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  throw new Unreadable(what);
}

// Single settings: anything that isn't one counts as not set.
const text = <T>(v: unknown, otherwise: T) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : otherwise);
function number<T>(v: unknown, otherwise: T, min = -Infinity, max = Infinity): number | T {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : otherwise;
}

/** Far enough ahead for any device's clock, and near enough to count up from
 * and to write as a date. */
const LATEST = Date.UTC(2100, 0, 1);
/** When a plan was created or edited, for saving, comparing and sorting. */
export const planTime = (v: unknown): number => number(v, 0, 0, LATEST);

/** `updated` for a new edit. Always different from the one before, or an edit
 * in the same millisecond as a save would look saved; and later, unless the one
 * before can't be counted on from. */
export function nextEditTime(before: number): number {
  const next = Math.max(Date.now(), before < 2 * LATEST ? before + 1 : 0);
  return next === before ? next + 1 : next;
}

function readStop(v: unknown) {
  const s = object(v, "trip");
  return {
    ...s,
    tripId: id(s.tripId, "trip id"),
    nights: number(s.nights, 0, 0, 366),
    act: list(s.act, "activities"),
    sig: list(s.sig, "foods"),
    // which of the four places to stay and three food budgets
    l: Math.trunc(number(s.l, 0, 0, 3)),
    fd: Math.trunc(number(s.fd, 0, 0, 2)),
  };
}

const travelers = (v: unknown) => {
  const n = number(v, undefined, 1, 1000);
  return n && Math.round(n);
};

function readPlacements(v: unknown) {
  const out: Json = {};
  for (const [slotId, raw] of Object.entries(object(v, "trips"))) {
    if (missing(raw) || slotId === "__proto__") continue; // no trip there
    const p = object(raw, "weekend");
    const placement: Json = { ...p, stops: list(p.stops, "stops").filter((s) => !missing(s)).map(readStop) };
    if (isObject(p.actual)) placement.actual = Object.fromEntries(Object.entries(p.actual).map(([k, x]) => [k, number(x, null)]));
    else delete placement.actual;
    if (missing(travelers(p.travelers))) delete placement.travelers;
    else placement.travelers = travelers(p.travelers);
    out[slotId] = placement;
  }
  return out;
}

/** Month and day. One that can't exist (a date field once gave "month 0") is
 * moved to the nearest that can. */
function day(v: unknown): [number, number] {
  if (!Array.isArray(v)) throw new Unreadable("dates");
  return [Math.trunc(number(v[0], 1, 1, 12)), Math.trunc(number(v[1], 1, 1, 31))];
}

function readSlot(v: unknown) {
  const s = object(v, "weekend");
  const [from, to] = [day(s.s), day(s.e)];
  const moved = [...from, ...to].some((n, i) => n !== [s.s, s.e].flat()[i]);
  const date = moved ? fmtMonthDay(from, to) : text(s.date, fmtMonthDay(from, to));
  const slot: Json = { ...s, id: id(s.id, "weekend id"), label: text(s.label, date), kind: text(s.kind, "special"), date, s: from, e: to };
  if (typeof text(s.note, null) !== "string") delete slot.note;
  return slot;
}

/** No semester if its first or last day isn't a date: the weekends are stored
 * separately, and the student can choose the dates again. */
function readSemester(v: unknown) {
  if (!isObject(v) || !isCalendarDate(v.start) || !isCalendarDate(v.end)) return undefined;
  const breaks = (Array.isArray(v.breaks) ? v.breaks : [])
    .filter((b): b is Json => isObject(b) && isCalendarDate(b.start) && isCalendarDate(b.end))
    .map((b, i) => ({ ...b, id: text(b.id, `break${i}`), label: text(b.label, "Break"), kind: text(b.kind, "break") }));
  return { ...v, breaks };
}

/** A saved plan's data, with missing parts filled in (older versions of the app
 * left some out) and impossible values made possible. Throws only if the trips
 * or weekends can't be understood: then the plan must be left as it is, here
 * and in the account. */
export function readPlanData(raw: unknown): PlanRow["data"] {
  const d = object(raw, "plan");
  return {
    ...d,
    home: text(d.home, ""),
    bag: text(d.bag, "cabin"),
    budget: number(d.budget, null),
    placements: readPlacements(d.placements),
    created: planTime(d.created),
    updated: planTime(d.updated),
    semester: readSemester(d.semester),
    // missing isn't the same as empty: rowToPlan generates them
    slots: missing(d.slots) ? undefined : list(d.slots, "weekends").map(readSlot),
    deletedAutoSlots: (Array.isArray(d.deletedAutoSlots) ? d.deletedAutoSlots : [])
      .filter((x): x is Json => isObject(x) && Array.isArray(x.s) && Array.isArray(x.e))
      .map((x) => ({ ...x, s: day(x.s), e: day(x.e) })),
    useLivePrices: missing(d.useLivePrices) ? undefined : d.useLivePrices === true,
    defaultTravelers: travelers(d.defaultTravelers),
  } as PlanRow["data"];
}
