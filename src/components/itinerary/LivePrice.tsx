"use client";

import { usePlanStore } from "@/lib/store/plan";
import { formatMoney } from "@/lib/calc/currency";
import Icon from "@/components/ui/Icon";

function timeAgo(checkedAtIso: string): string {
  const hr = Math.round((Date.now() - new Date(checkedAtIso).getTime()) / 3_600_000);
  if (hr < 1) return "just now";
  if (hr < 24) return `${hr}h ago`;
  return `${Math.round(hr / 24)}d ago`;
}

/** A fetched price with its age and a refresh button. Shared by the flight
 * and hotel versions, which decide what to fetch. */
export default function LivePrice({
  price,
  detail,
  checkedAt,
  loading,
  onRefresh,
  label,
}: {
  price: number;
  detail?: string | null;
  checkedAt: string;
  loading: boolean;
  onRefresh: () => void;
  label: string;
}) {
  const currency = usePlanStore((s) => s.defaultCurrency);
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-xs text-muted">
      <span className="font-semibold text-success">Live {formatMoney(price, currency)}</span>
      {detail && <span>{detail}</span>}
      <span>checked {timeAgo(checkedAt)}</span>
      <button type="button" onClick={onRefresh} disabled={loading} className="flex h-6 w-6 items-center justify-center hover:text-primary disabled:opacity-50 pointer-coarse:h-10 pointer-coarse:w-10" aria-label={label}>
        <Icon name="refresh" size={13} />
      </button>
    </span>
  );
}
