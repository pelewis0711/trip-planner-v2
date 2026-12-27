"use client";

import { useState } from "react";
import type { Plan } from "@/lib/store/plan";
import { usePlanStore, slotsToBeLost } from "@/lib/store/plan";
import type { SemesterConfig } from "@/lib/calc/semester";
import { smartDefaultSemester } from "@/lib/calc/onboarding";
import SemesterDatesForm, { semesterIsValid } from "@/components/SemesterDatesForm";
import Dialog from "@/components/ui/Dialog";
import ProgramSearchPicker from "@/components/ProgramSearchPicker";

// Neutral, computed-from-today starting point (same helper onboarding uses)
// -- NOT a hardcoded date range, so this panel never surfaces one specific
// student's program as if it were everyone's default.
const BLANK_TEMPLATE = smartDefaultSemester("spring");

export default function SemesterPanel({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const regenerateSlotsFor = usePlanStore((s) => s.regenerateSlotsFor);
  const [form, setForm] = useState<SemesterConfig>(plan.semester ?? BLANK_TEMPLATE);
  const [pickerKey, setPickerKey] = useState(0);

  // "warn me first instead of silently deleting" -- named here, confirmed
  // before regenerateSlotsFor actually touches anything. Custom (hand-added)
  // slots are never affected, so they're never part of this check.
  function applyIfConfirmed(semester: SemesterConfig) {
    const lost = slotsToBeLost(plan, semester);
    if (lost.length) {
      const names = lost.map((s) => `${s.label} (${s.date})`).join(", ");
      if (!confirm(`Trips planned on these dates will be removed: ${names}. Save anyway?`)) {
        return;
      }
    }
    regenerateSlotsFor(plan.id, semester);
    onClose();
  }

  const valid = semesterIsValid(form);
  const handleSave = () => valid && applyIfConfirmed(form);

  return (
    <Dialog
      title="Semester dates"
      subtitle={plan.name}
      onClose={onClose}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleSave} disabled={!valid} className="btn btn-primary btn-md">
            Save dates
          </button>
          <button type="button" onClick={onClose} className="btn btn-quiet btn-md">Cancel</button>
          <button type="button" onClick={() => setForm(BLANK_TEMPLATE)} className="btn btn-quiet btn-md ml-auto">
            Start over
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          These dates decide which weekends this plan has. You&apos;ll be asked before any planned trip is removed.
        </p>
        <ProgramSearchPicker key={pickerKey} onApply={(sem) => setForm(sem)} />
        <SemesterDatesForm
          value={form}
          onChange={(next) => {
            setPickerKey((k) => k + 1);
            setForm(next);
          }}
        />
      </div>
    </Dialog>
  );
}
