"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { usePlanReady } from "@/lib/store/usePlanReady";
import { sharedDaysWarning } from "@/lib/calc/changeSemester";
import { DEFAULT_SEMESTER, getSlotsForPlan } from "@/lib/calc/semester";
import { nightsLeft, slotYear } from "@/lib/calc/dates";
import { cutNotice } from "@/lib/calc/warnings";
import { makeCtx } from "@/lib/calc/context";
import { travelersFor } from "@/lib/calc/costs";
import { schengenDays, schengenStatus } from "@/lib/calc/schengen";
import CalendarGroupTrips from "@/components/groups/CalendarGroupTrips";
import TripTray from "@/components/calendar/TripTray";
import SlotCard from "@/components/calendar/SlotCard";
import MonthGrid from "@/components/calendar/MonthGrid";
import EditModal from "@/components/calendar/EditModal";
import SetupPrompt from "@/components/onboarding/SetupPrompt";
import Icon from "@/components/ui/Icon";
import Menu from "@/components/ui/Menu";
import PageHeader from "@/components/ui/PageHeader";
import PageSkeleton from "@/components/ui/PageSkeleton";

export default function CalendarPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Calendar />
    </Suspense>
  );
}

function Calendar() {
  // ?slot=<id> opens that weekend's editor (links from Trips and Itinerary);
  // ?view=month keeps the month view across a refresh.
  const searchParams = useSearchParams();
  const ready = usePlanReady();
  const activePlan = useActivePlan();
  const { home, bag, placements, semester } = activePlan;
  const slots = useMemo(() => getSlotsForPlan(activePlan), [activePlan]);
  const addStop = usePlanStore((s) => s.addStop);
  const removeStop = usePlanStore((s) => s.removeStop);
  const clearAll = usePlanStore((s) => s.clearAll);
  const addSlot = usePlanStore((s) => s.addSlot);
  const renameSlot = usePlanStore((s) => s.renameSlot);
  const updateSlotDates = usePlanStore((s) => s.updateSlotDates);
  const updateSlotNote = usePlanStore((s) => s.updateSlotNote);
  const deleteSlot = usePlanStore((s) => s.deleteSlot);
  const studyingInEurope = usePlanStore((s) => s.defaultStudyingInEurope);

  const [view, setView] = useState<"weekend" | "month">(() => (searchParams.get("view") === "month" ? "month" : "weekend"));
  const [editingSlotId, setEditingSlotId] = useState<string | null>(() => searchParams.get("slot"));
  // Two ways to place a trip: trip first (armed, then choose a weekend) or
  // weekend first (target, then choose a trip). Only one is ever set.
  const [armedId, setArmedId] = useState<string | null>(null);
  const [targetId, setTargetId] = useState<string | null>(null);
  const [trayOpen, setTrayOpen] = useState(false);
  const [editDates, setEditDates] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const tray = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (view === "month") params.set("view", view);
    if (editingSlotId) params.set("slot", editingSlotId);
    const search = params.toString();
    window.history.replaceState(null, "", search ? `?${search}` : window.location.pathname);
  }, [view, editingSlotId]);

  const waiting = !!armedId || !!targetId;
  useEffect(() => {
    if (!waiting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setArmedId(null);
      setTargetId(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [waiting]);

  const ctx = useMemo(() => makeCtx(home, bag), [home, bag]);

  if (!ready) return <PageSkeleton />;
  if (!home && !semester) {
    return <SetupPrompt>Your calendar fills in with every free weekend and break in your semester.</SetupPrompt>;
  }

  const slotOf = (id: string | null) => (id ? slots.find((s) => s.id === id) : undefined);
  const hasStops = (id: string) => (placements[id]?.stops.length ?? 0) > 0;
  const filled = slots.filter((s) => hasStops(s.id)).length;
  const schDays = schengenDays(placements, home, ctx.tripOf);
  const schStatus = schengenStatus(schDays);

  function place(slotId: string, tripId: string) {
    const slot = slotOf(slotId);
    const trip = ctx.tripOf(tripId);
    if (slot && trip) {
      const fits = Math.min(trip.g, nightsLeft(slot, placements[slotId]?.stops ?? []));
      setNotice(cutNotice(trip.n, trip.g, fits, slot));
    }
    addStop(slotId, tripId);
    setArmedId(null);
    setTargetId(null);
    setTrayOpen(false);
  }
  function pickTrip(tripId: string) {
    if (targetId) {
      place(targetId, tripId);
      return;
    }
    setArmedId((cur) => (cur === tripId ? null : tripId));
    setTrayOpen(false); // collapsed on phones so the weekends are visible
  }
  function pickSlot(slotId: string) {
    if (armedId) {
      place(slotId, armedId);
      return;
    }
    if (targetId === slotId) {
      setTargetId(null);
      return;
    }
    setTargetId(slotId);
    setTrayOpen(true);
    // On phones the list sits above the weekends; bring it into view.
    requestAnimationFrame(() => {
      if (window.matchMedia("(max-width: 1023px)").matches) tray.current?.scrollIntoView({ block: "start" });
    });
  }
  // In the month grid a planned weekend opens its editor.
  const pickDay = (slotId: string) => (!armedId && hasStops(slotId) ? setEditingSlotId(slotId) : pickSlot(slotId));

  const editingSlot = editingSlotId && hasStops(editingSlotId) ? slotOf(editingSlotId) : undefined;
  const target = slotOf(targetId);

  return (
    <div className="page">
      <PageHeader
        title="Calendar"
        meta={
          <>
            {filled} of {slots.length} planned
            {filled > 0 && studyingInEurope && (
              <span className={schStatus === "red" ? "font-semibold text-danger" : schStatus === "amber" ? "font-semibold text-warning" : ""}>
                {" "}· {schDays} of 90 Schengen days
              </span>
            )}
          </>
        }
        actions={
          <>
            <div className="segmented" role="group" aria-label="View">
              {(["weekend", "month"] as const).map((v) => (
                <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>
                  {v === "weekend" ? "Weekends" : "Months"}
                </button>
              ))}
            </div>
            {editDates ? (
              <button type="button" onClick={() => { setEditDates(false); setAdding(false); }} className="btn btn-primary btn-sm">
                Done
              </button>
            ) : (
              <Menu
                label="Calendar options"
                className="btn btn-secondary btn-icon"
                items={[
                  { label: "Edit weekends and dates", onSelect: () => { setView("weekend"); setEditDates(true); } },
                  {
                    label: "Remove all trips",
                    danger: true,
                    disabled: filled === 0,
                    onSelect: () => confirm(`Remove all trips from ${filled} weekend${filled > 1 ? "s" : ""}?`) && clearAll(),
                  },
                ]}
              >
                <Icon name="more" />
              </Menu>
            )}
          </>
        }
      />

      <CalendarGroupTrips />

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[17rem_1fr]">
        <div ref={tray} className="scroll-mt-20">
          <button
            type="button"
            onClick={() => {
              setTrayOpen((o) => !o);
              setTargetId(null);
            }}
            aria-expanded={trayOpen}
            className="btn btn-secondary btn-md mb-2 w-full lg:hidden"
          >
            {trayOpen ? "Hide trips" : "Browse trips to add"}
          </button>
          <div className={trayOpen ? "" : "hidden lg:block"}>
            <TripTray home={home} armedId={armedId} targetLabel={target?.label ?? null} onPick={pickTrip} />
          </div>
        </div>

        <div>
          {notice && (
            <div role="status" className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-warning/10 py-1.5 pr-2 pl-4 text-sm text-warning">
              {notice}
              <button type="button" onClick={() => setNotice(null)} className="btn btn-sm">
                OK
              </button>
            </div>
          )}
          {armedId && (
            <div role="status" className="sticky top-[4.5rem] z-10 mb-3 flex items-center justify-between gap-3 rounded-lg bg-primary py-1.5 pr-2 pl-4 text-sm font-medium text-white">
              Choose a weekend for {ctx.tripOf(armedId)?.n}
              <button type="button" onClick={() => setArmedId(null)} className="btn btn-sm hover:bg-white/15">
                Cancel
              </button>
            </div>
          )}
          {view === "weekend" ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {slots.map((slot) => (
                <SlotCard
                  key={slot.id}
                  slot={slot}
                  year={slotYear(slot, semester)}
                  sharedDays={sharedDaysWarning(slot, slots, placements, semester ?? DEFAULT_SEMESTER)}
                  placement={placements[slot.id]}
                  ctx={ctx}
                  travelers={travelersFor(placements[slot.id], activePlan.defaultTravelers ?? 1)}
                  armed={!!armedId}
                  targeted={targetId === slot.id}
                  editMode={editDates}
                  onActivate={() => pickSlot(slot.id)}
                  onDropTrip={(tripId) => place(slot.id, tripId)}
                  onEdit={() => setEditingSlotId(slot.id)}
                  onRemoveStop={(idx) => removeStop(slot.id, idx)}
                  onRename={(label) => renameSlot(slot.id, label)}
                  onUpdateDates={(start, end) => updateSlotDates(slot.id, start, end)}
                  onUpdateNote={(note) => updateSlotNote(slot.id, note)}
                  onDelete={() => deleteSlot(slot.id)}
                />
              ))}
              {editDates &&
                (adding ? (
                  <NewSlotForm
                    min={semester?.start ?? "2027-01-01"}
                    onCancel={() => setAdding(false)}
                    onAdd={(label, start, end) => {
                      addSlot(label, start, end, "weekend");
                      setAdding(false);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className="flex min-h-28 items-center justify-center gap-1.5 rounded-card border border-dashed border-border-strong text-sm font-semibold text-primary hover:border-primary hover:bg-primary-soft"
                  >
                    <Icon name="plus" size={14} /> Add dates
                  </button>
                ))}
            </div>
          ) : (
            <MonthGrid
              slots={slots}
              placements={placements}
              armed={!!armedId}
              targetId={targetId}
              semester={semester}
              tripName={(id) => ctx.tripOf(id)?.n ?? "?"}
              onActivate={pickDay}
              onDropTrip={place}
            />
          )}
        </div>
      </div>

      {editingSlot && <EditModal slot={editingSlot} ctx={ctx} year={slotYear(editingSlot, semester)} onClose={() => setEditingSlotId(null)} />}
    </div>
  );
}

function NewSlotForm({
  min,
  onAdd,
  onCancel,
}: {
  min: string;
  onAdd: (label: string, start: [number, number], end: [number, number]) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState("");
  const [start, setStart] = useState(min);
  const [end, setEnd] = useState(min);
  // from the end: a mistyped year can be longer than four digits
  const md = (v: string): [number, number] => [Number(v.slice(-5, -3)), Number(v.slice(-2))];
  return (
    <form
      className="space-y-2 rounded-card border border-border bg-surface p-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd(label.trim() || "Free days", md(start), md(end));
      }}
    >
      <input autoFocus value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name, e.g. Long weekend" aria-label="Name" className="field field-sm w-full" />
      <div className="grid grid-cols-2 gap-2">
        <input
          required
          type="date"
          aria-label="Starts"
          value={start}
          onChange={(e) => {
            setStart(e.target.value);
            if (e.target.value > end) setEnd(e.target.value);
          }}
          className="field field-sm min-w-0"
        />
        <input required type="date" aria-label="Ends" min={start} value={end} onChange={(e) => setEnd(e.target.value)} className="field field-sm min-w-0" />
      </div>
      <div className="flex gap-2">
        <button className="btn btn-primary btn-sm">Add dates</button>
        <button type="button" onClick={onCancel} className="btn btn-quiet btn-sm">Cancel</button>
      </div>
    </form>
  );
}
