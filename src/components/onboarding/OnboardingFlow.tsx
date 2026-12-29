"use client";

// Onboarding wizard: host city -> term -> confirm dates. Reused by both
// /onboarding (first sign-in, step-by-step) and /settings (edit anytime,
// single page) via the `layout` prop.
//
// Phase 12: the dates step's search box (src/data/programCalendars.ts,
// providers + universities in one dataset) is the one action that fills in
// real dates.
//
// Phase 25: the optional host-university and home-university steps were
// removed at Parker's request. The fields stay on OnboardingResult so the
// user_settings schema is unchanged; whatever an account already saved is
// passed through on save rather than wiped.
import { useState } from "react";
import Link from "next/link";
import { HOMES } from "@/data/homes";
import { resolveHome } from "@/lib/resolveHome";
import { describeDates, isUsualDates, smartDefaultSemester, type Term } from "@/lib/calc/onboarding";
import { DEFAULT_LEAVE_DAY, termOf, type LeaveDay, type SemesterConfig } from "@/lib/calc/semester";
import CityLookup from "@/components/CityLookup";
import SemesterDatesForm, { semesterIsValid } from "@/components/SemesterDatesForm";
import ProgramSearchPicker from "@/components/ProgramSearchPicker";
import { usePlanStore } from "@/lib/store/plan";

export interface HostCity {
  city: string;
  country: string;
  lat: number;
  lon: number;
}

export type Currency = "USD" | "EUR" | "GBP";

export interface OnboardingResult {
  host: HostCity;
  hostUniversity: string;
  homeUniversity: string;
  term: Term;
  semester: SemesterConfig;
  // Gates the Schengen count and Eurail tips; currency is display-only (every
  // price is still computed in USD).
  studyingInEurope: boolean;
  currency: Currency;
}

export interface OnboardingValues {
  host: HostCity;
  hostUniversity: string;
  homeUniversity: string;
  term: Term;
  semester: SemesterConfig;
  studyingInEurope: boolean;
  currency: Currency;
}

// Phase 9 step 3: the starting point for a brand-new, never-configured
// visitor -- no city, so this doesn't quietly look like anyone in particular.
// The host-city <select> shows "Choose a city" and Next stays disabled until
// one is picked.
export const EMPTY_ONBOARDING_DEFAULTS: OnboardingValues = {
  host: { city: "", country: "", lat: 0, lon: 0 },
  hostUniversity: "",
  homeUniversity: "",
  term: "spring",
  semester: smartDefaultSemester("spring"),
  studyingInEurope: true,
  currency: "USD",
};

const OTHER_CITY = "__other__";
const LEAVE_DAYS: [LeaveDay, string][] = [["thu", "Thursday"], ["fri", "Friday"], ["sat", "Saturday"]];

export default function OnboardingFlow({
  initial,
  onComplete,
  layout = "wizard",
  submitLabel = "Create my calendar",
}: {
  initial: OnboardingValues;
  onComplete: (result: OnboardingResult) => void;
  layout?: "wizard" | "single-page";
  submitLabel?: string;
}) {
  const [step, setStep] = useState(1);

  const privacyNoticeSeen = usePlanStore((s) => s.privacyNoticeSeen);
  const dismissPrivacyNotice = usePlanStore((s) => s.dismissPrivacyNotice);

  const [hostCity, setHostCity] = useState(initial.host.city);
  const [hostCountry, setHostCountry] = useState(initial.host.country);
  const [hostLat, setHostLat] = useState(initial.host.lat);
  const [hostLon, setHostLon] = useState(initial.host.lon);
  const [addingCity, setAddingCity] = useState(false);

  const [term, setTerm] = useState<Term>(initial.term);

  const [semester, setSemester] = useState<SemesterConfig>(initial.semester);
  const [studyingInEurope, setStudyingInEurope] = useState(initial.studyingInEurope);
  const [currency, setCurrency] = useState<Currency>(initial.currency);

  // Phase 12: the one thing that fills in real dates -- picking a search
  // result via the shared ProgramSearchPicker (also used by the Plans-tab
  // SemesterPanel, so this isn't the only place it lives anymore). Bumping
  // pickerKey remounts the picker, which clears its own "auto-filled from
  // X" banner -- used whenever the dates are hand-edited afterward, so
  // that banner never lies about where the current dates actually came
  // from.
  const [pickerKey, setPickerKey] = useState(0);

  /** A term comes with its dates. The student's own dates or breaks are only
   * replaced after a yes. */
  function chooseTerm(next: Term) {
    const usual = smartDefaultSemester(next);
    if (!isUsualDates(semester)) {
      const over = semester.end < new Date().toISOString().slice(0, 10);
      if (semesterIsValid(semester) && termOf(semester) === next && !over) return setTerm(next);
      if (!confirm(`Replace the dates and breaks you have now with the usual ${next} dates, ${describeDates(usual)}? You can change them afterwards.`)) return;
    }
    setTerm(next);
    setSemester({ ...usual, leaveDay: semester.leaveDay });
    setPickerKey((k) => k + 1); // no longer filled in from a program
  }

  function chooseHost(c: HostCity) {
    setHostCity(c.city);
    setHostCountry(c.country);
    setHostLat(c.lat);
    setHostLon(c.lon);
    setAddingCity(false);
  }

  function finish() {
    onComplete({
      host: { city: hostCity, country: hostCountry, lat: hostLat, lon: hostLon },
      hostUniversity: initial.hostUniversity,
      homeUniversity: initial.homeUniversity,
      term,
      semester: { ...semester, leaveDay: semester.leaveDay ?? DEFAULT_LEAVE_DAY },
      studyingInEurope,
      currency,
    });
  }

  const listed = Object.keys(HOMES);
  const single = layout === "single-page";
  const heading = "font-heading text-base font-semibold text-ink";

  const stepBody = (
    <>
      {(single || step === 1) && (
        <section className="space-y-2">
          <h3 id="host-city" className={heading}>Where are you studying?</h3>
          {addingCity ? (
            <CityLookup onFound={chooseHost} onCancel={() => setAddingCity(false)} />
          ) : (
            <select
              value={hostCity}
              aria-labelledby="host-city"
              onChange={(e) => {
                if (e.target.value === OTHER_CITY) {
                  setAddingCity(true);
                  return;
                }
                const resolved = resolveHome(e.target.value);
                chooseHost({ city: e.target.value, country: resolved?.country ?? "", lat: resolved?.lat ?? 0, lon: resolved?.lon ?? 0 });
              }}
              className="field w-full sm:max-w-xs"
            >
              <option value="" disabled>
                Choose a city
              </option>
              {/* A looked-up city isn't in the short list, but must still show as the choice. */}
              {hostCity && !listed.includes(hostCity) && <option value={hostCity}>{hostCity}</option>}
              {listed.map((h) => (
                <option key={h} value={h}>
                  {h}
                </option>
              ))}
              <option value={OTHER_CITY}>Another city…</option>
            </select>
          )}
        </section>
      )}

      {(single || step === 2) && (
        <section className="space-y-2">
          <h3 className={heading}>Which term?</h3>
          <div className="segmented" role="group" aria-label="Term">
            {(["fall", "spring", "winter"] as Term[]).map((t) => (
              <button key={t} type="button" aria-pressed={term === t} onClick={() => chooseTerm(t)} className="capitalize">
                {t}
              </button>
            ))}
          </div>
        </section>
      )}

      {(single || step === 3) && (
        <section className="space-y-4">
          <h3 className={heading}>When is your semester?</h3>
          <ProgramSearchPicker
            key={pickerKey}
            onApply={(sem, p) => {
              setSemester({ ...sem, leaveDay: semester.leaveDay });
              if (/spring/i.test(p.term)) setTerm("spring");
              else if (/fall/i.test(p.term)) setTerm("fall");
            }}
          />
          <SemesterDatesForm
            value={semester}
            onChange={(next) => {
              setPickerKey((k) => k + 1);
              setSemester(next);
            }}
          />

          <div className="space-y-2">
            <p className="text-sm text-ink">What day can you usually leave?</p>
            <div className="segmented" role="group" aria-label="What day can you usually leave?">
              {LEAVE_DAYS.map(([day, label]) => (
                <button
                  key={day}
                  type="button"
                  aria-pressed={(semester.leaveDay ?? DEFAULT_LEAVE_DAY) === day}
                  onClick={() => setSemester({ ...semester, leaveDay: day })}
                >
                  {label}
                </button>
              ))}
            </div>
            <p className="text-sm text-muted">Your weekends start that day and end Sunday.</p>
          </div>

          <div className="space-y-3 border-t border-border pt-4 text-sm">
            <label className="flex items-center gap-3 text-ink">
              Show prices in
              <select value={currency} onChange={(e) => setCurrency(e.target.value as Currency)} className="field field-sm">
                <option value="USD">US dollars ($)</option>
                <option value="EUR">Euros (€)</option>
                <option value="GBP">Pounds (£)</option>
              </select>
            </label>
            <label className="flex items-start gap-2.5 text-ink">
              <input type="checkbox" checked={studyingInEurope} onChange={(e) => setStudyingInEurope(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
              <span>
                I&apos;m studying in Europe
                <span className="block text-muted">Shows your Schengen day count and Eurail tips.</span>
              </span>
            </label>
          </div>

          {!privacyNoticeSeen && (
            <p className="text-sm text-muted">
              Only you can see this unless you share a plan.{" "}
              <Link href="/privacy" className="link">Privacy</Link>
            </p>
          )}
        </section>
      )}
    </>
  );

  const canSave = !!hostCity && !addingCity && semesterIsValid(semester);
  const save = () => {
    dismissPrivacyNotice();
    finish();
  };

  if (single) {
    return (
      <div className="space-y-7">
        {stepBody}
        <button type="button" onClick={save} disabled={!canSave} className="btn btn-primary btn-lg">
          {submitLabel}
        </button>
      </div>
    );
  }

  const canNext = step === 1 ? !!hostCity && !addingCity : true;

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted" aria-live="polite">Step {step} of 3</p>
      {stepBody}
      <div className="flex justify-between gap-2">
        {step > 1 ? (
          <button type="button" onClick={() => setStep((s) => s - 1)} className="btn btn-secondary btn-lg">
            Back
          </button>
        ) : (
          <span />
        )}
        {step < 3 ? (
          <button type="button" onClick={() => setStep((s) => s + 1)} disabled={!canNext} className="btn btn-primary btn-lg">
            Next
          </button>
        ) : (
          <button type="button" onClick={save} disabled={!canSave} className="btn btn-primary btn-lg">
            {submitLabel}
          </button>
        )}
      </div>
    </div>
  );
}
