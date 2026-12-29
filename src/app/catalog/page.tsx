"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { TRIPS, type Trip } from "@/data/trips";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { usePlanReady } from "@/lib/store/usePlanReady";
import { resolveHome } from "@/lib/resolveHome";
import {
  activeFilterCount,
  buildFilterGroups,
  emptyFilters,
  filtersFromParams,
  filtersToParams,
  tripMatches,
  type FilterKey,
} from "@/lib/filters";
import { tripPriceRange } from "@/lib/calc/costs";
import { makeCtx } from "@/lib/calc/context";
import FilterPanel from "@/components/FilterPanel";
import TripCard from "@/components/TripCard";
import TripDetailSheet from "@/components/TripDetailSheet";
import SetupPrompt from "@/components/onboarding/SetupPrompt";
import ActivitySearch from "@/components/activities/ActivitySearch";
import Icon from "@/components/ui/Icon";
import PageHeader from "@/components/ui/PageHeader";
import PageSkeleton from "@/components/ui/PageSkeleton";
import { useActivityDescriptions } from "@/lib/activityDescriptions";
import { activityMatchesFor, MIN_ACTIVITY_QUERY } from "@/lib/activityBrowser";

type CatalogView = "cities" | "activities";

const PAGE = 24;
const GROUPS = buildFilterGroups(TRIPS);
const TRIP_BY_ID = new Map(TRIPS.map((t) => [t.id, t]));
const coordsOf = (id: string) => TRIP_BY_ID.get(id)?.co;

// True when the search matched the city itself, not one of its activities.
function matchesPlace(t: Trip, query: string): boolean {
  const q = query.toLowerCase();
  return t.n.toLowerCase().includes(q) || t.c.toLowerCase().includes(q) || t.reg.toLowerCase().includes(q);
}

export default function CatalogPage() {
  return (
    <Suspense fallback={<PageSkeleton tall />}>
      <Catalog />
    </Suspense>
  );
}

function Catalog() {
  const params = useSearchParams();
  const ready = usePlanReady();
  const { home, bag, semester, defaultTravelers } = useActivePlan();
  const currency = usePlanStore((s) => s.defaultCurrency);
  const [filters, setFilters] = useState(() => filtersFromParams(params, GROUPS));
  const [query, setQuery] = useState(() => params.get("q") ?? "");
  const [view, setView] = useState<CatalogView>(() => (params.get("view") === "activities" ? "activities" : "cities"));
  const [openId, setOpenId] = useState<string | null>(() => params.get("trip"));
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimit] = useState(PAGE);

  // Search, filters, view and the open trip live in the address.
  useEffect(() => {
    const next = filtersToParams(filters);
    if (query.trim()) next.set("q", query.trim());
    if (view === "activities") next.set("view", view);
    if (openId) next.set("trip", openId);
    const search = next.toString();
    window.history.replaceState(null, "", search ? `?${search}` : window.location.pathname);
  }, [filters, query, view, openId]);

  // Descriptions are matched too, so load them once a search is long enough
  // to look inside activities, or the Activities view is open.
  const descriptions = useActivityDescriptions(view === "activities" || query.trim().length >= MIN_ACTIVITY_QUERY);
  const ctx = useMemo(() => makeCtx(home, bag), [home, bag]);
  const homeCoord = useMemo<[number, number]>(() => {
    // [0, 0] for an unresolved home -- never a guessed city.
    const r = resolveHome(home);
    return r ? [r.lat, r.lon] : [0, 0];
  }, [home]);

  const visible = useMemo(
    () => TRIPS.filter((t) => tripMatches(t, filters, query, homeCoord, coordsOf, descriptions)),
    [filters, query, homeCoord, descriptions]
  );
  // Activities view: the city filters narrow which cities are searched; the
  // text goes to the activity search instead.
  const filteredCities = useMemo(
    () => TRIPS.filter((t) => tripMatches(t, filters, "", homeCoord, coordsOf)),
    [filters, homeCoord]
  );
  const priceRange = (t: Trip) => tripPriceRange(t, ctx, { travelers: defaultTravelers ?? 1 });

  const toggle = (key: FilterKey, val: string) => {
    setLimit(PAGE);
    setFilters((prev) => {
      const next = { ...prev, [key]: new Set(prev[key]) };
      if (!next[key].delete(val)) next[key].add(val);
      return next;
    });
  };
  const search = (text: string) => {
    setLimit(PAGE);
    setQuery(text);
  };
  const clearAll = () => {
    setFilters(emptyFilters());
    search("");
  };

  if (!ready) return <PageSkeleton tall />;
  if (!home && !semester) {
    return <SetupPrompt>Trip prices are worked out from where you&apos;ll be living.</SetupPrompt>;
  }

  const filterCount = activeFilterCount(filters, "");
  const openTrip = openId ? TRIP_BY_ID.get(openId) : undefined;

  return (
    <div className="page">
      <PageHeader
        title="Trips"
        meta={`Per person, round trip from ${home || "home (choose a city in the header)"}`}
        actions={
          <div className="segmented" role="group" aria-label="Search by">
            {(["cities", "activities"] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                {v === "cities" ? "Cities" : "Activities"}
              </button>
            ))}
          </div>
        }
      />

      <div className="mt-4 flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            placeholder={view === "cities" ? "City, country or activity" : "Kayak, cooking class, wine…"}
            aria-label={view === "cities" ? "Search trips" : "Search activities in every city"}
            className="field w-full pl-9!"
          />
        </div>
        <button type="button" onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} className="btn btn-secondary btn-md">
          <Icon name="filter" />
          Filters{filterCount ? ` (${filterCount})` : ""}
        </button>
      </div>

      {showFilters && (
        <div className="mt-4">
          <FilterPanel groups={GROUPS} filters={filters} onToggle={toggle} />
        </div>
      )}

      {view === "activities" ? (
        <ActivitySearch trips={filteredCities} text={query} onSuggest={search} priceRange={priceRange} currency={currency} />
      ) : (
        <>
          <p aria-live="polite" className="mt-3 flex min-h-6 items-center gap-3 text-sm text-muted">
            {visible.length} {visible.length === 1 ? "trip" : "trips"}
            {(filterCount > 0 || query) && (
              <button type="button" onClick={clearAll} className="link">
                Clear search and filters
              </button>
            )}
          </p>
          {visible.length === 0 ? (
            <p className="py-16 text-center text-muted">No trips match. Try fewer filters or a different word.</p>
          ) : (
            <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {visible.slice(0, limit).map((t) => (
                <TripCard
                  key={t.id}
                  trip={t}
                  {...priceRange(t)}
                  matches={query && !matchesPlace(t, query) ? activityMatchesFor(t, query, descriptions) : []}
                  onOpen={() => setOpenId(t.id)}
                />
              ))}
            </div>
          )}
          {visible.length > limit && (
            <div className="mt-6 text-center">
              <button type="button" onClick={() => setLimit((n) => n + PAGE)} className="btn btn-secondary btn-md">
                Show {Math.min(PAGE, visible.length - limit)} more of {visible.length - limit}
              </button>
            </div>
          )}
        </>
      )}

      {openTrip && <TripDetailSheet key={openTrip.id} trip={openTrip} onClose={() => setOpenId(null)} />}
    </div>
  );
}
