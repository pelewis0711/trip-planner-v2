"use client";

// "My city isn't in the list": type any city, look it up, and if nothing is
// found, enter where it is by hand. Shared by the header's switcher and the
// setup/settings form.
import { useId, useState } from "react";
import { HOMES } from "@/data/homes";
import { EUROPEAN_CITIES } from "@/data/europeanCities";
import { lookupCity } from "@/lib/resolveHome";

export interface FoundCity {
  city: string;
  country: string;
  lat: number;
  lon: number;
}

const SUGGESTIONS = [...Object.keys(HOMES), ...Object.keys(EUROPEAN_CITIES)];

export default function CityLookup({ onFound, onCancel }: { onFound: (c: FoundCity) => void; onCancel: () => void }) {
  const listId = useId();
  const [city, setCity] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [country, setCountry] = useState("");
  const [lat, setLat] = useState("");
  const [lon, setLon] = useState("");

  async function find() {
    const q = city.trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    const result = await lookupCity(q);
    setBusy(false);
    if ("error" in result) {
      setError(result.error);
      return;
    }
    onFound({ city: result.city, country: result.country, lat: result.lat, lon: result.lon });
  }

  const latN = Number(lat);
  const lonN = Number(lon);
  const manualOk =
    !!city.trim() && lat !== "" && lon !== "" && Math.abs(latN) <= 90 && Math.abs(lonN) <= 180;

  return (
    <div className="space-y-2">
      <label className="block text-sm font-medium text-ink">
        City
        <input
          autoFocus
          type="text"
          list={listId}
          value={city}
          onChange={(e) => {
            setCity(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            void find();
          }}
          className="field mt-1 w-full font-normal"
        />
      </label>
      <datalist id={listId}>
        {SUGGESTIONS.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <div className="flex gap-2">
        <button type="button" onClick={() => void find()} disabled={busy || !city.trim()} className="btn btn-primary btn-sm">
          {busy ? "Looking…" : "Use this city"}
        </button>
        <button type="button" onClick={onCancel} className="btn btn-quiet btn-sm">
          Back to list
        </button>
      </div>
      {error && (
        <div className="space-y-2 border-t border-border pt-2 text-sm">
          <p role="alert" className="text-danger">{error}</p>
          <p className="text-muted">Pick the nearest city from the list, or enter its map coordinates:</p>
          <div className="grid grid-cols-2 gap-2">
            <input type="number" step="any" value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" aria-label="Latitude" className="field field-sm min-w-0" />
            <input type="number" step="any" value={lon} onChange={(e) => setLon(e.target.value)} placeholder="Longitude" aria-label="Longitude" className="field field-sm min-w-0" />
            <input type="text" value={country} onChange={(e) => setCountry(e.target.value)} placeholder="Country (for Schengen days)" aria-label="Country" className="field field-sm col-span-2 min-w-0" />
          </div>
          <button
            type="button"
            disabled={!manualOk}
            onClick={() => onFound({ city: city.trim(), country: country.trim(), lat: latN, lon: lonN })}
            className="btn btn-secondary btn-sm"
          >
            Use coordinates
          </button>
        </div>
      )}
    </div>
  );
}
