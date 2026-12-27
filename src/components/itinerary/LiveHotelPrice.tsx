"use client";

import { useEffect } from "react";
import { useLiveHotelPriceStore, hotelKey } from "@/lib/store/liveHotelPrices";
import LivePrice from "./LivePrice";

/** Same as LiveFlightPrice, for hotels. Only used for the private-room and
 * boutique tiers; hostels and Airbnb have no live source. */
export default function LiveHotelPrice({
  city,
  checkIn,
  checkOut,
  guests,
  tier,
}: {
  city: string;
  checkIn: string | null;
  checkOut: string | null;
  guests: number;
  tier: "private" | "boutique";
}) {
  const key = checkIn && checkOut ? hotelKey(city, checkIn, checkOut, guests, tier) : null;

  const fetchPrice = useLiveHotelPriceStore((s) => s.fetchPrice);
  const live = useLiveHotelPriceStore((s) => (key ? s.prices[key] : undefined));
  const loading = useLiveHotelPriceStore((s) => (key ? (s.loading[key] ?? false) : false));

  useEffect(() => {
    if (checkIn && checkOut) fetchPrice(city, checkIn, checkOut, guests, tier);
  }, [city, checkIn, checkOut, guests, tier, fetchPrice]);

  if (!checkIn || !checkOut || !live || live.unavailable || live.price === null) return null;

  return (
    <LivePrice
      price={live.price}
      detail={live.hotelName}
      checkedAt={live.checkedAt}
      loading={loading}
      onRefresh={() => fetchPrice(city, checkIn, checkOut, guests, tier, { refresh: true })}
      label={`Refresh live hotel price in ${city}`}
    />
  );
}
