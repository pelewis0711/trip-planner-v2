"use client";

// Phase 9 step 3: the local (no-account-required) setup wizard modal,
// shared by LocalSetupBanner (the dismissible header prompt) and Calendar's
// "set up your trip" empty state -- one modal, two entry points.
import { useCustomHomesStore } from "@/lib/store/customHomes";
import { usePlanStore } from "@/lib/store/plan";
import { isKnownCity } from "@/lib/resolveHome";
import Dialog from "@/components/ui/Dialog";
import OnboardingFlow, {
  EMPTY_ONBOARDING_DEFAULTS,
  type OnboardingResult,
} from "@/components/onboarding/OnboardingFlow";

export default function SetupWizardModal({ onClose }: { onClose: () => void }) {
  const setOnboardingDefaults = usePlanStore((s) => s.setOnboardingDefaults);
  const addHome = useCustomHomesStore((s) => s.addHome);

  function handleComplete(result: OnboardingResult) {
    if (!isKnownCity(result.host.city)) {
      addHome(result.host.city, { lat: result.host.lat, lon: result.host.lon, country: result.host.country });
    }
    setOnboardingDefaults(result.host.city, result.semester, result.studyingInEurope, result.currency);
    onClose();
  }

  return (
    <Dialog title="Set up your semester" onClose={onClose}>
      <OnboardingFlow initial={EMPTY_ONBOARDING_DEFAULTS} onComplete={handleComplete} layout="wizard" />
    </Dialog>
  );
}
