"use client";

import { usePlanStore } from "@/lib/store/plan";
import { formatMoney } from "@/lib/calc/currency";

/** Tells a student when an edit of theirs clashed with one made somewhere else
 * (a friend in a shared plan, or their own other device). Stays until dismissed,
 * reloads included: a change that wasn't kept must never go unmentioned. */
export default function MergeNotices() {
  const notices = usePlanStore((s) => s.mergeNotices);
  const plans = usePlanStore((s) => s.plans);
  const currency = usePlanStore((s) => s.defaultCurrency);
  const dismiss = usePlanStore((s) => s.dismissMergeNotices);

  if (!notices.length) return null;
  const clashes = notices.filter((n) => !n.unreadable);
  const names = [...new Set(clashes.map((n) => plans[n.planId]?.name).filter(Boolean))];

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-3 sm:px-6">
      <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-border bg-surface p-4 text-sm text-ink">
        <div className="min-w-0">
          <p className="font-semibold">
            {clashes.length ? `${names.join(" and ") || "Your plan"} was edited in two places at once` : "A plan couldn't be read"}
          </p>
          <ul className="mt-1 max-h-48 list-disc space-y-1 overflow-y-auto pl-4 break-words">
            {notices.map((n, i) => (
              <li key={i}>
                {n.text}
                {n.usd !== undefined && ` Yours was ${formatMoney(n.usd, currency)}.`}
              </li>
            ))}
          </ul>
        </div>
        <button type="button" onClick={dismiss} className="btn btn-quiet btn-sm shrink-0">
          Got it
        </button>
      </div>
    </div>
  );
}
