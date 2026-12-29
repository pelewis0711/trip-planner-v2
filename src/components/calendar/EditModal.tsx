"use client";

import type { Slot } from "@/data/slots";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { useAuthStore } from "@/lib/store/auth";
import type { PlannerCtx } from "@/lib/calc/context";
import { daysOf, foodTiers, lodgingTiers } from "@/lib/calc/cost";
import { slotCosts, tripPriceRange, stopCurrentEstimate, travelersFor } from "@/lib/calc/costs";
import { stopDates, iso } from "@/lib/calc/dates";
import LiveHotelPrice from "@/components/itinerary/LiveHotelPrice";
import SlotCollab from "./SlotCollab";
import { formatMoney } from "@/lib/calc/currency";
import type { Currency } from "@/components/onboarding/OnboardingFlow";
import ActivityBrowser from "@/components/activities/ActivityBrowser";
import Dialog from "@/components/ui/Dialog";
import Icon from "@/components/ui/Icon";
import Stepper from "@/components/ui/Stepper";

/** Everything about one planned weekend. The caller only renders this while
 * the slot has at least one stop. */
export default function EditModal({
  slot,
  ctx,
  year = 2027,
  onClose,
}: {
  slot: Slot;
  ctx: PlannerCtx;
  year?: number;
  onClose: () => void;
}) {
  const plan = useActivePlan();
  const { placements } = plan;
  const userId = useAuthStore((s) => s.user?.id);
  const removeStop = usePlanStore((s) => s.removeStop);
  const updateStop = usePlanStore((s) => s.updateStop);
  const toggleAct = usePlanStore((s) => s.toggleAct);
  const toggleSig = usePlanStore((s) => s.toggleSig);
  const addActivities = usePlanStore((s) => s.addActivities);
  const moveStop = usePlanStore((s) => s.moveStop);
  const setTravelersFor = usePlanStore((s) => s.setTravelersFor);
  const currency = usePlanStore((s) => s.defaultCurrency);

  const stops = placements[slot.id]?.stops ?? [];
  if (!stops.length) return null;
  const multi = stops.length > 1;
  const travelers = travelersFor(placements[slot.id], plan.defaultTravelers ?? 1);
  const costs = slotCosts(slot.id, stops, ctx, travelers);
  const sd = stopDates(slot, stops, year);
  const names = stops.map((st) => ctx.tripOf(st.tripId)?.n ?? "?").join(" → ");

  // Party size is per weekend, not per city.
  const travelersStepper = (
    <Stepper label="Travelers" value={travelers} min={1} max={20} onChange={(n) => setTravelersFor(slot.id, n)} />
  );

  return (
    <Dialog
      title={names}
      subtitle={`${slot.label}, ${slot.date}`}
      onClose={onClose}
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 text-sm">
          <dl className="flex flex-wrap gap-x-5 gap-y-1 text-muted">
            {(
              [
                ["Travel", costs.travel],
                ["Lodging", costs.lodg],
                ["Food", costs.food],
                ["Activities", costs.act],
              ] as const
            ).map(([label, v]) => (
              <div key={label} className="flex gap-1.5">
                <dt>{label}</dt>
                <dd className="text-ink tabular-nums">{formatMoney(v, currency)}</dd>
              </div>
            ))}
          </dl>
          <p aria-live="polite" className="ml-auto text-right font-semibold text-ink tabular-nums">
            {formatMoney(costs.total, currency)} per person
            {travelers > 1 && <span className="font-normal text-muted">, {formatMoney(costs.total * travelers, currency)} for {travelers}</span>}
          </p>
        </div>
      }
    >
      {multi && travelersStepper}

      {stops.map((st, i) => {
        const t = ctx.tripOf(st.tripId);
        if (!t) return null;
        const days = daysOf(st.nights);
        const range = tripPriceRange(t, ctx, { travelers, nights: st.nights, slotId: slot.id });
        return (
          <section key={i} aria-label={t.n} className={multi ? "mt-4 space-y-4 border-t border-border pt-4" : "space-y-4"}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <div className="min-w-0 flex-1">
                {multi && <h3 className="font-heading text-base font-semibold text-ink">{i + 1}. {t.n}</h3>}
                <p className="text-sm text-muted">
                  {multi && <>{formatMoney(stopCurrentEstimate(t, st, ctx, travelers, slot.id), currency)} now, </>}
                  {formatMoney(range.floor, currency)}–{formatMoney(range.ceiling, currency)} depending on activities
                </p>
              </div>
              <div className="flex items-center">
                {multi && (
                  <>
                    <button type="button" disabled={i === 0} onClick={() => moveStop(slot.id, i, i - 1)} className="btn btn-quiet btn-icon" aria-label={`Move ${t.n} earlier`}>
                      <Icon name="up" />
                    </button>
                    <button type="button" disabled={i === stops.length - 1} onClick={() => moveStop(slot.id, i, i + 1)} className="btn btn-quiet btn-icon" aria-label={`Move ${t.n} later`}>
                      <Icon name="down" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    removeStop(slot.id, i);
                    if (!multi) onClose();
                  }}
                  className="btn btn-danger btn-sm"
                  aria-label={`Remove ${t.n}`}
                >
                  Remove
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-x-8 gap-y-3">
              <Stepper
                label="Nights"
                value={st.nights}
                min={0}
                max={14}
                onChange={(nights) => updateStop(slot.id, i, { nights })}
                hint={st.nights === 0 ? "Day trip" : undefined}
              />
              {!multi && travelersStepper}
            </div>

            {st.nights > 0 && (
              <div>
                <TierGroup
                  label="Lodging"
                  tiers={lodgingTiers(t.ci, travelers)}
                  times={st.nights}
                  travelers={travelers}
                  value={st.l}
                  onChange={(idx) => updateStop(slot.id, i, { l: idx })}
                  currency={currency}
                />
                {(st.l === 2 || st.l === 3) && (
                  <LiveHotelPrice
                    city={t.n}
                    checkIn={sd[i] ? iso(sd[i].in) : null}
                    checkOut={sd[i] ? iso(sd[i].out) : null}
                    guests={travelers}
                    tier={st.l === 2 ? "private" : "boutique"}
                  />
                )}
              </div>
            )}
            <TierGroup
              label={`Food, ${days} day${days > 1 ? "s" : ""}`}
              tiers={foodTiers(t.ci)}
              times={days}
              value={st.fd}
              onChange={(idx) => updateStop(slot.id, i, { fd: idx })}
              currency={currency}
            />

            {/* With several cities in one weekend, each list starts closed. */}
            <ActivityBrowser
              key={`${st.tripId}-${i}`}
              trip={t}
              picked={st.act}
              onToggle={(id) => toggleAct(slot.id, i, id)}
              onAddMany={(ids) => addActivities(slot.id, i, ids)}
              currency={currency}
              defaultOpen={!multi}
            />

            {t.f.length > 0 && (
              <fieldset>
                <legend className="text-sm font-semibold text-ink">
                  Dishes to try <span className="font-normal text-muted">already covered by your food budget</span>
                </legend>
                {t.f.map(([name, price], idx) => (
                  <label key={name} className="flex min-h-8 cursor-pointer items-center gap-2.5 text-sm pointer-coarse:min-h-11">
                    <input type="checkbox" checked={st.sig[idx] ?? false} onChange={() => toggleSig(slot.id, i, idx)} className="h-4 w-4 accent-primary" />
                    <span className="flex-1 text-ink">{name}</span>
                    <span className="text-muted tabular-nums">{price ? `about ${formatMoney(price, currency)}` : "free"}</span>
                  </label>
                ))}
              </fieldset>
            )}
          </section>
        );
      })}

      {userId && plan.ownerId && (plan.ownerId === userId || plan.collaboratorIds?.includes(userId)) && (
        <SlotCollab planId={plan.id} slotId={slot.id} userId={userId} />
      )}
    </Dialog>
  );
}

function TierGroup({
  label,
  tiers,
  times,
  value,
  onChange,
  travelers = 1,
  currency,
}: {
  label: string;
  tiers: [string, number][];
  /** Nights of lodging or days of food the price is multiplied by. */
  times: number;
  value: number;
  onChange: (idx: number) => void;
  // Phase 8: when >1, shows the whole-group total too -- only lodging is
  // group-aware, so the food group leaves it out.
  travelers?: number;
  currency: Currency;
}) {
  return (
    <div role="group" aria-label={label}>
      <h4 className="mb-1.5 text-sm font-semibold text-ink">{label}</h4>
      <div className={`grid grid-cols-2 gap-2 ${tiers.length === 4 ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        {tiers.map(([name, price], idx) => (
          <button
            key={name}
            type="button"
            aria-pressed={value === idx}
            onClick={() => onChange(idx)}
            className={`rounded-lg border px-3 py-2 text-left text-sm leading-snug ${
              value === idx ? "border-primary bg-primary-soft text-ink" : "border-border-strong text-ink hover:border-primary"
            }`}
          >
            <span className="block">{name}</span>
            <span className="text-muted tabular-nums">
              {formatMoney(price * times, currency)}
              {travelers > 1 && ` (${formatMoney(price * times * travelers, currency)} for ${travelers})`}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
