"use client";

// Shared start/end + custom-breaks editor, extracted from what was
// SemesterPanel.tsx (Phase 2) so both the per-plan "customize semester"
// panel and Phase 6 onboarding's date-confirmation step use one editor
// instead of two. Fully controlled -- no internal state -- so callers
// decide what "save" means (setSemesterFor a plan vs. building an
// onboarding SemesterConfig).
import Icon from "@/components/ui/Icon";
import type { CustomBreak, SemesterConfig } from "@/lib/calc/semester";

function uid() {
  return Math.random().toString(36).slice(2, 8);
}

export const semesterIsValid = (s: SemesterConfig) =>
  !!s.start && !!s.end && s.start < s.end && s.breaks.every((b) => !!b.start && !!b.end && b.start <= b.end);

const KIND_LABEL: Record<CustomBreak["kind"], string> = {
  special: "Midweek days off",
  break: "Break",
  post: "After finals",
};

// One tap adds a named, fully editable break.
const PRESETS = ["Spring break", "Fall break", "Reading week"];

export default function SemesterDatesForm({
  value,
  onChange,
}: {
  value: SemesterConfig;
  onChange: (next: SemesterConfig) => void;
}) {
  const updateBreak = (id: string, patch: Partial<CustomBreak>) =>
    onChange({ ...value, breaks: value.breaks.map((b) => (b.id === id ? { ...b, ...patch } : b)) });

  const addBreak = (label: string) =>
    onChange({
      ...value,
      breaks: [...value.breaks, { id: uid(), label, start: value.start, end: value.start, kind: "break" }],
    });

  const removeBreak = (id: string) => onChange({ ...value, breaks: value.breaks.filter((b) => b.id !== id) });
  const wrongOrder = !!value.start && !!value.end && value.start >= value.end;

  return (
    <div className="space-y-4 text-sm">
      <div>
        <div className="grid grid-cols-2 gap-3 sm:max-w-sm">
          <label className="text-ink">
            First day
            <input type="date" value={value.start} onChange={(e) => onChange({ ...value, start: e.target.value })} className="field mt-1 w-full min-w-0" />
          </label>
          <label className="text-ink">
            Last day
            <input type="date" value={value.end} min={value.start} aria-invalid={wrongOrder || undefined} onChange={(e) => onChange({ ...value, end: e.target.value })} className="field mt-1 w-full min-w-0" />
          </label>
        </div>
        {wrongOrder && <p role="alert" className="mt-1 text-danger">The last day has to be after the first day.</p>}
      </div>

      <fieldset>
        <legend className="mb-1.5 font-semibold text-ink">Breaks</legend>
        <div className="divide-y divide-border">
          {value.breaks.map((b) => (
            <div key={b.id} className="grid grid-cols-2 gap-2 py-2.5 first:pt-0 sm:grid-cols-[1fr_1fr_1fr_auto]">
              <input type="text" value={b.label} aria-label="Break name" onChange={(e) => updateBreak(b.id, { label: e.target.value })} className="field field-sm col-span-full min-w-0" />
              <input type="date" value={b.start} aria-label={`${b.label} starts`} onChange={(e) => updateBreak(b.id, { start: e.target.value, ...(e.target.value > b.end ? { end: e.target.value } : {}) })} className="field field-sm min-w-0" />
              <input type="date" value={b.end} min={b.start} aria-label={`${b.label} ends`} onChange={(e) => updateBreak(b.id, { end: e.target.value })} className="field field-sm min-w-0" />
              <select value={b.kind} aria-label={`${b.label} type`} onChange={(e) => updateBreak(b.id, { kind: e.target.value as CustomBreak["kind"] })} className="field field-sm min-w-0">
                {(Object.entries(KIND_LABEL) as [CustomBreak["kind"], string][]).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => removeBreak(b.id)} className="btn btn-danger btn-sm justify-self-end" aria-label={`Remove ${b.label}`}>
                Remove
              </button>
            </div>
          ))}
        </div>
        <div className="mt-1 flex flex-wrap gap-2">
          {[...PRESETS.filter((p) => !value.breaks.some((b) => b.label.toLowerCase() === p.toLowerCase())), "Other break"].map((p) => (
            <button key={p} type="button" onClick={() => addBreak(p === "Other break" ? "New break" : p)} className="btn btn-secondary btn-sm">
              <Icon name="plus" size={14} /> {p}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
