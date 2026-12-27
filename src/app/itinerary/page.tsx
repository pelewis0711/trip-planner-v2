"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { usePlanReady } from "@/lib/store/usePlanReady";
import { getSlotsForPlan } from "@/lib/calc/semester";
import { makeCtx } from "@/lib/calc/context";
import { blendedTotals, grandTotals, travelersFor } from "@/lib/calc/costs";
import { liveAdjustedGrandTotals } from "@/lib/calc/livePricing";
import { useLivePriceStore } from "@/lib/store/livePrices";
import { schengenDays, schengenStatus } from "@/lib/calc/schengen";
import { BAGS, type BagOption } from "@/lib/calc/pricing";
import { formatMoney, fromInput, toInput } from "@/lib/calc/currency";
import { planGrandTotals } from "@/lib/planTotals";
import CostBreakdown from "@/components/itinerary/CostBreakdown";
import SlotItinerary from "@/components/itinerary/SlotItinerary";
import CheatSheet from "@/components/itinerary/CheatSheet";
import SetupPrompt from "@/components/onboarding/SetupPrompt";
import PageHeader from "@/components/ui/PageHeader";
import PageSkeleton from "@/components/ui/PageSkeleton";
import Stepper from "@/components/ui/Stepper";

const EURAIL = 296;

export default function ItineraryPage() {
  const ready = usePlanReady();
  const activePlan = useActivePlan();
  const { home, placements, bag, budget, useLivePrices, defaultTravelers, semester } = activePlan;
  const setBag = usePlanStore((s) => s.setBag);
  const setBudget = usePlanStore((s) => s.setBudget);
  const setUseLivePrices = usePlanStore((s) => s.setUseLivePrices);
  const setDefaultTravelers = usePlanStore((s) => s.setDefaultTravelers);
  // The Schengen count and Eurail only make sense for someone studying in
  // Europe; hidden when that setting is off.
  const studyingInEurope = usePlanStore((s) => s.defaultStudyingInEurope);
  const currency = usePlanStore((s) => s.defaultCurrency);
  const money = (n: number) => formatMoney(n, currency);
  const livePrices = useLivePriceStore((s) => s.prices);

  const ctx = useMemo(() => makeCtx(home, bag), [home, bag]);
  const slots = useMemo(() => getSlotsForPlan(activePlan), [activePlan]);

  if (!ready) return <PageSkeleton blocks={3} />;
  if (!home && !semester) return <SetupPrompt>Costs and dates here come from your own program.</SetupPrompt>;

  const travelers = defaultTravelers ?? 1;
  const year = semester ? Number(semester.start.slice(0, 4)) : 2027;
  const g = useLivePrices
    ? liveAdjustedGrandTotals(placements, ctx, slots, year, livePrices, travelers)
    : grandTotals(placements, ctx, travelers);

  if (g.count === 0) {
    return (
      <div className="page">
        <div className="mx-auto max-w-md py-12 text-center sm:py-20">
          <h1 className="font-heading text-2xl font-semibold text-ink">No trips planned yet</h1>
          <p className="mt-2 text-sm text-muted">Add a trip to a weekend to see its costs and booking links here.</p>
          <Link href="/catalog" className="btn btn-primary btn-lg mt-5">Browse trips</Link>
        </div>
      </div>
    );
  }

  const ordered = slots.filter((s) => placements[s.id]?.stops.length);
  const { nights } = planGrandTotals(activePlan);
  const bt = blendedTotals(placements, ctx, travelers);
  const schDays = schengenDays(placements, home, ctx.tripOf);
  const schStatus = schengenStatus(schDays);
  const buffer = g.total * 0.12;
  const eurail = studyingInEurope ? EURAIL : 0;
  const left = budget !== null ? budget - bt.blend : null;

  return (
    <div className="page">
      <PageHeader
        title="Itinerary"
        meta={`${activePlan.name}, ${g.count} trip${g.count > 1 ? "s" : ""}, ${nights} night${nights === 1 ? "" : "s"} away`}
        actions={
          <button type="button" onClick={() => window.print()} className="btn btn-secondary btn-md">
            Print or save PDF
          </button>
        }
      />

      <section aria-label="Costs" className="mt-4 rounded-card border border-border bg-surface p-4 sm:p-5">
        <div className="grid gap-x-10 gap-y-5 lg:grid-cols-[1fr_19rem]">
          <div>
            <p className="text-3xl font-semibold text-ink tabular-nums">
              {money(g.total)} <span className="text-base font-normal text-muted">per person</span>
            </p>
            <p className="mt-0.5 mb-4 min-h-5 text-sm">
              {g.totalGroup !== g.total && <span className="text-muted">{money(g.totalGroup)} for everyone. </span>}
              {bt.booked > 0 && (
                <span className="text-muted">
                  {money(bt.blend)}{" "}counting what you&apos;ve booked.{" "}
                </span>
              )}
              {left !== null && (
                <span className={`font-semibold ${left < 0 ? "text-danger" : "text-success"}`}>
                  {money(Math.abs(left))} {left < 0 ? "over budget" : "left in budget"}.
                </span>
              )}
            </p>
            <CostBreakdown travel={g.travel} lodg={g.lodg} food={g.food} act={g.act} total={g.total} />
          </div>
          <div className="space-y-1.5 border-t border-border pt-4 text-sm lg:border-t-0 lg:border-l lg:pt-0 lg:pl-10">
            <Line label="Trips" value={money(g.total)} />
            <Line label="12% buffer" value={money(buffer)} />
            {eurail > 0 && <Line label="Eurail youth pass (optional)" value={money(eurail)} />}
            <div className="flex justify-between gap-4 border-t border-border pt-1.5 font-semibold text-ink">
              <span>Set aside</span>
              <span className="tabular-nums">{money(g.total + eurail + buffer)}</span>
            </div>
            <p className="text-xs text-muted">Not included: everyday living costs{home ? ` in ${home}` : ""}.</p>
            {studyingInEurope && (
              <div className={`flex justify-between gap-4 pt-2 ${schStatus === "red" ? "font-semibold text-danger" : schStatus === "amber" ? "font-semibold text-warning" : "text-muted"}`}>
                <span>Schengen days</span>
                <span className="tabular-nums">{schDays} of 90</span>
              </div>
            )}
            {studyingInEurope && schStatus !== "ok" && (
              <p className="text-xs text-ink">
                {schStatus === "red"
                  ? "Over the 90-day limit. Swap a trip for a country outside Schengen."
                  : "Close to the 90-day limit. Leave room for unplanned trips."}
              </p>
            )}
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border pt-4 text-sm print:hidden">
          <label className="flex items-center gap-2 text-muted">
            Budget
            <BudgetField key={currency} value={toInput(budget, currency)} onSave={(v) => setBudget(fromInput(v, currency))} />
          </label>
          <label className="flex items-center gap-2 text-muted">
            Bags
            <select value={bag} onChange={(e) => setBag(e.target.value as BagOption)} className="field field-sm">
              {(Object.entries(BAGS) as [BagOption, [string, number]][]).map(([k, [label, price]]) => (
                <option key={k} value={k}>
                  {label}
                  {price ? ` (+${money(price)} per flight)` : ""}
                </option>
              ))}
            </select>
          </label>
          <Stepper label="Travelers" value={travelers} min={1} max={20} onChange={setDefaultTravelers} />
          <label className="flex min-h-9 items-center gap-2 text-ink">
            <input type="checkbox" checked={!!useLivePrices} onChange={(e) => setUseLivePrices(e.target.checked)} className="h-4 w-4 accent-primary" />
            Use live fares where available
          </label>
        </div>
      </section>

      <h2 className="sr-only">Trips</h2>
      <div className="mt-4 space-y-4">
        {ordered.map((slot) => (
          <SlotItinerary
            key={slot.id}
            slot={slot}
            placement={placements[slot.id]}
            ctx={ctx}
            travelers={travelersFor(placements[slot.id], travelers)}
            year={year}
            useLive={!!useLivePrices}
          />
        ))}
        <div className="print:hidden">
          <CheatSheet studyingInEurope={studyingInEurope} />
        </div>
      </div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 text-muted">
      <span>{label}</span>
      <span className="text-ink tabular-nums">{value}</span>
    </div>
  );
}

/** Saves on Enter or when you leave the field; empty clears the budget. */
function BudgetField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      inputMode="decimal"
      min={0}
      step="any"
      value={draft ?? value}
      placeholder="Not set"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null && draft !== value) onSave(draft);
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setDraft(null);
      }}
      className="field field-sm w-28 tabular-nums"
    />
  );
}
