"use client";

// Shared "search your program/university, auto-fill real dates" box --
// used by both the onboarding wizard's dates step (sets the DEFAULT semester
// for future new plans) and the Plans tab's per-plan Semester panel (sets
// THIS plan's actual weekends). Previously this only existed inline inside
// OnboardingFlow, which meant the one place that actually changes an
// existing plan's real calendar (SemesterPanel) had no host-university
// field at all -- "put a host university in, nothing updates" was
// literally true there, since the field didn't exist.
import { useMemo, useState } from "react";
import { searchPrograms, toSemesterConfig, type ProgramCalendar } from "@/data/programCalendars";
import type { SemesterConfig } from "@/lib/calc/semester";

export default function ProgramSearchPicker({
  onApply,
}: {
  onApply: (semester: SemesterConfig, program: ProgramCalendar) => void;
}) {
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState<ProgramCalendar | null>(null);
  const results = useMemo(() => searchPrograms(query), [query]);

  function handlePick(p: ProgramCalendar) {
    onApply(toSemesterConfig(p), p);
    setApplied(p);
    setQuery("");
  }

  return (
    <div className="text-sm">
      <label className="block text-ink">
        Fill dates from your program or university
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="e.g. CIEE Prague"
          className="field mt-1 w-full"
        />
      </label>
      {query.trim() && (
        <div className="mt-1 rounded-lg border border-border bg-surface p-1">
          {results.length ? (
            results.map((p) => (
              <button key={p.id} type="button" onClick={() => handlePick(p)} className="block min-h-10 w-full rounded-md px-2.5 py-1.5 text-left hover:bg-primary-soft">
                <span className="font-medium text-ink">{p.name}</span>{" "}
                <span className="text-muted">
                  {p.city}, {p.term}
                </span>
              </button>
            ))
          ) : (
            <p className="px-2.5 py-2 text-muted">Not listed. Enter your dates below.</p>
          )}
        </div>
      )}
      {applied && (
        <p role="status" className="mt-1.5 text-muted">
          <span className="text-ink">Filled in from {applied.name}, {applied.term}.</span> Dates can change, so check them with your program
          {applied.sourceUrl && (
            <>
              {" "}(<a href={applied.sourceUrl} target="_blank" rel="noopener noreferrer" className="link">source</a>)
            </>
          )}
          .
        </p>
      )}
    </div>
  );
}
