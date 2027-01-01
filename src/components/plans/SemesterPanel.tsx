"use client";

import { useState } from "react";
import type { Plan } from "@/lib/store/plan";
import { usePlanStore } from "@/lib/store/plan";
import { semesterWarning } from "@/lib/calc/changeSemester";
import { termOf, type SemesterConfig } from "@/lib/calc/semester";
import { smartDefaultSemester } from "@/lib/calc/onboarding";
import SemesterDatesForm, { semesterIsValid } from "@/components/SemesterDatesForm";
import Dialog from "@/components/ui/Dialog";
import ProgramSearchPicker from "@/components/ProgramSearchPicker";

// Neutral, computed-from-today starting point (same helper onboarding uses)
// -- NOT a hardcoded date range, so this panel never surfaces one specific
// student's program as if it were everyone's default.
// the usual dates for the term; the day they leave is theirs, not the term's
const template = (plan: Plan) => ({ ...smartDefaultSemester(termOf(plan.semester)), leaveDay: plan.semester?.leaveDay });

export default function SemesterPanel({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const regenerateSlotsFor = usePlanStore((s) => s.regenerateSlotsFor);
  const [form, setForm] = useState<SemesterConfig>(plan.semester ?? template(plan));
  const [pickerKey, setPickerKey] = useState(0);

  // "warn me first instead of silently deleting" -- named here, confirmed
  // before regenerateSlotsFor actually touches anything.
  function applyIfConfirmed(semester: SemesterConfig) {
    const warning = semesterWarning(plan, semester);
    if (warning && !confirm(warning)) return;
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
          <button type="button" onClick={() => setForm(template(plan))} className="btn btn-quiet btn-md ml-auto">
            Start over
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-muted">
          These dates decide which weekends this plan has. Trips stay on their dates. You&apos;ll be asked before any trip or note is removed, or a trip gets new dates.
        </p>
        <ProgramSearchPicker key={pickerKey} onApply={(sem) => setForm({ ...sem, leaveDay: form.leaveDay })} />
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
