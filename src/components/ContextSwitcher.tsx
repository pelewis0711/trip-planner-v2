"use client";

// Home city + plan in one control: "Prague · My semester plan".
import { useState } from "react";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { useCustomHomesStore } from "@/lib/store/customHomes";
import { HOMES } from "@/data/homes";
import CityLookup from "./CityLookup";
import OptionList from "./OptionList";
import Icon from "./ui/Icon";
import { usePopover } from "./ui/Menu";

export default function ContextSwitcher({ fullWidth = false }: { fullWidth?: boolean }) {
  const { id, home, name } = useActivePlan();
  const plans = usePlanStore((s) => s.plans);
  const setHome = usePlanStore((s) => s.setHome);
  const switchPlan = usePlanStore((s) => s.switchPlan);
  const customHomes = useCustomHomesStore((s) => s.homes);
  const addHome = useCustomHomesStore((s) => s.addHome);
  const { open, setOpen, root, trigger } = usePopover();
  const [addingCity, setAddingCity] = useState(false);

  // A friend's view-only plan can be compared but not opened.
  const planOptions = Object.values(plans)
    .filter((p) => !p.readOnly)
    .sort((a, b) => b.updated - a.updated)
    .map((p) => ({ value: p.id, label: p.name }));
  const cities = [...new Set([...Object.keys(HOMES), ...Object.keys(customHomes), ...(home ? [home] : [])])];

  function close() {
    setOpen(false);
    setAddingCity(false);
    trigger.current?.focus();
  }

  return (
    <div ref={root} className={`relative ${fullWidth ? "w-full" : "min-w-0"}`}>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Home city ${home || "not set"}, plan ${name}. Change`}
        onClick={() => {
          setAddingCity(false);
          setOpen((o) => !o);
        }}
        className={`btn btn-secondary btn-sm min-w-0 font-normal ${fullWidth ? "w-full justify-between" : "max-w-60"}`}
      >
        <span className="min-w-0 truncate">
          <span className="font-semibold">{home || "Choose a city"}</span>
          <span className="text-muted"> · {name}</span>
        </span>
        <Icon name="chevronDown" className="text-muted" />
      </button>
      {open && (
        <div role="dialog" aria-label="Home city and plan" className={`popover right-0 space-y-2 p-3 ${fullWidth ? "left-0" : "w-72"}`}>
          <section>
            <h2 className="mb-1 text-xs font-semibold text-muted">Home city</h2>
            {addingCity ? (
              <CityLookup
                onCancel={() => setAddingCity(false)}
                onFound={(c) => {
                  addHome(c.city, { lat: c.lat, lon: c.lon, country: c.country });
                  setHome(c.city);
                  close();
                }}
              />
            ) : (
              <>
                <OptionList
                  label="Home city"
                  value={home}
                  options={cities.map((c) => ({ value: c, label: c }))}
                  onChange={(c) => {
                    setHome(c);
                    close();
                  }}
                  searchPlaceholder="Search cities"
                />
                <button type="button" onClick={() => setAddingCity(true)} className="btn btn-quiet btn-sm mt-1">
                  Other city…
                </button>
              </>
            )}
          </section>
          {!addingCity && (
            <section className="border-t border-border pt-2.5">
              <h2 className="mb-1 text-xs font-semibold text-muted">Plan</h2>
              <OptionList
                label="Plan"
                value={id}
                options={planOptions}
                onChange={(p) => {
                  switchPlan(p);
                  close();
                }}
                searchPlaceholder={planOptions.length > 6 ? "Search plans" : undefined}
              />
            </section>
          )}
        </div>
      )}
    </div>
  );
}
