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
import Icon from "@/components/ui/Icon";
import PageHeader from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/components/ui/PageSkeleton";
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

    setSaveError(false);
    const supabase = createClient();
    // this account has necessarily been through onboarding already to reach
    // Settings (redirected there otherwise) -- always preserve onboarded_at
    const ok = await saveUserSettings(supabase, user.id, result, true);
    if (!ok) {
      setSaveError(true);
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6">
      <PageHeader title="Settings" />

      <ul className="mt-4 divide-y divide-border rounded-card border border-border bg-surface">
        {[
          { href: "/profile", label: "Profile", hint: "Name, username, photo, interests" },
          { href: "/settings/privacy", label: "Privacy and notifications", hint: "Who can find you and what they see" },
        ].map((l) => (
          <li key={l.href}>
            <Link href={l.href} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 hover:bg-primary-soft">
              <span>
                <span className="block text-sm font-semibold text-ink">{l.label}</span>
                <span className="block text-sm text-muted">{l.hint}</span>
              </span>
              <Icon name="chevronDown" className="-rotate-90 text-muted" />
            </Link>
          </li>
        ))}
      </ul>

      <section className="mt-6 rounded-card border border-border bg-surface p-5">
        <h2 className="font-heading text-lg font-semibold text-ink">Defaults for new plans</h2>
        <p className="mt-0.5 mb-5 text-sm text-muted">
          Plans you already have keep their own dates. Change those from the plan&apos;s menu in{" "}
          <Link href="/plans" className="link">Plans</Link>.
        </p>
        {initial ? (
          <OnboardingFlow initial={initial} onComplete={handleSave} layout="single-page" submitLabel="Save defaults" />
        ) : (
          <ListSkeleton rows={2} />
        )}
        <p role="status" className="mt-3 min-h-5 text-sm">
          {saved && <span className="text-success">Saved.</span>}
          {saveError && (
            <span className="text-danger">Saved on this device, but not to your account. Check your connection and save again.</span>
          )}
        </p>
      </section>

      <button
        type="button"
        className="btn btn-quiet btn-md mt-4"
        disabled={!user}
        onClick={() => window.dispatchEvent(new CustomEvent(REPLAY_TUTORIAL_EVENT, { detail: user?.id }))}
      >
        Replay the app tour
      </button>
    </div>
  );
}
