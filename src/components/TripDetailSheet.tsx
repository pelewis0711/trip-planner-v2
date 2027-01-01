"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { Trip } from "@/data/trips";
import { getTripPhoto } from "@/lib/tripPhotos";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { sharedDaysWarning } from "@/lib/calc/changeSemester";
import { DEFAULT_SEMESTER, getSlotsForPlan } from "@/lib/calc/semester";
import { formatMoney } from "@/lib/calc/currency";
import { TYPE_LABEL, TIER_LABEL, tierOf, tripLength, bestMonths } from "@/lib/tripDisplay";
import TripPhoto from "./TripPhoto";
import PhotoCredit from "./PhotoCredit";
import ActivityBrowser from "./activities/ActivityBrowser";
import Dialog from "./ui/Dialog";
import Stepper from "./ui/Stepper";
import { pickedActivityTotal } from "@/lib/calc/activities";
import { makeCtx } from "@/lib/calc/context";
import { slotCosts, travelersFor } from "@/lib/calc/costs";
import { nightsLeft, slotYear } from "@/lib/calc/dates";
import { backLate, cutNotice } from "@/lib/calc/warnings";
import type { Stop } from "@/lib/calc/types";

/** One trip in full, with "Add to weekend" always in reach at the bottom. The
 * trip doesn't need to be placed anywhere yet. */
export default function TripDetailSheet({
  trip,
  initialPicked = [],
  onClose,
}: {
  trip: Trip;
  /** Activities already picked when the sheet opens (Catalog's activity search). */
  initialPicked?: string[];
  onClose: () => void;
}) {
  const currency = usePlanStore((s) => s.defaultCurrency);
  const photo = getTripPhoto(trip.id);

  const activePlan = useActivePlan();
  const addStop = usePlanStore((s) => s.addStop);
  const updateStop = usePlanStore((s) => s.updateStop);
  const addActivities = usePlanStore((s) => s.addActivities);
  const slots = useMemo(() => getSlotsForPlan(activePlan), [activePlan]);
  const stopsIn = (slotId: string) => activePlan.placements[slotId]?.stops.length ?? 0;

  // null until the student changes it: then it wins over what the weekend fits.
  const [chosenNights, setNights] = useState<number | null>(null);
  const [slotId, setSlotId] = useState("");
  const [addedTo, setAddedTo] = useState<{ slotId: string; label: string } | null>(null);
  // Activities picked here before the trip is placed; "Add to weekend"
  // carries them into the new stop (Phase 26 step 3).
  const [picked, setPicked] = useState<string[]>(initialPicked);
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const addPicks = (ids: string[]) => setPicked((p) => [...p, ...ids.filter((id) => !p.includes(id))]);

  const slot = slots.find((s) => s.id === slotId);
  const placement = slot && activePlan.placements[slot.id];
  const planned = placement?.stops ?? [];
  const fits = slot ? Math.min(trip.g, nightsLeft(slot, planned)) : trip.g;
  const nights = chosenNights ?? fits;
  const draft: Stop = { tripId: trip.id, nights, act: picked, sig: [], l: 0, fd: 0 };
  // The same sum the calendar runs once this is added.
  const price = slotCosts(
    slotId,
    [...planned, draft],
    makeCtx(activePlan.home, activePlan.bag),
    travelersFor(placement, activePlan.defaultTravelers ?? 1)
  ).total;
  const withoutPicks = price - pickedActivityTotal(trip, picked);
  const allActivities = trip.a.reduce((n, [, p]) => n + p, 0);
  const notice = slot
    ? (chosenNights === null ? cutNotice(trip.n, trip.g, fits, slot) : null) ??
      backLate(slot, [...planned, draft], slotYear(slot, activePlan.semester))
    : null;
  // the weekend being picked, or the one just added to
  const checked = slot ?? slots.find((s) => s.id === addedTo?.slotId);
  const sharedDays = checked
    ? sharedDaysWarning(checked, slots, activePlan.placements, activePlan.semester ?? DEFAULT_SEMESTER)
    : null;

  function handleAdd() {
    if (!slot) return;
    addStop(slotId, trip.id);
    // addStop seeds the nights that fit -- only write again if the student
    // picked differently. The new stop is the last one in that slot.
    const state = usePlanStore.getState();
    const newIndex = (state.plans[state.activeId]?.placements[slotId]?.stops.length ?? 0) - 1;
    if (newIndex >= 0) {
      if (nights !== fits) updateStop(slotId, newIndex, { nights });
      if (picked.length) addActivities(slotId, newIndex, picked);
    }
    setAddedTo({ slotId, label: slot.label });
    setNights(null);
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
      {notice && (
        <p role="status" className="text-sm text-ink">
          {notice}
        </p>
      )}
      {sharedDays && (
        <p role="status" className="text-sm text-warning">
          {sharedDays}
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
          {photo && <PhotoCredit photo={photo} />}
        </div>
        <div>
          <p className="text-ink">{trip.w}</p>
          <p className="mt-1 text-sm text-muted">
            {[TIER_LABEL[tierOf(trip.ci)], ...trip.t.map((t) => TYPE_LABEL[t] ?? t)].join(" · ")}
          </p>
          <p className="mt-3 text-lg font-semibold text-ink tabular-nums">
            {formatMoney(price, currency)}
            <span className="ml-1.5 text-sm font-normal text-muted">
              {planned.length ? "per person for that whole weekend, this trip included" : "per person with your picks"}
            </span>
          </p>
          <p className="text-sm text-muted">
            {formatMoney(withoutPicks, currency)} with no activities, {formatMoney(withoutPicks + allActivities, currency)} with all of
            {planned.length ? " this trip's" : " them"}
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
