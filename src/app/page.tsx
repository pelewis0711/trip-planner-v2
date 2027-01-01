"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { usePlanReady } from "@/lib/store/usePlanReady";
import { TRIPS } from "@/data/trips";
import { describeTerm } from "@/lib/calc/semester";
import { makeCtx } from "@/lib/calc/context";
import { blendedTotals, tripPriceRange } from "@/lib/calc/costs";
import { formatMoney } from "@/lib/calc/currency";
import { resolveHome } from "@/lib/resolveHome";
import { haversine } from "@/lib/calc/routing";
import PageHeader from "@/components/ui/PageHeader";
import PageSkeleton from "@/components/ui/PageSkeleton";
import SetupPrompt from "@/components/onboarding/SetupPrompt";

// Generic advice -- not tied to any one student's picks.
const TIPS: readonly (readonly [string, readonly (readonly [string, string])[]])[] = [
  ["When to go", [
    ["Cold months", "Cities with museums, thermal baths and old towns. Prices and crowds are both lower."],
    ["Before your main break", "City trips, or somewhere warm. Check the weather filter in Trips."],
    ["Warm months", "Coast, hikes and islands. Save islands for your latest free weekend."],
  ]],
  ["What it costs", [
    ["Best value", "Budapest, Kraków, Belgrade, Warsaw and Zagreb: full weekends are often under $150."],
    ["Cheapest", "Day trips with no lodging, usually under $40."],
    ["Splurges", "Switzerland, Norway and the Greek islands. Pick one or two and stay in hostels."],
  ]],
  ["How long to stay", [
    ["1 night", "Smaller cities close to home."],
    ["2 nights", "Enough for most weekend cities."],
    ["3+ nights", "Save for breaks: several cities, islands, or a long flight."],
  ]],
];

export default function OverviewPage() {
  const ready = usePlanReady();
  const { home, bag, budget, slots = [], placements, semester, defaultTravelers } = useActivePlan();
  const currency = usePlanStore((s) => s.defaultCurrency);
  const term = describeTerm(semester);
  const ctx = useMemo(() => makeCtx(home, bag), [home, bag]);

  const nearHome = useMemo(() => {
    const resolved = resolveHome(home);
    if (!resolved) return [];
    return TRIPS.map((t) => ({ t, km: haversine([resolved.lat, resolved.lon], t.co) }))
      .filter(({ km }) => km > 20) // skip "home" itself if it's also a catalog city
      .sort((a, b) => a.km - b.km)
      .slice(0, 5);
  }, [home]);

  if (!ready) return <PageSkeleton blocks={3} />;
  if (!home && !semester) {
    return <SetupPrompt>Then every trip is priced from your city and your calendar fills in with free weekends.</SetupPrompt>;
  }

  const planned = slots.filter((s) => placements[s.id]?.stops.length).length;
  const projected = blendedTotals(placements, ctx, defaultTravelers ?? 1).blend;
  const left = budget !== null ? budget - projected : null;

  return (
    <div className="page">
      <PageHeader
        title={[term && `${term.season} ${term.year}`, home && `from ${home}`].filter(Boolean).join(" ") || "Your semester"}
        meta={
          <>
            {planned} of {slots.length} weekends and breaks planned
            {planned > 0 && ` · ${formatMoney(projected, currency)} per person`}
            {left !== null && (
              <span className={left < 0 ? "font-semibold text-danger" : ""}>
                {" "}· {formatMoney(Math.abs(left), currency)} {left < 0 ? "over" : "left in"} budget
              </span>
            )}
          </>
        }
        actions={
          <>
            {planned > 0 && <Link href="/itinerary" className="btn btn-secondary btn-md">Itinerary</Link>}
            <Link href={planned > 0 ? "/calendar" : "/catalog"} className="btn btn-primary btn-md">
              {planned > 0 ? "Open calendar" : "Find a first trip"}
            </Link>
          </>
        }
      />

      {nearHome.length > 0 && (
        <section className="mt-6">
          <h2 className="font-heading text-lg font-semibold text-ink">Close to {home}</h2>
          <ul className="mt-2 divide-y divide-border rounded-card border border-border bg-surface">
            {nearHome.map(({ t, km }) => (
              <li key={t.id}>
                <Link href={`/catalog?trip=${t.id}`} className="flex min-h-12 items-center justify-between gap-4 px-4 py-2 first:rounded-t-card last:rounded-b-card hover:bg-primary-soft">
                  <span className="min-w-0">
                    <span className="font-semibold text-ink">{t.n}</span> <span className="text-sm text-muted">{t.c}, {Math.round(km)} km</span>
                  </span>
                  <span className="shrink-0 text-sm text-ink tabular-nums">from {formatMoney(tripPriceRange(t, ctx, { travelers: defaultTravelers ?? 1 }).floor, currency)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-8">
        <h2 className="font-heading text-lg font-semibold text-ink">Choosing trips</h2>
        <div className="mt-2 grid gap-x-10 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
          {TIPS.map(([title, tips]) => (
            <div key={title}>
              <h3 className="text-sm font-semibold text-ink">{title}</h3>
              <dl className="mt-1.5 space-y-1.5 text-sm">
                {tips.map(([lead, rest]) => (
                  <div key={lead}>
                    <dt className="inline font-medium text-ink">{lead}: </dt>
                    <dd className="inline text-muted">{rest}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
