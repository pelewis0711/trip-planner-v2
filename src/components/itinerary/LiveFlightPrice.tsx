"use client";

import { useEffect } from "react";
import { iataFor } from "@/lib/calc/livePricing";
import { useLivePriceStore, legKey } from "@/lib/store/livePrices";
import { iso } from "@/lib/calc/dates";
import LivePrice from "./LivePrice";

/** Fetches one flight leg's live price and shows it once there is one. With no
 * fare or no mapped airport it shows nothing: the estimate already on the page
 * is the number to use. */
export default function LiveFlightPrice({ from, to, date }: { from: string; to: string; date: Date | null }) {
  const origin = iataFor(from);
  const destination = iataFor(to);
  const dateStr = date ? iso(date) : null;
  const key = origin && destination && dateStr ? legKey(origin, destination, dateStr) : null;

  const fetchPrice = useLivePriceStore((s) => s.fetchPrice);
  const live = useLivePriceStore((s) => (key ? s.prices[key] : undefined));
  const loading = useLivePriceStore((s) => (key ? (s.loading[key] ?? false) : false));

  useEffect(() => {
    if (origin && destination && dateStr) fetchPrice(origin, destination, dateStr);
  }, [origin, destination, dateStr, fetchPrice]);

  if (!origin || !destination || !dateStr || !live || live.price === null) return null;

  return (
    <LivePrice
      price={live.price}
      checkedAt={live.checkedAt}
      loading={loading}
      onRefresh={() => fetchPrice(origin, destination, dateStr, { refresh: true })}
      label={`Refresh live fare from ${from} to ${to}`}
    />
  );
}
