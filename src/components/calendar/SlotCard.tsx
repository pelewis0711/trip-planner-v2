"use client";

import { useState } from "react";
import type { Slot } from "@/data/slots";
import type { Placement } from "@/lib/calc/types";
import type { PlannerCtx } from "@/lib/calc/context";
import { slotCosts } from "@/lib/calc/costs";
import { slotWarnings } from "@/lib/calc/warnings";
import { crossesNewYear } from "@/lib/calc/dates";
import { usePlanStore } from "@/lib/store/plan";
import { formatMoney } from "@/lib/calc/currency";
import TripPhoto from "@/components/TripPhoto";
import Icon from "@/components/ui/Icon";

// A Slot is a month and day with no year; date inputs need one, so the plan's
// own semester year is shown and dropped again when a date is picked.
const toDateValue = (year: number, md: [number, number]) =>
  `${year}-${String(md[0]).padStart(2, "0")}-${String(md[1]).padStart(2, "0")}`;
const fromDateValue = (v: string): [number, number] | null => {
  const [, m, d] = v.split("-").map(Number);
  return m && d ? [m, d] : null;
};

/** Only a slot from November or December into January or February goes over New Year. */
const endsBeforeStart = ({ s, e }: Pick<Slot, "s" | "e">) =>
  (e[0] - s[0] || e[1] - s[1]) < 0 && !(s[0] >= 11 && e[0] <= 2);

export default function SlotCard({
  slot,
  placement,
  ctx,
  travelers,
  armed,
  targeted,
  editMode,
  year,
  sharedDays,
  onActivate,
  onDropTrip,
  onEdit,
  onRemoveStop,
  onRename,
  onUpdateDates,
  onUpdateNote,
  onDelete,
}: {
  slot: Slot;
  placement: Placement | undefined;
  ctx: PlannerCtx;
  travelers: number;
  armed: boolean;
  /** This weekend is waiting for a trip to be picked from the list. */
  targeted?: boolean;
  editMode?: boolean;
  year: number;
  /** Another trip is on some of these days. A warning only. */
  sharedDays?: string | null;
  onActivate: () => void;
  onDropTrip: (tripId: string) => void;
  onEdit: () => void;
  onRemoveStop: (stopIndex: number) => void;
  onRename?: (label: string) => void;
  onUpdateDates?: (start: [number, number], end: [number, number]) => void;
  onUpdateNote?: (note: string) => void;
  onDelete?: () => void;
}) {
  const stops = placement?.stops ?? [];
  const hasStops = stops.length > 0;
  const costs = hasStops ? slotCosts(slot.id, stops, ctx, travelers) : null;
  const warnings = hasStops ? slotWarnings(slot, stops, costs!.legs, ctx.tripOf, year) : [];

  const [label, setLabel] = useState(slot.label);
  const [note, setNote] = useState(slot.note ?? "");
  const currency = usePlanStore((s) => s.defaultCurrency);
  // while its first and last day are being changed, before they fit together
  const [draft, setDraft] = useState<Pick<Slot, "s" | "e"> | null>(null);

  if (editMode) {
    const startValue = toDateValue(year, slot.s);
    const endValue = toDateValue(crossesNewYear(slot) ? year + 1 : year, slot.e);
    const setDates = (change: Partial<Pick<Slot, "s" | "e">>) => {
      const next = { s: slot.s, e: slot.e, ...draft, ...change };
      if (endsBeforeStart(next)) return setDraft(next);
      setDraft(null);
      onUpdateDates?.(next.s, next.e);
    };
    return (
      <div className="space-y-2 rounded-card border border-border bg-surface p-3.5">
        <div className="flex items-center gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={() => onRename?.(label)}
            aria-label={`Name of ${slot.label}`}
            className="field field-sm min-w-0 flex-1 font-semibold"
          />
          <button
            type="button"
            onClick={() => {
              if (hasStops && !confirm(`"${slot.label}" has ${stops.length} trip${stops.length > 1 ? "s" : ""} planned. Delete it anyway?`)) return;
              onDelete?.();
            }}
            className="btn btn-danger btn-sm"
            aria-label={`Delete ${slot.label}`}
          >
            Delete
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <input
            type="date"
            aria-label={`${slot.label} starts`}
            defaultValue={startValue}
            onChange={(e) => {
              const d = fromDateValue(e.target.value);
              if (d) setDates({ s: d });
            }}
            className="field field-sm min-w-0"
          />
          <input
            type="date"
            aria-label={`${slot.label} ends`}
            defaultValue={endValue}
            onChange={(e) => {
              const d = fromDateValue(e.target.value);
              if (d) setDates({ e: d });
            }}
            className="field field-sm min-w-0"
          />
        </div>
        {endsBeforeStart(draft ?? slot) && (
          <p role="alert" className="text-sm text-danger">The last day can&apos;t be before the first day.{draft && " Not saved yet."}</p>
        )}
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => onUpdateNote?.(note)}
          placeholder="Note"
          aria-label={`Note for ${slot.label}`}
          className="field field-sm w-full"
        />
      </div>
    );
  }

  const waiting = armed || targeted;
  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const tripId = e.dataTransfer.getData("text/trip-id");
        if (tripId) onDropTrip(tripId);
      }}
      className={`flex flex-col rounded-card border p-3.5 ${
        waiting ? "border-primary bg-primary-soft" : hasStops ? "border-border bg-surface" : "border-dashed border-border-strong"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-ink">{slot.label}</h3>
          <p className="text-sm text-muted">{slot.date}</p>
        </div>
        {costs && (
          <p className="shrink-0 text-right text-sm font-semibold text-ink tabular-nums">
            {formatMoney(costs.total, currency)}
            {travelers > 1 && (
              <span className="block text-xs font-normal text-muted">
                {formatMoney(costs.total * travelers, currency)} for {travelers}
              </span>
            )}
          </p>
        )}
      </div>
      {slot.note && <p className="mt-1 text-sm text-ink">{slot.note}</p>}

      {hasStops && (
        <ul className="mt-2.5 space-y-1">
          {stops.map((st, i) => {
            const t = ctx.tripOf(st.tripId);
            return (
              <li key={i} className="flex items-center gap-2.5">
                {t && <TripPhoto tripId={t.id} name={t.n} country={t.c} ratio="aspect-square" className="w-9 shrink-0 rounded-lg!" sizes="36px" />}
                <button type="button" onClick={onEdit} className="min-h-9 min-w-0 flex-1 truncate text-left text-sm text-ink hover:underline">
                  <span className="font-medium">{t?.n ?? "?"}</span>{" "}
                  <span className="text-muted">{st.nights === 0 ? "day trip" : `${st.nights} night${st.nights > 1 ? "s" : ""}`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRemoveStop(i)}
                  className="btn btn-quiet btn-icon -mr-2 text-muted! hover:text-danger!"
                  aria-label={`Remove ${t?.n} from ${slot.label}`}
                >
                  <Icon name="close" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {warnings.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {warnings.map((w, i) => (
            <li key={i} className={`text-xs leading-snug ${w.lv === "red" ? "text-danger" : "text-warning"}`}>
              {w.msg}
            </li>
          ))}
        </ul>
      )}
      {hasStops && sharedDays && <p className="mt-1.5 text-xs leading-snug text-warning">{sharedDays}</p>}
      <div className="mt-auto flex gap-2 pt-3">
        {armed ? (
          <button type="button" onClick={onActivate} className="btn btn-primary btn-sm flex-1">Add here</button>
        ) : hasStops ? (
          <>
            <button type="button" onClick={onEdit} className="btn btn-secondary btn-sm flex-1" aria-label={`Edit ${slot.label}`}>Edit</button>
            <button type="button" onClick={onActivate} aria-pressed={targeted} className="btn btn-quiet btn-sm" aria-label={`Add another city to ${slot.label}`}>Add city</button>
          </>
        ) : (
          <button type="button" onClick={onActivate} aria-pressed={targeted} className="btn btn-quiet btn-sm -ml-3" aria-label={`Add a trip to ${slot.label}`}>
            <Icon name="plus" size={14} /> {targeted ? "Pick from the list" : "Add trip"}
          </button>
        )}
      </div>
    </div>
  );
}
