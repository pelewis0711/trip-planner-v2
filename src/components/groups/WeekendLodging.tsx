"use client";
import { useState, useRef } from "react";
import { TRIPS } from "@/data/trips";
import {
  groupLodging,
  safeListingUrl,
  type GroupTrip,
} from "@/lib/social/groups";
import { formatMoney } from "@/lib/calc/currency";
import { usePlanStore } from "@/lib/store/plan";
import { createClient } from "@/lib/supabase/client";
import { groupRpc } from "@/lib/supabase/groups";
import { cardClass, inputClass } from "@/components/social/controls";
import ChatPhoto from "@/components/social/ChatPhoto";
import { resizeChatPhoto } from "@/lib/social/messaging";
import { uploadChatPhoto } from "@/lib/supabase/messaging";
import { useAuthStore } from "@/lib/store/auth";
import { groupsChanged } from "./useGroupData";
const nice = (iso: string) =>
  new Date(iso + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export default function WeekendLodging({
  trip,
  onChange,
}: {
  trip: GroupTrip;
  onChange: () => void;
}) {
  const photoInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const currency = usePlanStore((s) => s.defaultCurrency);
  const n = trip.members.filter((m) => m.status === "going").length;
  const [url, setUrl] = useState(""),
    [title, setTitle] = useState(""),
    [price, setPrice] = useState(""),
    [unit, setUnit] = useState("EUR"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const addDays = (date: string, days: number) => {
    const d = new Date(date + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const estimates = trip.stops.map((s, i) => {
    const offset = trip.stops
      .slice(0, i)
      .reduce((sum, stop) => sum + stop.nights, 0);
    const city = TRIPS.find((t) => t.id === s.tripId);
    const first = addDays(trip.start_date, offset);
    return {
      s,
      city,
      first,
      last: addDays(trip.start_date, offset + s.nights),
    };
  });
  async function save() {
    const safe = safeListingUrl(url);
    if (!safe) {
      setError(
        "Paste the full link to the listing, starting with https://",
      );
      return;
    }
    setBusy(true);
    setError("");
    const client = createClient();
    const expectedUser = useAuthStore.getState().user?.id;
    let path: string | undefined;
    try {
      if (photo)
        path = await uploadChatPhoto(
          client,
          trip.conversation_id,
          await resizeChatPhoto(photo),
        );
      await groupRpc(client, "add_lodging_listing", {
        p_trip: trip.id,
        p_url: safe,
        p_title: title,
        p_price: price ? Number(price) : null,
        p_currency: unit,
        p_photo: path ?? null,
        p_expected_user: expectedUser,
      });
      setPhoto(null);
      if (photoInput.current) photoInput.current.value = "";
      setUrl("");
      setTitle("");
      setPrice("");
      groupsChanged();
      onChange();
    } catch (e) {
      if (path) await client.storage.from("chat-photos").remove([path]);
      setError(e instanceof Error ? e.message : "Could not add listing.");
    } finally {
      setBusy(false);
    }
  }
  async function vote(id: string) {
    setBusy(true);
    setError("");
    try {
      await groupRpc(createClient(), "vote_lodging_listing", {
        p_trip: trip.id,
        p_listing: id,
      });
      groupsChanged();
      onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not vote.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="space-y-4">
      <h2 className="font-heading text-lg font-semibold">
        Lodging for {n} {n === 1 ? "person" : "people"}
      </h2>
      <p className="text-sm text-muted">
        Estimates. Check bed-sharing and mixed rooms with the property.
      </p>
      {!n ? (
        <p className={cardClass}>Choose Going to see estimates.</p>
      ) : !estimates.length ? (
        <p className={cardClass}>
          Add a destination to see estimates and booking links.
        </p>
      ) : (
        estimates.map(({ s, city, first, last }, i) =>
          city ? (
            <section key={i} className="space-y-2">
              <h3 className="font-semibold">
                {city.n}, {s.nights} night{s.nights === 1 ? "" : "s"}, {nice(first)} to {nice(last)}
              </h3>
              {last > trip.end_date && (
                <p className="text-sm text-warning">
                  These nights run past the weekend&apos;s dates. Suggest a change to fix it.
                </p>
              )}
              <div className="grid gap-3 sm:grid-cols-3">
                {groupLodging(
                  city.ci,
                  n,
                  trip.max_per_room,
                  city.n,
                  first,
                  last,
                  s.nights,
                ).map((l) => (
                  <article key={l.label} className={`${cardClass} space-y-2`}>
                    <h4 className="font-semibold">{l.label}</h4>
                    <p className="text-xs text-muted">
                      {l.units === 1 ? `1 ${l.unitLabel.replace(/^bedrooms/, "bedroom").replace(/^(bed|room)s$/, "$1")}` : `${l.units} ${l.unitLabel}`}
                    </p>
                    <p className="font-semibold">
                      {formatMoney(l.perPerson, currency)} per person
                    </p>
                    <p className="text-sm">
                      {formatMoney(l.total, currency)} for {n}
                    </p>
                    <a
                      href={l.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-secondary btn-sm"
                      aria-label={`Browse ${l.label.toLowerCase()} stays in ${city.n}`}
                    >
                      Browse
                    </a>
                  </article>
                ))}
              </div>
            </section>
          ) : (
            <p key={i}>This destination is no longer in the catalog.</p>
          ),
        )
      )}
      <section className={`${cardClass} space-y-3`}>
        <h3 className="font-heading text-lg font-semibold">Shortlist</h3>
        <p className="text-sm text-muted">
          Add places you like. Everyone gets one vote and can change it.
        </p>
        {trip.shortlist.map((l) => (
          <article
            key={l.id}
            className="flex flex-wrap items-center gap-3 border-b border-border py-3"
          >
            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-primary-soft">
              {l.thumbnail_path ? (
                <ChatPhoto path={l.thumbnail_path} />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex h-full items-center justify-center text-xs text-muted"
                >
                  No photo
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <a
                className="break-words font-semibold underline"
                href={safeListingUrl(l.url) ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
              >
                {l.title}
              </a>
              <p className="text-xs text-muted">
                {l.nightly_price
                  ? `${l.currency} ${l.nightly_price} a night`
                  : "No price added"}{" "}
                · {l.votes} vote{l.votes === 1 ? "" : "s"}
              </p>
            </div>
            <button
              disabled={busy}
              className={`btn btn-md ${l.my_vote ? "btn-primary" : "btn-secondary"}`}
              aria-pressed={l.my_vote}
              onClick={() => void vote(l.id)}
            >
              {l.my_vote ? "Voted" : "Vote"}
            </button>
          </article>
        ))}
        <details className="disclosure">
        <summary className="btn btn-secondary btn-md w-fit">Add a place</summary>
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <label className="block text-sm">
            Listing link
            <input
              required
              type="url"
              maxLength={2048}
              placeholder="https://…"
              className={inputClass}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <label className="block text-sm">
            Listing name
            <input
              required
              maxLength={100}
              className={inputClass}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm">
              Price a night, whole place (optional)
              <input
                type="number"
                min="0.01"
                max="9999999999.99"
                step="0.01"
                className={inputClass}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <label className="text-sm">
              Currency
              <select
                className={inputClass}
                value={unit}
                onChange={(e) => setUnit(e.target.value)}
              >
                {["EUR", "USD", "GBP"].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="block text-sm">
            Photo (optional)
            <input
              ref={photoInput}
              className="mt-2 block min-h-11 w-full"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            />
          </label>
          <p className="text-xs text-muted">
            The photo also appears in this weekend’s chat.
          </p>
          <button disabled={busy} className="btn btn-secondary btn-md">
            {busy ? "Adding…" : "Add to shortlist"}
          </button>
        </form>
        </details>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </section>
    </section>
  );
}
