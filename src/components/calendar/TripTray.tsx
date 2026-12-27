"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { TRIPS } from "@/data/trips";
import { resolveHome } from "@/lib/resolveHome";
import { activeFilterCount, buildFilterGroups, emptyFilters, tripMatches, type FilterKey } from "@/lib/filters";
import FilterPanel from "@/components/FilterPanel";
import Icon from "@/components/ui/Icon";

const GROUPS = buildFilterGroups(TRIPS);
const TRIP_BY_ID = new Map(TRIPS.map((t) => [t.id, t]));
const coordsOf = (id: string) => TRIP_BY_ID.get(id)?.co;

/** The list of trips to place. Tap one (it goes to `targetLabel` if a weekend
 * is waiting, otherwise you pick the weekend next) or drag it onto a weekend. */
export default function TripTray({
  home,
  armedId,
  targetLabel,
  onPick,
}: {
  home: string;
  armedId: string | null;
  /** The weekend waiting for a trip, if one was chosen first. */
  targetLabel: string | null;
  onPick: (tripId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState(emptyFilters());
  const [showFilters, setShowFilters] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (targetLabel) search.current?.focus({ preventScroll: true });
  }, [targetLabel]);

  const homeCoord = useMemo<[number, number]>(() => {
    const r = resolveHome(home);
    return r ? [r.lat, r.lon] : [0, 0];
  }, [home]);

  const toggle = (key: FilterKey, val: string) =>
    setFilters((prev) => {
      const next = { ...prev, [key]: new Set(prev[key]) };
      if (!next[key].delete(val)) next[key].add(val);
      return next;
    });

  const visible = useMemo(
    () => TRIPS.filter((t) => tripMatches(t, filters, query, homeCoord, coordsOf)),
    [filters, query, homeCoord]
  );
  const count = activeFilterCount(filters, "");

  return (
    <aside
      aria-label="Trips to add"
      className="flex max-h-[60dvh] flex-col rounded-card border border-border bg-surface p-3 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)]"
    >
      <h2 className="mb-2 text-sm font-semibold text-ink">{targetLabel ? `Pick a trip for ${targetLabel}` : "Trips"}</h2>
      <div className="flex gap-2">
        <input
          ref={search}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search"
          aria-label="Search trips to add"
          className="field field-sm min-w-0 flex-1"
        />
        <button
          type="button"
          onClick={() => setShowFilters((s) => !s)}
          aria-expanded={showFilters}
          aria-label={`Filters${count ? `, ${count} on` : ""}`}
          className={`btn btn-secondary btn-icon ${count ? "border-primary! text-primary!" : ""}`}
        >
          <Icon name="filter" />
        </button>
      </div>
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
        {showFilters && (
          <div className="mb-2">
            <FilterPanel groups={GROUPS} filters={filters} onToggle={toggle} compact />
          </div>
        )}
        {visible.map((t) => (
          <button
            key={t.id}
            type="button"
            draggable
            aria-pressed={armedId === t.id}
            onDragStart={(e) => e.dataTransfer.setData("text/trip-id", t.id)}
            onClick={() => onPick(t.id)}
            className={`flex min-h-11 w-full cursor-grab items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left active:cursor-grabbing ${
              armedId === t.id ? "bg-primary text-white" : "hover:bg-primary-soft"
            }`}
          >
            <span className="min-w-0 truncate text-sm">
              <span className="font-medium">{t.n}</span>{" "}
              <span className={armedId === t.id ? "opacity-80" : "text-muted"}>{t.c}</span>
            </span>
            <span className={`shrink-0 text-xs ${armedId === t.id ? "opacity-80" : "text-muted"}`}>
              {t.g === 0 ? "day" : `${t.g} night${t.g > 1 ? "s" : ""}`}
            </span>
          </button>
        ))}
        {!visible.length && <p className="p-3 text-center text-sm text-muted">No trips match.</p>}
      </div>
    </aside>
  );
}
