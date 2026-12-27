"use client";

import { usePlanStore } from "@/lib/store/plan";
import { formatMoney } from "@/lib/calc/currency";

const SEGMENTS = [
  { key: "travel", label: "Travel", color: "#3b6e9c" },
  { key: "lodg", label: "Lodging", color: "#b85c38" },
  { key: "food", label: "Food", color: "#d9a43a" },
  { key: "act", label: "Activities", color: "#7fa889" },
] as const;

/** Where the money goes: a proportional bar and the amounts that key it. */
export default function CostBreakdown(values: { travel: number; lodg: number; food: number; act: number; total: number }) {
  const currency = usePlanStore((s) => s.defaultCurrency);
  if (values.total <= 0) return null;
  return (
    <div>
      <div aria-hidden="true" className="flex h-3 gap-0.5 overflow-hidden rounded">
        {SEGMENTS.map((s) =>
          values[s.key] > 0 ? (
            <div key={s.key} style={{ width: `${(values[s.key] / values.total) * 100}%`, backgroundColor: s.color }} />
          ) : null
        )}
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
        {SEGMENTS.map((s) => (
          <div key={s.key}>
            <dt className="flex items-center gap-1.5 text-muted">
              <span aria-hidden="true" className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: s.color }} />
              {s.label}
            </dt>
            <dd className="font-semibold text-ink tabular-nums">{formatMoney(values[s.key], currency)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
