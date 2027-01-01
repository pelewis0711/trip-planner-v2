// Direct port of v1's slot-span and per-stop date allocation
// (reference-v1-app.html:1117-1148). Dates assume departure on slot start.
import type { Slot } from "@/data/slots";
import type { Stop } from "./types";
import type { SemesterConfig } from "./semester";

/** Whether a slot ends in the year after it starts (a break over New Year). */
export function crossesNewYear(slot: Pick<Slot, "s" | "e">): boolean {
  return slot.s[0] - slot.e[0] > 6;
}

/** The year of a slot's first day: the one that puts it inside the semester,
 * or nearest to it. 2027 without a semester. */
export function slotYear(slot: Pick<Slot, "s">, semester?: SemesterConfig): number {
  if (!semester) return 2027;
  const from = Date.parse(semester.start);
  const to = Date.parse(semester.end);
  const first = Number(semester.start.split("-")[0]);
  const distance = (y: number) => {
    const t = Date.UTC(y, slot.s[0] - 1, slot.s[1]);
    return Math.max(0, from - t, t - to);
  };
  return [first, first + 1, first - 1].reduce((best, y) => (distance(y) < distance(best) ? y : best));
}

export const MO_SHORT: Record<number, string> = {
  1: "Jan", 2: "Feb", 3: "Mar", 4: "Apr", 5: "May", 6: "Jun",
  7: "Jul", 8: "Aug", 9: "Sep", 10: "Oct", 11: "Nov", 12: "Dec",
};

// A Slot has no year, so any fixed one measures the span -- except that a
// break over New Year ends in the following one. Only a wrap of more than half
// a year counts, so a mistyped end date just before the start doesn't become
// a year-long break.
export function slotSpanDays(s: Slot): number {
  const a = new Date(2027, s.s[0] - 1, s.s[1]);
  const b = new Date(s.s[0] - s.e[0] > 6 ? 2028 : 2027, s.e[0] - 1, s.e[1]);
  return Math.round((b.getTime() - a.getTime()) / 86400000) + 1;
}

/** Nights still free in a slot: a three-day weekend holds two. */
export function nightsLeft(slot: Slot, stops: Stop[]): number {
  const used = stops.reduce((n, st) => n + (st.nights || 0), 0);
  return Math.max(0, slotSpanDays(slot) - 1 - used);
}

/** "Fri, Mar 5": a travel or stay date with its weekday. */
export function niceDay(d: Date): string {
  return `${d.toLocaleDateString("en-US", { weekday: "short" })}, ${nice(d)}`;
}

export interface StopDates {
  in: Date;
  out: Date;
}

// `year` matters here -- these dates flow into real booking links (Google
// Flights, lodging check-in/out), so pass the plan's actual semester year
// for custom semesters. Defaults to 2027 (AAU Spring 2027, the only year
// plans without a custom `semester` ever need).
export function stopDates(slot: Slot, stops: Stop[], year = 2027): StopDates[] {
  let cur = new Date(year, slot.s[0] - 1, slot.s[1]);
  return stops.map((st) => {
    const inD = new Date(cur);
    const outD = new Date(cur);
    outD.setDate(outD.getDate() + Math.max(0, st.nights || 0));
    cur = new Date(outD);
    return { in: inD, out: outD };
  });
}

// Which date a leg "happens on", for dated booking links (reference-v1-app.html:1596).
// Out-leg -> first stop's check-in. Back-leg -> last stop's check-out.
// Inter-leg -> that stop's check-in.
export function legDateFor(sd: StopDates[], nStops: number, legCount: number, i: number): Date | null {
  if (!sd.length) return null;
  if (i === 0) return sd[0].in;
  if (i === legCount - 1) return sd[nStops - 1].out;
  return sd[Math.min(i, nStops - 1)].in;
}

export const iso = (d: Date) =>
  d.getFullYear() +
  "-" +
  String(d.getMonth() + 1).padStart(2, "0") +
  "-" +
  String(d.getDate()).padStart(2, "0");

export const nice = (d: Date) =>
  `${MO_SHORT[d.getMonth() + 1]} ${d.getDate()}, ${d.getFullYear()}`;
