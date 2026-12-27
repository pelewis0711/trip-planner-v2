// Shared display helpers used by both TripCard and TripDetailSheet, so the
// two don't drift into duplicate copies of the same tier/type/month labels.
export const TYPE_LABEL: Record<string, string> = {
  history: "History",
  scenic: "Scenic",
  beach: "Beach",
  nightlife: "Nightlife",
};

export const TIER_LABEL: Record<string, string> = { b: "Budget", m: "Mid-range", s: "Splurge" };

export function tierOf(ci: number): "b" | "m" | "s" {
  return ci <= 2 ? "b" : ci === 3 ? "m" : "s";
}

export const MO_SHORT: Record<number, string> = {
  1: "Jan", 2: "Feb", 3: "Mar", 4: "Apr", 5: "May", 6: "Jun",
  7: "Jul", 8: "Aug", 9: "Sep", 10: "Oct", 11: "Nov", 12: "Dec",
};

export const tripLength = (nights: number) => (nights === 0 ? "Day trip" : `${nights} night${nights > 1 ? "s" : ""}`);

/** "Mar–May" for a run of months, "Mar, May" otherwise. */
export function bestMonths(months: readonly number[]): string {
  const run = months.length > 1 && months.every((m, i) => i === 0 || m === months[i - 1] + 1);
  return run ? `${MO_SHORT[months[0]]}–${MO_SHORT[months[months.length - 1]]}` : months.map((m) => MO_SHORT[m]).join(", ");
}
