"use client";

import Link from "next/link";
import type { Slot } from "@/data/slots";
import type { Placement, SlotActuals } from "@/lib/calc/types";
import type { PlannerCtx } from "@/lib/calc/context";
import { actualEntered, blendedSlot, slotActuals, slotCosts, tripPriceRange } from "@/lib/calc/costs";
import { pickedActivities } from "@/lib/calc/activities";
import { slotWarnings } from "@/lib/calc/warnings";
import { daysOf, foodTiers, lodgingTiers } from "@/lib/calc/cost";
import { iso, legDateFor, niceDay, slotYear, stopDates } from "@/lib/calc/dates";
import type { SemesterConfig } from "@/lib/calc/semester";
import {
  airbnbUrl,
  bookingComUrl,
  getYourGuideUrl,
  googleFlightsUrl,
  hostelworldUrl,
  mapsBestDishUrl,
  STATIC_LINKS,
  tiqetsUrl,
  timingTip,
  viatorUrl,
} from "@/lib/calc/booking";
import { usePlanStore } from "@/lib/store/plan";
import { liveSlotCosts } from "@/lib/calc/livePricing";
import { useLivePriceStore } from "@/lib/store/livePrices";
import { formatMoney, fromInput, toInput } from "@/lib/calc/currency";
import LiveFlightPrice from "./LiveFlightPrice";
import LiveHotelPrice from "./LiveHotelPrice";

/** One planned weekend: what each part costs, a field to record the real
 * price beside its estimate, and the links to book it. */
export default function SlotItinerary({
  slot,
  placement,
  ctx,
  travelers,
  semester,
  useLive = false,
}: {
  slot: Slot;
  placement: Placement;
  ctx: PlannerCtx;
  travelers: number;
  semester?: SemesterConfig;
  useLive?: boolean;
}) {
  const year = slotYear(slot, semester);
  const setActual = usePlanStore((s) => s.setActual);
  const currency = usePlanStore((s) => s.defaultCurrency);
  const money = (n: number) => formatMoney(n, currency);
  const livePrices = useLivePriceStore((s) => s.prices);

  const stops = placement.stops;
  const costs = useLive
    ? liveSlotCosts(slot.id, slot, stops, ctx, semester, livePrices, travelers)
    : { ...slotCosts(slot.id, stops, ctx, travelers), liveLegIndexes: new Set<number>() };
  const warnings = slotWarnings(slot, stops, costs.legs, ctx.tripOf, year);
  const sd = stopDates(slot, stops, year);
  const multi = stops.length > 1;
  const actuals = slotActuals(placement);
  const diff = actualEntered(placement) ? blendedSlot(slot.id, placement, ctx, travelers) - costs.total : null;

  const cities = stops.flatMap((st, i) => {
    const t = ctx.tripOf(st.tripId);
    return t ? [{ st, t, d: sd[i], range: tripPriceRange(t, ctx, { travelers, nights: st.nights, slotId: slot.id }) }] : [];
  });
  const legs = costs.legs.map((l, i) => ({ ...l, d: legDateFor(sd, stops.length, costs.legs.length, i) }));
  const flights = legs.filter((l) => l.mode === "flight");
  const trains = legs.filter((l) => l.mode === "train/bus");
  const stays = cities.filter((c) => c.st.nights > 0);
  const dishes = cities.flatMap(({ st, t }) => t.f.filter((_, i) => st.sig[i]).map(([name]) => ({ name, city: t.n })));

  const column = (key: keyof SlotActuals, title: string, estimate: number, body: React.ReactNode) => (
    <div className="flex flex-col">
      <h4 className="flex justify-between gap-2 border-b border-border pb-1.5 font-semibold text-ink">
        {title} <span className="tabular-nums">{money(estimate)}</span>
      </h4>
      <div className="flex-1 space-y-1 py-2">{body}</div>
      <label className="flex items-center justify-between gap-2 text-muted">
        Booked for
        <input
          type="number"
          inputMode="decimal"
          min={0}
          step="any"
          value={toInput(actuals[key], currency)}
          onChange={(e) => setActual(slot.id, key, fromInput(e.target.value, currency))}
          aria-label={`Price you booked ${title.toLowerCase()} for, ${slot.label}`}
          className="field field-sm w-24 text-right tabular-nums"
        />
      </label>
    </div>
  );
  const row = (key: React.Key, label: React.ReactNode, value: React.ReactNode, note?: React.ReactNode) => (
    <div key={key}>
      <div className="flex justify-between gap-3">
        <span className="text-ink">{label}</span>
        <span className="shrink-0 text-muted tabular-nums">{value}</span>
      </div>
      {note && <div className="text-xs text-muted">{note}</div>}
    </div>
  );

  return (
    <article id={`trip-${slot.id}`} className="scroll-mt-20 break-inside-avoid rounded-card border border-border bg-surface p-4 sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="font-heading text-lg leading-tight font-semibold text-ink">{cities.map((c) => c.t.n).join(" → ")}</h3>
          <p className="mt-0.5 text-sm text-muted">
            {slot.label}, {slot.date}
            {travelers > 1 && ` · ${travelers} travelers`}
            {" · "}
            <Link href={`/calendar?slot=${slot.id}`} className="link print:hidden">Edit</Link>
          </p>
        </div>
        <p className="shrink-0 text-right">
          <span className="text-lg font-semibold text-ink tabular-nums">{money(costs.total)}</span>
          {travelers > 1 && <span className="block text-sm text-muted tabular-nums">{money(costs.total * travelers)} for {travelers}</span>}
          {costs.liveLegIndexes.size > 0 && <span className="block text-xs font-semibold text-success">includes live fares</span>}
          {diff !== null && Math.round(diff) !== 0 && (
            <span className={`block text-sm ${diff > 0 ? "text-danger" : "text-success"}`}>
              booked {money(Math.abs(diff))} {diff > 0 ? "over" : "under"} estimate
            </span>
          )}
        </p>
      </div>

      {warnings.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm">
          {warnings.map((w, i) => (
            <li key={i} className={w.lv === "red" ? "text-danger" : "text-warning"}>{w.msg}</li>
          ))}
        </ul>
      )}

      <div className="mt-4 grid grid-cols-1 gap-x-6 gap-y-5 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {column("tr", "Travel", costs.travel,
          legs.map((l, i) => row(i, `${l.from} → ${l.to}`, money(l.cost), [l.mode === "train/bus" ? "train or bus" : l.mode, l.note].filter(Boolean).join(", ")))
        )}
        {column("lo", "Lodging", costs.lodg,
          cities.map(({ st, t, d }, i) => {
            if (st.nights === 0) return row(i, multi ? `${t.n}, day trip` : "Day trip", money(0));
            const [name, price] = lodgingTiers(t.ci, travelers)[st.l];
            return (
              <div key={i}>
                {row(i, multi ? `${t.n}, ${st.nights} night${st.nights > 1 ? "s" : ""}` : `${name}, ${st.nights} night${st.nights > 1 ? "s" : ""}`, money(price * st.nights), multi ? name : undefined)}
                {(st.l === 2 || st.l === 3) && (
                  <LiveHotelPrice city={t.n} checkIn={d ? iso(d.in) : null} checkOut={d ? iso(d.out) : null} guests={travelers} tier={st.l === 2 ? "private" : "boutique"} />
                )}
              </div>
            );
          })
        )}
        {column("fo", "Food", costs.food, (
          <>
            {cities.map(({ st, t }, i) => {
              const [name, price] = foodTiers(t.ci)[st.fd];
              const days = daysOf(st.nights);
              return row(i, multi ? `${t.n}, ${days} days` : `${name}, ${days} day${days > 1 ? "s" : ""}`, money(price * days), multi ? name : undefined);
            })}
            {dishes.length > 0 && (
              <p className="pt-1 text-muted">
                Try:{" "}
                {dishes.map(({ name, city }, i) => (
                  <span key={`${city}-${name}`}>
                    {i > 0 && ", "}
                    <a href={mapsBestDishUrl(name, city)} target="_blank" rel="noopener noreferrer" className="link">{name}</a>
                  </span>
                ))}
              </p>
            )}
          </>
        ))}
        {column("ac", "Activities", costs.act,
          cities.map(({ st, t, range }, i) => {
            const picked = pickedActivities(t, st.act);
            return (
              <div key={i} className="space-y-1">
                {multi && <p className="text-xs font-semibold text-muted">{t.n}</p>}
                {picked.length === 0 && <p className="text-muted">None picked</p>}
                {picked.map((p) =>
                  row(p.id, p.listed ? p.name : <span className="italic">{p.name} (no longer listed)</span>, p.price ? money(p.price) : p.listed ? "free" : "—")
                )}
                <p className="text-xs text-muted">Any picks: {money(range.floor)}–{money(range.ceiling)}</p>
              </div>
            );
          })
        )}
      </div>

      <section aria-label="Booking links" className="mt-5 border-t border-border pt-3 text-sm">
        <h4 className="font-semibold text-ink">Book</h4>
        <p className="text-muted">{timingTip(slot)}</p>
        <dl className="mt-2 grid gap-x-4 gap-y-2 sm:grid-cols-[6rem_1fr] sm:gap-y-1.5">
          {flights.length > 0 && (
            <BookRow title="Flights">
              {flights.map((l, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-2">
                  <Ext href={googleFlightsUrl(l.from, l.to, l.d)}>
                    {l.from} to {l.to}{l.d ? `, ${niceDay(l.d)}` : ""}
                  </Ext>
                  <LiveFlightPrice from={l.from} to={l.to} date={l.d} />
                </div>
              ))}
              <Links lead="Also" links={[["Skyscanner", STATIC_LINKS.skyscanner], ["Kiwi", STATIC_LINKS.kiwi], ["Ryanair", STATIC_LINKS.ryanair], ["Wizz Air", STATIC_LINKS.wizzair]]} />
            </BookRow>
          )}
          {trains.length > 0 && (
            <BookRow title="Trains, buses">
              <Links
                lead={trains.map((l) => `${l.from} to ${l.to}${l.d ? `, ${niceDay(l.d)}` : ""}`).join("; ")}
                links={[["Omio", STATIC_LINKS.omio], ["Trainline", STATIC_LINKS.trainline], ["FlixBus", STATIC_LINKS.flixbus]]}
              />
            </BookRow>
          )}
          {stays.length > 0 && (
            <BookRow title="Stays">
              {stays.map(({ t, d }, i) => {
                const a = iso(d.in);
                const b = iso(d.out);
                return (
                  <Links
                    key={i}
                    lead={`${t.n}, ${niceDay(d.in)} to ${niceDay(d.out)}`}
                    links={[["Hostelworld", hostelworldUrl(t.n, a, b, travelers)], ["Booking.com", bookingComUrl(t.n, a, b, travelers)], ["Airbnb", airbnbUrl(t.n, a, b, travelers)]]}
                  />
                );
              })}
            </BookRow>
          )}
          <BookRow title="Tickets">
            {cities.map(({ t }, i) => (
              <Links key={i} lead={t.n} links={[["GetYourGuide", getYourGuideUrl(t.n)], ["Viator", viatorUrl(t.n)], ["Tiqets", tiqetsUrl(t.n)]]} />
            ))}
          </BookRow>
        </dl>
      </section>
    </article>
  );
}

function BookRow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted">{title}</dt>
      <dd className="space-y-1 text-ink">{children}</dd>
    </>
  );
}

function Links({ lead, links }: { lead: string; links: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-x-3 gap-y-1">
      <span>{lead}:</span>
      {links.map(([label, href]) => (
        <Ext key={label} href={href}>{label}</Ext>
      ))}
    </div>
  );
}

function Ext({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="link pointer-coarse:py-1.5">
      {children}
    </a>
  );
}
