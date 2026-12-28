// Plans are stored as free-form JSON, and anyone who can edit a shared plan can
// save to it. This checks a plan's shape before the app relies on it.
import { fmtMonthDay } from "@/lib/calc/semester";
import type { PlanRow } from "@/lib/supabase/sharing";

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isText = (v: unknown): v is string => typeof v === "string";
const isDay = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(isNumber) && v[0] >= 1 && v[0] <= 12 && v[1] >= 1 && v[1] <= 31;

class Unreadable extends Error {}

/** The value if it's fine, `missing` if there is none. Anything else means the
 * plan can't be read: guessing could throw away something a student entered. */
function read<T>(v: unknown, ok: (v: unknown) => v is T, missing: T | undefined, what: string): T {
  if (v === undefined || v === null) {
    if (missing !== undefined) return missing;
  } else if (ok(v)) return v;
  throw new Unreadable(what);
}
const list = (v: unknown, what: string) => read(v, (x): x is unknown[] => Array.isArray(x), [], what);
const object = (v: unknown, what: string) => read(v, isObject, undefined, what);

function readStop(v: unknown) {
  const s = object(v, "trip");
  return {
    ...s,
    tripId: read(s.tripId, isText, undefined, "trip id"),
    nights: read(s.nights, isNumber, 0, "nights"),
    act: list(s.act, "activities"),
    sig: list(s.sig, "foods"),
    l: read(s.l, isNumber, 0, "lodging"),
    fd: read(s.fd, isNumber, 0, "food"),
  };
}

function readPlacements(v: unknown) {
  const out: Json = {};
  for (const [id, raw] of Object.entries(read(v, isObject, {}, "trips"))) {
    if (raw === null || raw === undefined) continue; // no trip there
    if (id === "__proto__") throw new Unreadable("weekend id");
    const p = object(raw, "weekend");
    const actual = read(p.actual, isObject, {}, "amounts paid");
    for (const amount of Object.values(actual)) read(amount, isNumber, 0, "amount paid");
    if (p.travelers != null) read(p.travelers, isNumber, undefined, "travelers");
    out[id] = { ...p, stops: list(p.stops, "stops").map(readStop) };
  }
  return out;
}

function readSlot(v: unknown) {
  const s = object(v, "weekend");
  const [from, to] = [read(s.s, isDay, undefined, "dates"), read(s.e, isDay, undefined, "dates")];
  const date = read(s.date, isText, fmtMonthDay(from, to), "dates");
  if (s.note != null) read(s.note, isText, undefined, "note");
  return {
    ...s,
    id: read(s.id, isText, undefined, "weekend id"),
    label: read(s.label, isText, date, "weekend name"),
    kind: read(s.kind, isText, "special", "weekend kind"),
    date,
  };
}

function readSemester(v: unknown) {
  if (v === undefined || v === null) return undefined;
  const s = object(v, "semester");
  const day = (x: unknown) => {
    const text = read(x, isText, undefined, "semester dates");
    if (Number.isNaN(Date.parse(text))) throw new Unreadable("semester dates");
    return text;
  };
  const [start, end] = [day(s.start), day(s.end)];
  // weekends are generated one by one, so an absurd length would hang the page
  if (Date.parse(end) - Date.parse(start) > 1100 * 86400000) throw new Unreadable("semester length");
  const breaks = list(s.breaks, "breaks").map((x) => {
    const b = object(x, "break");
    return {
      ...b,
      id: read(b.id, isText, undefined, "break"),
      label: read(b.label, isText, "Break", "break"),
      kind: read(b.kind, isText, "break", "break"),
      start: day(b.start),
      end: day(b.end),
    };
  });
  return { ...s, start, end, breaks };
}

/** A saved plan's data with missing parts filled in (older versions of the app
 * left some out). Never drops anything: throws if a part isn't what it should
 * be, and then the plan must be left as it is, here and in the account. */
export function readPlanData(raw: unknown): PlanRow["data"] {
  const d = read(raw, isObject, undefined, "plan");
  if (d.slots != null) list(d.slots, "weekends");
  return {
    ...d,
    home: read(d.home, isText, "", "home"),
    bag: read(d.bag, isText, "cabin", "bag"),
    budget: d.budget == null ? null : read(d.budget, isNumber, undefined, "budget"),
    placements: readPlacements(d.placements),
    created: read(d.created, isNumber, 0, "date created"),
    updated: read(d.updated, isNumber, 0, "date edited"),
    semester: readSemester(d.semester),
    // missing isn't the same as empty: rowToPlan generates them
    slots: d.slots == null ? undefined : list(d.slots, "weekends").map(readSlot),
    deletedAutoSlots: list(d.deletedAutoSlots, "deleted weekends").map((x) => {
      const range = object(x, "deleted weekend");
      return { ...range, s: read(range.s, isDay, undefined, "dates"), e: read(range.e, isDay, undefined, "dates") };
    }),
    defaultTravelers: d.defaultTravelers == null ? undefined : read(d.defaultTravelers, isNumber, undefined, "travelers"),
  } as PlanRow["data"];
}
