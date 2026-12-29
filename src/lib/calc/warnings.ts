// Direct port of v1's feasibility warnings — non-blocking, never delete user
// choices (reference-v1-app.html:1116-1135).
import type { Slot } from "@/data/slots";
import type { Trip } from "@/data/trips";
import type { Stop } from "./types";
import type { PricedLeg } from "./pricing";
import { slotSpanDays, stopDates, MO_SHORT } from "./dates";

export interface Warning {
  lv: "red" | "amber";
  msg: string;
}

/** "Gets you back Monday, Mar 1." when the nights run past the slot's last day. */
export function backLate(slot: Slot, stops: Stop[], year = 2027): string | null {
  const nights = stops.reduce((n, st) => n + (st.nights || 0), 0);
  if (!stops.length || nights <= slotSpanDays(slot) - 1) return null;
  const home = stopDates(slot, stops, year)[stops.length - 1].out;
  return `Gets you back ${home.toLocaleDateString("en-US", { weekday: "long" })}, ${MO_SHORT[home.getMonth() + 1]} ${home.getDate()}.`;
}

/** Said when a trip was added with fewer nights than it usually takes. */
export function cutNotice(name: string, usual: number, fits: number, slot: Slot): string | null {
  if (fits >= usual) return null;
  return `${name} is usually ${usual} night${usual === 1 ? "" : "s"}. This ${slot.kind === "break" ? "break" : "weekend"} fits ${fits}.`;
}

export function slotWarnings(
  slot: Slot,
  stops: Stop[],
  legs: PricedLeg[],
  tripOf: (tripId: string) => Trip | undefined,
  year = 2027
): Warning[] {
  if (!stops.length) return [];
  const days = slotSpanDays(slot);
  const out: Warning[] = [];

  const late = backLate(slot, stops, year);
  if (late) out.push({ lv: "amber", msg: late });

  const hrs = legs.reduce(
    (h, l) => h + (l.mode === "flight" ? 2 + l.km / 750 : l.mode === "train/bus" ? l.km / 75 : 0),
    0
  );
  if (hrs > days * 4) {
    out.push({
      lv: "red",
      msg: `~${Math.round(hrs)}h total transit in a ${days}-day window — mostly a travel day${days > 2 ? "s" : ""}, not a trip`,
    });
  }

  const mo = slot.s[0];
  stops.forEach((st) => {
    const t = tripOf(st.tripId);
    if (t && t.m && t.m.length && !t.m.includes(mo)) {
      out.push({
        lv: "amber",
        msg: `${t.n} is off-season in ${MO_SHORT[mo]} (best: ${t.m.map((m) => MO_SHORT[m]).join("/")})`,
      });
    }
  });

  return out;
}
