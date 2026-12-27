"use client";

import type { Trip } from "@/data/trips";
import { usePlanStore } from "@/lib/store/plan";
import { formatMoney } from "@/lib/calc/currency";
import { TYPE_LABEL, TIER_LABEL, tierOf, tripLength, bestMonths } from "@/lib/tripDisplay";
import TripPhoto from "./TripPhoto";

export default function TripCard({
  trip,
  floor,
  ceiling,
  matches = [],
  onOpen,
}: {
  trip: Trip;
  floor: number;
  ceiling: number;
  /** Activity names that made this city match the search (Phase 26 step 4);
   * empty when the city matched by its own name, country or region. */
  matches?: string[];
  onOpen: () => void;
}) {
  const currency = usePlanStore((s) => s.defaultCurrency);

  return (
    <article className="group relative flex flex-col overflow-hidden rounded-card border border-border bg-surface transition-colors hover:border-primary">
      <TripPhoto tripId={trip.id} name={trip.n} country={trip.c} ratio="aspect-[3/2]" className="rounded-none!" />
      <div className="flex flex-1 flex-col p-3.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="font-heading text-base font-semibold text-ink">
            {/* The button's hit area covers the whole card. */}
            <button type="button" onClick={onOpen} className="text-left after:absolute after:inset-0 after:rounded-card focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-primary">
              {trip.n}
            </button>
          </h2>
          <span className="shrink-0 text-sm font-semibold text-ink tabular-nums">
            {formatMoney(floor, currency)}–{formatMoney(ceiling, currency)}
          </span>
        </div>
        <p className="text-sm text-muted">{trip.c}</p>
        <p className="mt-1.5 flex-1 text-sm text-ink">{trip.w}</p>
        {matches.length > 0 && (
          <p className="mt-1.5 text-sm text-primary">
            Has {matches.slice(0, 2).join(", ")}
            {matches.length > 2 && ` and ${matches.length - 2} more`}
          </p>
        )}
        <p className="mt-2 text-xs text-muted">
          {[tripLength(trip.g), `best ${bestMonths(trip.m)}`, TIER_LABEL[tierOf(trip.ci)], ...trip.t.map((t) => TYPE_LABEL[t] ?? t)].join(" · ")}
        </p>
      </div>
    </article>
  );
}
