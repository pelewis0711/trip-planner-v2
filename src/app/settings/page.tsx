"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { useAuthStore } from "@/lib/store/auth";
import { usePlanStore } from "@/lib/store/plan";
import { useCustomHomesStore } from "@/lib/store/customHomes";
import { isKnownCity } from "@/lib/resolveHome";
import { REPLAY_TUTORIAL_EVENT } from "@/lib/tutorial";
import { fetchUserSettings, saveUserSettings, rowToOnboardingValues } from "@/lib/supabase/settings";
import OnboardingFlow, { EMPTY_ONBOARDING_DEFAULTS, type OnboardingResult, type OnboardingValues } from "@/components/onboarding/OnboardingFlow";

export default function SettingsPage() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const authLoading = useAuthStore((s) => s.loading);
  const setOnboardingDefaults = usePlanStore((s) => s.setOnboardingDefaults);
  const addHome = useCustomHomesStore((s) => s.addHome);

  const [initial, setInitial] = useState<OnboardingValues | null>(null);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    (async () => {
      const supabase = createClient();
      const row = await fetchUserSettings(supabase, user.id);
      setInitial(row ? rowToOnboardingValues(row) : EMPTY_ONBOARDING_DEFAULTS);
    })();
  }, [authLoading, user, router]);

  async function handleSave(result: OnboardingResult) {
    if (!user) return;
    if (!isKnownCity(result.host.city)) {
      addHome(result.host.city, { lat: result.host.lat, lon: result.host.lon, country: result.host.country });
    }
    setOnboardingDefaults(result.host.city, result.semester, result.studyingInEurope, result.currency);

    const supabase = createClient();
    // this account has necessarily been through onboarding already to reach
    // Settings (redirected there otherwise) -- always preserve onboarded_at
    const ok = await saveUserSettings(supabase, user.id, result, true);
    if (!ok) {
      setSaveError(true);
      setTimeout(() => setSaveError(false), 4000);
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  if (!initial) {
    return <div className="mx-auto max-w-2xl px-4 py-16 text-center text-sm text-muted">Loading…</div>;
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
      <div className="rounded-card border border-border bg-surface p-5">
        <h2 className="font-heading text-xl font-semibold text-ink">Settings</h2>
        <p className="mt-1 text-sm text-muted">
          Your host city, university, and semester dates — used as the default for any new plan you
          create. Doesn&apos;t change plans you&apos;ve already made; edit an individual plan&apos;s dates from its
          card on the Plans tab instead.
        </p>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Link href="/profile" className="rounded-card border border-border bg-surface p-4 hover:border-primary">
          <span className="block text-sm font-bold text-ink">Your profile</span>
          <span className="mt-0.5 block text-xs text-muted">Name, username, photo, interests</span>
        </Link>
        <Link href="/settings/privacy" className="rounded-card border border-border bg-surface p-4 hover:border-primary">
          <span className="block text-sm font-bold text-ink">Privacy &amp; notifications</span>
          <span className="mt-0.5 block text-xs text-muted">What people can see, who can find you</span>
        </Link>
      </div>

      <div className="mt-4 rounded-card border border-border bg-surface p-5">
        <h2 className="font-heading text-xl font-semibold text-ink">App tutorial</h2>
        <p className="mt-1 text-sm text-muted">Take a quick tour of every main page. Skip any section or leave whenever you like.</p>
        <button type="button" className="btn btn-secondary btn-md mt-3 min-h-11" disabled={!user} onClick={() => window.dispatchEvent(new CustomEvent(REPLAY_TUTORIAL_EVENT, { detail: user?.id }))}>Replay tutorial</button>
      </div>

      <div className="mt-4 rounded-card border border-border bg-surface p-5">
        <OnboardingFlow initial={initial} onComplete={handleSave} layout="single-page" submitLabel="Save" />
        {saved && <p className="mt-3 text-sm text-success">Saved.</p>}
        {saveError && (
          <p className="mt-3 text-sm text-red-700">
            Saved on this device, but syncing to your account failed — check your connection and try again.
          </p>
        )}
      </div>
    </div>
  );
}
