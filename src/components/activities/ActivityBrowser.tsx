"use client";

// Phase 26 step 3: the activity browser. Replaces the old checkbox list and
// the Highlights/Balanced/Everything/None presets. Used once per stop in the
// slot editor (EditModal) and once in the catalog's trip detail sheet.
//
// Layout: the picks with their running total and a must-do shortcut, then a
// collapsible list with search, quick filters, category chips and a sort.
// The search/filter logic lives in src/lib/activityBrowser.ts.
import { useMemo, useState } from "react";
import type { Trip } from "@/data/trips";
import type { Currency } from "@/components/onboarding/OnboardingFlow";
import { formatMoney } from "@/lib/calc/currency";
import { pickedActivities } from "@/lib/calc/activities";
import { mustDoIds } from "@/lib/activityMeta";
import { useActivityDescriptions } from "@/lib/activityDescriptions";
import {
  EMPTY_QUERY,
  browserItems,
  categoryCounts,
  isFiltering,
  queryItems,
  type BrowserQuery,
} from "@/lib/activityBrowser";
import Icon from "@/components/ui/Icon";
import { ActivityRow, QueryControls } from "./parts";

export default function ActivityBrowser({
  trip,
  picked,
  onToggle,
  onAddMany,
  currency,
  defaultOpen = true,
}: {
  trip: Trip;
  /** The stop's picked activity ids (old position-based picks are read too). */
  picked: readonly unknown[];
  onToggle: (id: string) => void;
  onAddMany: (ids: string[]) => void;
  currency: Currency;
  /** Start with the list open. A weekend with several cities starts closed. */
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const pickedList = useMemo(() => pickedActivities(trip, picked), [trip, picked]);
  const pickedIds = useMemo(() => new Set(pickedList.map((p) => p.id)), [pickedList]);
  const activityTotal = pickedList.reduce((s, p) => s + p.price, 0);
  const missingMustDos = mustDoIds(trip).filter((id) => !pickedIds.has(id));

  if (trip.a.length === 0) return null;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <h3 className="text-sm font-semibold text-ink">
          Activities
          <span className="ml-2 font-normal text-muted">
            {pickedList.length === 0 ? "none picked" : `${pickedList.length} picked, ${formatMoney(activityTotal, currency)}`}
          </span>
        </h3>
        <div className="flex flex-wrap gap-1">
          {missingMustDos.length > 0 && (
            <button type="button" onClick={() => onAddMany(missingMustDos)} className="btn btn-quiet btn-sm">
              Add {missingMustDos.length} must-do{missingMustDos.length > 1 ? "s" : ""}
            </button>
          )}
          <button type="button" onClick={() => setOpen((o) => !o)} className="btn btn-secondary btn-sm" aria-expanded={open}>
            {open ? "Hide list" : `Browse all ${trip.a.length}`}
          </button>
        </div>
      </div>

      {pickedList.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {pickedList.map((p) => (
            <li key={p.id} className="inline-flex max-w-full items-center rounded-full bg-primary-soft pl-3 text-sm text-ink">
              <span className={`min-w-0 truncate ${p.listed ? "" : "text-muted italic"}`}>
                {p.name}
                {!p.listed && " (no longer listed, not counted)"}
              </span>
              <button
                type="button"
                onClick={() => onToggle(p.id)}
                className="flex h-8 w-8 shrink-0 items-center justify-center text-muted hover:text-danger pointer-coarse:h-10 pointer-coarse:w-10"
                aria-label={`Remove ${p.name}`}
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {open && <BrowserList trip={trip} pickedIds={pickedIds} onToggle={onToggle} currency={currency} />}
    </div>
  );
}

// Split out so the descriptions only start loading once a list is opened.
function BrowserList({
  trip,
  pickedIds,
  onToggle,
  currency,
}: {
  trip: Trip;
  pickedIds: Set<string>;
  onToggle: (id: string) => void;
  currency: Currency;
}) {
  const descriptions = useActivityDescriptions();
  const [query, setQuery] = useState<BrowserQuery>(EMPTY_QUERY);
  const items = useMemo(() => browserItems(trip, descriptions), [trip, descriptions]);
  const cats = useMemo(() => categoryCounts(items), [items]);
  const results = useMemo(() => queryItems(items, query), [items, query]);
  const filtered = isFiltering(query);

  return (
    <div className="mt-3">
      <QueryControls
        query={query}
        setQuery={setQuery}
        categories={cats}
        currency={currency}
        placeholder={`Search ${trip.n} activities`}
      />

      <div className="mt-2 flex min-h-5 items-center justify-between text-sm text-muted">
        <span aria-live="polite">{filtered ? `${results.length} of ${items.length}` : ""}</span>
        {filtered && (
          <button type="button" onClick={() => setQuery((s) => ({ ...EMPTY_QUERY, sort: s.sort }))} className="link">
            Clear filters
          </button>
        )}
      </div>

      {results.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted">
          No activities match. Try fewer filters.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {results.map((it) => (
            <ActivityRow
              key={it.id}
              item={it}
              currency={currency}
              done={pickedIds.has(it.id)}
              onAction={() => onToggle(it.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
