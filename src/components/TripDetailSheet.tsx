"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { Trip } from "@/data/trips";
import { TRIP_PHOTOS } from "@/data/tripPhotos";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { getSlotsForPlan } from "@/lib/calc/semester";
import { formatMoney } from "@/lib/calc/currency";
import { TYPE_LABEL, TIER_LABEL, tierOf, tripLength, bestMonths } from "@/lib/tripDisplay";
import TripPhoto from "./TripPhoto";
import ActivityBrowser from "./activities/ActivityBrowser";
import Dialog from "./ui/Dialog";
import Stepper from "./ui/Stepper";
import { pickedActivityTotal } from "@/lib/calc/activities";

/** One trip in full, with "Add to weekend" always in reach at the bottom. The
 * trip doesn't need to be placed anywhere yet. */
export default function TripDetailSheet({
  trip,
  floor,
  ceiling,
  initialPicked = [],
  onClose,
}: {
  trip: Trip;
  floor: number;
  ceiling: number;
  /** Activities already picked when the sheet opens (Catalog's activity search). */
  initialPicked?: string[];
  onClose: () => void;
}) {
  const currency = usePlanStore((s) => s.defaultCurrency);
  const photo = TRIP_PHOTOS[trip.id];

  const activePlan = useActivePlan();
  const addStop = usePlanStore((s) => s.addStop);
  const updateStop = usePlanStore((s) => s.updateStop);
  const addActivities = usePlanStore((s) => s.addActivities);
  const slots = useMemo(() => getSlotsForPlan(activePlan), [activePlan]);
  const stopsIn = (slotId: string) => activePlan.placements[slotId]?.stops.length ?? 0;

  const [nights, setNights] = useState(trip.g);
  const [slotId, setSlotId] = useState("");
  const [addedTo, setAddedTo] = useState<{ slotId: string; label: string } | null>(null);
  // Activities picked here before the trip is placed; "Add to weekend"
  // carries them into the new stop (Phase 26 step 3).
  const [picked, setPicked] = useState<string[]>(initialPicked);
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const addPicks = (ids: string[]) => setPicked((p) => [...p, ...ids.filter((id) => !p.includes(id))]);

  function handleAdd() {
    const slot = slots.find((s) => s.id === slotId);
    if (!slot) return;
    addStop(slotId, trip.id);
    // addStop always seeds the suggested nights via defaultStop() -- only
    // follow up with an extra store write if the picked nights differ. The new
    // stop is the last one in that slot.
    const state = usePlanStore.getState();
    const newIndex = (state.plans[state.activeId]?.placements[slotId]?.stops.length ?? 0) - 1;
    if (newIndex >= 0) {
      if (nights !== trip.g) updateStop(slotId, newIndex, { nights });
      if (picked.length) addActivities(slotId, newIndex, picked);
    }
    setAddedTo({ slotId, label: slot.label });
    setSlotId(""); // so a second tap can't add the same trip twice
  }

  const footer = slots.length === 0 ? (
    <p className="text-sm text-muted">
      This plan has no weekends yet. <Link href="/calendar" className="link">Set them up in Calendar</Link>
    </p>
  ) : (
    <div className="space-y-2.5">
      {addedTo && (
        <p role="status" className="text-sm text-ink">
          Added to {addedTo.label}.{" "}
          <Link href={`/calendar?slot=${addedTo.slotId}`} className="link">Open in Calendar</Link>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <Stepper label="Nights" value={nights} min={0} max={14} onChange={setNights} />
        <div className="flex min-w-0 flex-1 basis-64 gap-2">
          <select
            value={slotId}
            onChange={(e) => {
              setSlotId(e.target.value);
              setAddedTo(null);
            }}
            aria-label="Weekend to add this trip to"
            className="field min-w-0 flex-1"
          >
            <option value="">Choose a weekend</option>
            {slots.map((s) => {
              const n = stopsIn(s.id);
              return (
                <option key={s.id} value={s.id}>
                  {s.label}, {s.date}
                  {n > 0 ? ` (${n} trip${n > 1 ? "s" : ""} planned)` : ""}
                </option>
              );
            })}
          </select>
          <button type="button" disabled={!slotId} onClick={handleAdd} className="btn btn-primary btn-md">
            Add to weekend
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <Dialog
      title={trip.n}
      subtitle={[trip.c, tripLength(trip.g), `best ${bestMonths(trip.m)}`].join(" · ")}
      onClose={onClose}
      size="lg"
      footer={footer}
    >
      <div className="grid gap-4 sm:grid-cols-[2fr_3fr]">
        <div>
          <TripPhoto tripId={trip.id} name={trip.n} country={trip.c} ratio="aspect-[16/9] sm:aspect-[4/3]" className="w-full" priority />
          {photo && (
            <p className="mt-1 text-xs text-muted">
              Photo:{" "}
              <a href={photo.photographerUrl} target="_blank" rel="noopener noreferrer" className="link">{photo.photographer}</a>,{" "}
              <a href={photo.unsplashUrl} target="_blank" rel="noopener noreferrer" className="link">Unsplash</a>
            </p>
          )}
        </div>
        <div>
          <p className="text-ink">{trip.w}</p>
          <p className="mt-1 text-sm text-muted">
            {[TIER_LABEL[tierOf(trip.ci)], ...trip.t.map((t) => TYPE_LABEL[t] ?? t)].join(" · ")}
          </p>
          <p className="mt-3 text-lg font-semibold text-ink tabular-nums">
            {formatMoney(floor + pickedActivityTotal(trip, picked), currency)}
            <span className="ml-1.5 text-sm font-normal text-muted">per person with your picks</span>
          </p>
          <p className="text-sm text-muted">
            {formatMoney(floor, currency)} with no activities, {formatMoney(ceiling, currency)} with all of them
          </p>
          {trip.f.length > 0 && (
            <div className="mt-3 text-sm">
              <h3 className="font-semibold text-ink">Dishes to try</h3>
              <p className="text-muted">{trip.f.map(([name, price]) => `${name} (${formatMoney(price, currency)})`).join(", ")}</p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-5">
        <ActivityBrowser trip={trip} picked={picked} onToggle={togglePick} onAddMany={addPicks} currency={currency} />
      </div>
    </Dialog>
  );
}
