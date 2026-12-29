// Per-plan semester config -- every plan's slots are generated from its own
// start/end + custom breaks (generateSlots below) and then stored directly
// on Plan.slots, fully editable afterward from the Calendar page. There is
// no more hardcoded, single-semester fallback (see CLAUDE.md for the
// migration that moved existing plans onto this system without losing any
// placed trips).
import type { Slot, SlotKind } from "@/data/slots";
import type { Plan } from "@/lib/store/plan";
import { postFinalsBreak, type Term } from "./onboarding";

export interface CustomBreak {
  id: string;
  label: string;
  start: string; // ISO yyyy-mm-dd
  end: string; // ISO yyyy-mm-dd, inclusive
  kind: Exclude<SlotKind, "weekend">;
}

export interface SemesterConfig {
  start: string; // ISO yyyy-mm-dd
  end: string; // ISO yyyy-mm-dd
  breaks: CustomBreak[];
  /** The day a weekend starts. Plans made before this was asked have none,
   * and keep their Saturday to Sunday weekends exactly as they were. */
  leaveDay?: LeaveDay;
}

export type LeaveDay = "thu" | "fri" | "sat";

export const DEFAULT_LEAVE_DAY: LeaveDay = "fri";

const DAYS_BEFORE_SATURDAY: Record<LeaveDay, number> = { thu: 2, fri: 1, sat: 0 };

export function isLeaveDay(v: unknown): v is LeaveDay {
  return v === "thu" || v === "fri" || v === "sat";
}

// AAU Spring 2027 dates -- still a real, generatable semester like any
// other (used by the "customize semester" panel's reset button, and by the
// one-time migration that moves a pre-existing plan onto explicit slots).
export const DEFAULT_SEMESTER: SemesterConfig = {
  start: "2027-01-24",
  end: "2027-05-24",
  // Phase 25: no automatic St. Patrick's midweek window anymore -- a
  // student who wants one adds it as a break themselves.
  breaks: [
    { id: "brk", label: "SPRING BREAK", start: "2027-03-26", end: "2027-04-04", kind: "break" },
    { id: "post", label: "POST-FINALS", start: "2027-05-15", end: "2027-05-24", kind: "post" },
  ],
};

// Phase 25: cleanup for the St. Patrick's window that used to be added
// automatically (DEFAULT_SEMESTER, and the old AAU onboarding defaults), so
// it stops showing up in plans, in new plans seeded from saved settings, and
// in exports. Only ever removes an EMPTY window -- one with a trip placed in
// it is left exactly as it is (warnings never delete user choices).
const ST_PATRICKS = /^st\.?\s*patrick/i;

export function isAutoStPatricksBreak(b: CustomBreak): boolean {
  return b.kind === "special" && (b.id === "sp" || ST_PATRICKS.test(b.label));
}

function isAutoStPatricksSlot(s: Slot): boolean {
  return s.kind === "special" && s.id.startsWith("cb_") && (s.id === "cb_sp" || ST_PATRICKS.test(s.label));
}

export function withoutStPatricks(semester: SemesterConfig): SemesterConfig;
export function withoutStPatricks(semester: SemesterConfig | undefined): SemesterConfig | undefined;
export function withoutStPatricks(semester: SemesterConfig | undefined): SemesterConfig | undefined {
  if (!semester || !semester.breaks.some(isAutoStPatricksBreak)) return semester;
  return { ...semester, breaks: semester.breaks.filter((b) => !isAutoStPatricksBreak(b)) };
}

export function slotsWithoutStPatricks(slots: Slot[]): Slot[] {
  return slots.some(isAutoStPatricksSlot) ? slots.filter((s) => !isAutoStPatricksSlot(s)) : slots;
}

/** Returns the same object when there's nothing to remove, so callers can
 * cheaply tell whether anything changed. */
export function planWithoutStPatricks(plan: Plan): Plan {
  const hasTrips = (slotId: string) => (plan.placements[slotId]?.stops.length ?? 0) > 0;
  const dropBreakIds = new Set(
    (plan.semester?.breaks ?? []).filter((b) => isAutoStPatricksBreak(b) && !hasTrips(`cb_${b.id}`)).map((b) => b.id)
  );
  const dropSlotIds = new Set(
    (plan.slots ?? [])
      .filter((s) => !hasTrips(s.id) && ((s.id.startsWith("cb_") && dropBreakIds.has(s.id.slice(3))) || isAutoStPatricksSlot(s)))
      .map((s) => s.id)
  );
  if (dropBreakIds.size === 0 && dropSlotIds.size === 0) return plan;

  const placements = { ...plan.placements };
  dropSlotIds.forEach((id) => delete placements[id]);
  return {
    ...plan,
    semester: plan.semester && { ...plan.semester, breaks: plan.semester.breaks.filter((b) => !dropBreakIds.has(b.id)) },
    slots: plan.slots?.filter((s) => !dropSlotIds.has(s.id)),
    placements,
  };
}

// exported for reuse by the Calendar page's slot-date-editing UI
export const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS = MONTH_ABBR;

function parseISO(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Whether text is a date a date field can give. While a year is being typed, or
 * mistyped, that includes years like 0202 and 20270. */
export function isCalendarDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4,6}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v)) return false;
  return !Number.isNaN(parseISO(v).getTime());
}

/** Five years. Weekends are laid out one by one, so a mistyped year would
 * otherwise make thousands and freeze the page. */
const MAX_WEEKS = 260;

function fmtRange(a: Date, b: Date): string {
  const left = `${MONTHS[a.getMonth()]} ${a.getDate()}`;
  const right = a.getMonth() === b.getMonth() ? `${b.getDate()}` : `${MONTHS[b.getMonth()]} ${b.getDate()}`;
  return `${left}–${right}`;
}

// [month, day] version of fmtRange, for UI code editing a Slot's raw s/e
// tuples directly (a Slot has no year, so there's no Date to format from).
export function fmtMonthDay(a: [number, number], b: [number, number]): string {
  const left = `${MONTH_ABBR[a[0] - 1]} ${a[1]}`;
  const right = a[0] === b[0] ? `${b[1]}` : `${MONTH_ABBR[b[0] - 1]} ${b[1]}`;
  return `${left}–${right}`;
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

function sameDay(a: Date, b: Date): boolean {
  return a.getTime() === b.getTime();
}

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/** Weekend slots (each ending on a Sunday in range) plus one slot per custom
 * break, all sorted chronologically. Always guarantees a post-term slot even if
 * the caller's breaks don't include one -- computed the same way (last ~9 days
 * ending on config.end) so nothing calling this directly can forget it; a caller
 * that already supplies one (e.g. the onboarding wizard, so it shows as an
 * editable row in the dates form) just has its own used instead of a duplicate.
 * With no leaveDay, weekends are Sat–Sun and one touching a break is skipped.
 * With one, a break takes over the free days of any weekend it touches, so none
 * drop off the calendar. Assumes the semester doesn't cross a Dec 31 -> Jan 1
 * boundary (fine for a single study-abroad term). */
export function generateSlots(config: SemesterConfig): Slot[] {
  if (!isCalendarDate(config.start) || !isCalendarDate(config.end)) return [];
  const start = parseISO(config.start);
  const end = parseISO(config.end);
  const leaveDay = isLeaveDay(config.leaveDay) ? config.leaveDay : undefined;
  const breaks = config.breaks.some((b) => b.kind === "post")
    ? config.breaks
    : [...config.breaks, postFinalsBreak(config.end)];
  // s/e are the dates the student gave; from/to also count absorbed days.
  const breakRanges = breaks.map((b) => {
    const s = parseISO(b.start);
    const e = parseISO(b.end);
    return { ...b, s, e, from: s, to: e };
  });
  const inABreak = (day: Date) => breakRanges.some((b) => overlaps(day, day, b.s, b.e));

  const weekends: { slot: Slot; sortDate: Date }[] = [];
  const cursor = new Date(start);
  while (cursor.getDay() !== 6) cursor.setDate(cursor.getDate() + 1);

  let weekendNum = 1;
  for (let week = 0; week < MAX_WEEKS && cursor <= end; week++) {
    const sun = addDays(cursor, 1);
    let first = addDays(cursor, leaveDay ? -DAYS_BEFORE_SATURDAY[leaveDay] : 0);
    if (first < start) first = new Date(start);
    cursor.setDate(cursor.getDate() + 7);
    if (sun > end) continue;

    if (breakRanges.some((b) => overlaps(first, sun, b.s, b.e))) {
      if (!leaveDay) continue;
      const free: Date[] = [];
      for (let day = first; day <= sun; day = addDays(day, 1)) if (!inABreak(day)) free.push(day);
      // Days after a break join its end; the rest join the start of the next.
      const before = free.filter((day) => {
        const b = breakRanges.find((r) => sameDay(addDays(r.to, 1), day));
        if (b) b.to = day;
        return !b;
      });
      for (const day of before.reverse()) {
        const b = breakRanges.find((r) => sameDay(addDays(r.from, -1), day));
        if (b) b.from = day;
      }
      continue;
    }

    weekends.push({
      slot: {
        id: `w${weekendNum}`,
        label: `Weekend ${weekendNum}`,
        date: fmtRange(first, sun),
        s: [first.getMonth() + 1, first.getDate()],
        e: [sun.getMonth() + 1, sun.getDate()],
        kind: "weekend",
      },
      sortDate: first,
    });
    weekendNum++;
  }

  const dated = breakRanges.map((b) => ({
    slot: {
      id: `cb_${b.id}`,
      label: b.label,
      date: fmtRange(b.from, b.to),
      s: [b.from.getMonth() + 1, b.from.getDate()] as [number, number],
      e: [b.to.getMonth() + 1, b.to.getDate()] as [number, number],
      kind: b.kind,
    } as Slot,
    sortDate: b.from,
  }));

  return [...dated, ...weekends].sort((a, b) => a.sortDate.getTime() - b.sortDate.getTime()).map((x) => x.slot);
}

/** For a semester too long to lay out in full: whether a weekend is one that an
 * older version of the app, which had no limit, made past where `generated` stops. */
export function isBeyond(slot: Slot, semester: SemesterConfig, generated: Slot[]): boolean {
  const weeks = (parseISO(semester.end).getTime() - parseISO(semester.start).getTime()) / (7 * 86400000);
  const n = /^Weekend (\d+)$/.exec(slot.label)?.[1];
  return weeks > MAX_WEEKS && !!n && Number(n) > generated.filter((g) => g.kind === "weekend").length;
}

export function getSlotsForPlan(plan: Plan): Slot[] {
  return plan.slots ?? [];
}

/** The term these dates are for, as onboarding and Settings name it. */
export function termOf(semester: SemesterConfig | undefined): Term {
  const season = describeTerm(semester)?.season;
  return season === "Fall" ? "fall" : season === "Winter" ? "winter" : "spring";
}

export type Season = "Winter" | "Spring" | "Summer" | "Fall";

/** A plain-English "Spring 2027"-style label, generated from a plan's own
 * semester dates instead of hardcoded -- null for an unconfigured plan
 * (no semester at all), which callers should treat as "don't show a term". */
export function describeTerm(semester: SemesterConfig | undefined): { season: Season; year: number } | null {
  if (!semester) return null;
  const [y, m] = semester.start.split("-").map(Number);
  const days = (parseISO(semester.end).getTime() - parseISO(semester.start).getTime()) / 86400000;
  // Spring and Winter terms both start in January (smartDefaultSemester:
  // winter is a short ~3-week Jan window, spring is the full ~4-month Jan-
  // May term) -- duration is what actually tells them apart, not the start
  // month alone. Fall starts late Aug; "Summer" only comes up for an odd
  // manually-entered mid-year date, since this app has no summer-term
  // concept of its own.
  const season: Season = days < 45 ? "Winter" : m <= 5 ? "Spring" : m <= 7 ? "Summer" : "Fall";
  return { season, year: y };
}
