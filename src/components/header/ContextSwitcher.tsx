"use client";

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { ComboboxList, type ComboboxOption } from "../Combobox";
import { useDropdown } from "./useDropdown";

// One trigger ("Prague · My semester plan") replacing the separate Home and
// Plan pickers. The panel shows both lists, each the same searchable
// ComboboxList the old pickers used. Presentation only: every change goes
// through the handlers Header passes in (setHome, switchPlan, setAddingCity).
export default function ContextSwitcher({
  home,
  homeOptions,
  onHomeChange,
  onOtherCity,
  addingCity,
  addCityForm,
  planId,
  planOptions,
  onPlanChange,
  fullWidth = false,
}: {
  home: string;
  homeOptions: ComboboxOption[];
  onHomeChange: (city: string) => void;
  onOtherCity: () => void;
  addingCity: boolean;
  addCityForm: ReactNode;
  planId: string;
  planOptions: ComboboxOption[];
  onPlanChange: (id: string) => void;
  fullWidth?: boolean;
}) {
  const { open, setOpen, close, rootRef, triggerRef } = useDropdown({ focusFirstItem: false });
  const homeLabel = homeOptions.find((o) => o.value === home)?.label ?? (home || "Choose a city");
  const planLabel = planOptions.find((o) => o.value === planId)?.label ?? "Plan";

  return (
    <div ref={rootRef} className={`relative min-w-0 ${fullWidth ? "w-full" : "max-w-[15rem]"}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls="context-switcher-panel"
        aria-label={`Home city ${homeLabel}, plan ${planLabel}. Change`}
        title={`${homeLabel} · ${planLabel}`}
        onClick={() => setOpen((o) => !o)}
        className={`hdr-ctl hdr-ctl-outline ${
          fullWidth ? "hdr-ctl-spread w-full" : "max-w-full"
        }`}
      >
        <span className="min-w-0 truncate">
          <span className="font-medium">{homeLabel}</span>
          <span className="text-muted"> · </span>
          <span className="font-normal">{planLabel}</span>
        </span>
        <ChevronDown
          size={16}
          aria-hidden
          className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          id="context-switcher-panel"
          role="dialog"
          aria-label="Home city and plan"
          className={`hdr-menu flex flex-col gap-3 p-3 [&_.combobox-options]:max-h-44 ${
            fullWidth ? "inset-x-0" : "right-0 w-80"
          }`}
        >
          <section aria-labelledby="ctx-home-heading">
            <h2 id="ctx-home-heading" className="mb-1.5 px-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
              Home city
            </h2>
            {addingCity ? (
              addCityForm
            ) : (
              <ComboboxList
                label="Home city"
                value={home}
                options={homeOptions}
                onChange={(v) => {
                  onHomeChange(v);
                  close();
                }}
                searchPlaceholder="Search cities…"
                specialOption={{ label: "Other city…", onSelect: onOtherCity }}
                autoFocus
              />
            )}
          </section>
          <section aria-labelledby="ctx-plan-heading" className="border-t border-border pt-3">
            <h2 id="ctx-plan-heading" className="mb-1.5 px-1 text-[11px] font-semibold tracking-wide text-muted uppercase">
              Plan
            </h2>
            <ComboboxList
              label="Plan"
              value={planId}
              options={planOptions}
              onChange={(v) => {
                onPlanChange(v);
                close();
              }}
              searchPlaceholder="Search plans…"
            />
          </section>
        </div>
      )}
    </div>
  );
}
