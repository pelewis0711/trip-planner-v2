"use client";

import type { Slot } from "@/data/slots";
import type { Placements } from "@/lib/calc/types";
import { crossesNewYear, slotYear } from "@/lib/calc/dates";
import type { SemesterConfig } from "@/lib/calc/semester";

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Which calendar months to render -- derived from the plan's own slots
 * (in their existing chronological order) instead of a hardcoded Jan-May
 * range, so a fall-semester plan (Aug-Dec) or any custom slot set renders
 * its own real months. */
export function monthsFor(slots: Slot[]): number[] {
  const seen = new Set<number>();
  const months: number[] = [];
  for (const s of slots) {
    for (const m of [s.s[0], s.e[0]]) {
      if (!seen.has(m)) {
        seen.add(m);
        months.push(m);
      }
    }
  }
  return months;
}

/** The months to render with each one's year, earliest first, so a January in
 * a fall semester follows December and reads as the next year. */
function datedMonths(slots: Slot[], semester?: SemesterConfig): { y: number; m: number }[] {
  return monthsFor(slots)
    .map((m) => {
      const starts = slots.find((s) => s.s[0] === m);
      if (starts) return { y: slotYear(starts, semester), m };
      const ends = slots.find((s) => s.e[0] === m)!;
      return { y: slotYear(ends, semester) + (crossesNewYear(ends) ? 1 : 0), m };
    })
    .sort((a, b) => a.y - b.y || a.m - b.m);
}

function slotForDate(slots: Slot[], semester: SemesterConfig | undefined, y: number, m: number, d: number): Slot | undefined {
  const date = new Date(y, m - 1, d);
  return slots.find((s) => {
    const year = slotYear(s, semester);
    const start = new Date(year, s.s[0] - 1, s.s[1]);
    const end = new Date(crossesNewYear(s) ? year + 1 : year, s.e[0] - 1, s.e[1]);
    return date >= start && date <= end;
  });
}

export default function MonthGrid({
  slots,
  placements,
  armed,
  targetId,
  semester,
  tripName,
  onActivate,
  onDropTrip,
}: {
  slots: Slot[];
  placements: Placements;
  armed: boolean;
  /** The weekend waiting for a trip from the list. */
  targetId: string | null;
  semester?: SemesterConfig;
  tripName: (tripId: string) => string;
  onActivate: (slotId: string) => void;
  onDropTrip: (slotId: string, tripId: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {datedMonths(slots, semester).map(({ y, m }) => {
        const daysInMonth = new Date(y, m, 0).getDate();
        const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Mon=0
        const cells: (number | null)[] = [
          ...Array(firstDow).fill(null),
          ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
        ];

        return (
          <section key={m} className="rounded-card border border-border bg-surface p-3.5">
            <h3 className="text-sm font-semibold text-ink">
              {MONTH_NAMES[m - 1]} {y}
            </h3>
            <div className="mt-2 grid grid-cols-7 gap-1">
              {DOW.map((d) => (
                <div key={d} className="pb-1 text-center text-xs text-muted">{d[0]}</div>
              ))}
              {cells.map((d, i) => {
                if (d === null) return <div key={i} />;
                const slot = slotForDate(slots, semester, y, m, d);
                if (!slot) {
                  return (
                    <div key={i} className="flex aspect-square items-center justify-center text-xs text-muted">{d}</div>
                  );
                }
                const names = (placements[slot.id]?.stops ?? []).map((st) => tripName(st.tripId)).join(", ");
                // One tab stop per weekend: its first day in this month.
                const first = d === 1 || slotForDate(slots, semester, y, m, d - 1)?.id !== slot.id;
                return (
                  <button
                    key={i}
                    type="button"
                    tabIndex={first ? 0 : -1}
                    title={`${slot.label}, ${slot.date}${names ? `: ${names}` : ""}`}
                    aria-label={`${MONTH_NAMES[m - 1]} ${d}, ${slot.label}: ${names || "free"}`}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const tripId = e.dataTransfer.getData("text/trip-id");
                      if (tripId) onDropTrip(slot.id, tripId);
                    }}
                    onClick={() => onActivate(slot.id)}
                    className={`flex aspect-square items-center justify-center rounded-md text-xs font-semibold ${
                      names
                        ? "bg-primary text-white hover:bg-primary-hover"
                        : slot.id === targetId
                          ? "border-2 border-primary bg-primary-soft text-primary"
                          : armed
                            ? "border border-primary bg-primary-soft text-primary"
                            : "border border-border-strong text-ink hover:border-primary hover:bg-primary-soft"
                    }`}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
