"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useAuthStore } from "@/lib/store/auth";
import { fetchSocialSettings, saveSocialSettings } from "@/lib/supabase/social";
import {
  AUDIENCES,
  SETTINGS_SECTIONS,
  isToggleOn,
  setToggles,
  type SettingsToggle,
  type SocialSettingsRow,
} from "@/lib/social/profile";
import { ListSkeleton } from "@/components/ui/PageSkeleton";
import BlockedPeople from "@/components/social/BlockedPeople";
import { Segmented, Switch, cardClass } from "@/components/social/controls";

// Phase 26: Privacy & settings (mockup screen 2). Every choice is a toggle;
// every section has "Show all". Saves as you go -- each change is written
// straight away, and undone on screen if the save fails.

type Status = { kind: "idle" } | { kind: "saving" } | { kind: "saved" } | { kind: "error" };

export default function PrivacySettingsPage() {
  const user = useAuthStore((s) => s.user);
  const authLoading = useAuthStore((s) => s.loading);
  const [settings, setSettings] = useState<SocialSettingsRow | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const latest = useRef(0);

  useEffect(() => {
    if (authLoading || !user) return;
    fetchSocialSettings(createClient(), user.id).then(setSettings);
  }, [authLoading, user]);

  if (!settings) {
    return <div className="mx-auto w-full max-w-xl px-4 py-6"><ListSkeleton rows={4} /></div>;
  }

  async function commit(next: SocialSettingsRow) {
    const prev = settings;
    const seq = ++latest.current;
    setSettings(next);
    setStatus({ kind: "saving" });
    const ok = await saveSocialSettings(createClient(), next);
    if (seq !== latest.current) return; // a newer change is in flight; it decides the status
    if (ok) {
      setStatus({ kind: "saved" });
      window.dispatchEvent(new Event("wherenext-social-settings"));
    } else {
      setSettings(prev);
      setStatus({ kind: "error" });
    }
  }

  const flip = (toggles: SettingsToggle[], on: boolean) => commit(setToggles(settings, toggles, on));

  return (
    <div className="mx-auto w-full max-w-xl px-4 pt-4 pb-10">
      <div className="flex items-center gap-1 py-2">
        <Link href="/settings" aria-label="Back to settings" className="flex h-11 w-11 items-center justify-center text-primary">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
        </Link>
        <h1 className="flex-1 font-heading text-2xl font-semibold">Privacy and notifications</h1>
        <span aria-live="polite" className={`text-xs font-semibold ${status.kind === "error" ? "text-danger" : "text-muted"}`}>
          {status.kind === "saving" ? "Saving…" : status.kind === "saved" ? "Saved" : status.kind === "error" ? "Didn't save. Try again." : ""}
        </span>
      </div>

      <div className="flex flex-col gap-3.5">
        <p className="text-sm text-muted">
          Friends always see your name and username. Everything else is hidden until you turn it on.
        </p>

        <section className={`${cardClass} flex flex-col gap-2.5`}>
          <h2 className="text-base font-semibold">Who can see what you turn on</h2>
          <Segmented label="Who sees your turned-on details" options={AUDIENCES} value={settings.audience} onChange={(v) => commit({ ...settings, audience: v })} />
          <p className="text-xs text-muted">
            {settings.audience === "friends"
              ? "Only your friends."
              : settings.audience === "friends_of_friends"
                ? "Your friends, and their friends."
                : "Anyone signed in with a university email."}
          </p>
        </section>

        {SETTINGS_SECTIONS.map((section) => {
          const onCount = section.toggles.filter((t) => isToggleOn(settings, t)).length;
          const allOn = onCount === section.toggles.length;
          return (
            <section key={section.title} className="flex flex-col rounded-card border border-border bg-surface py-1.5 pr-2 pl-4">
              <div className="flex min-h-[52px] items-center gap-2 border-b border-border">
                <div className="flex flex-1 flex-col">
                  <h2 className="text-base font-semibold">{section.title}</h2>
                  <span className="text-xs text-muted">{onCount} of {section.toggles.length} on</span>
                </div>
                <span className="text-sm text-muted">All</span>
                <Switch checked={allOn} label={`Show all: ${section.title}`} onChange={(v) => flip(section.toggles, v)} />
              </div>
              {section.toggles.map((t) => (
                <div key={t.id} className="flex min-h-12 items-center gap-2 border-b border-border last:border-b-0">
                  <span className="flex flex-1 flex-col py-2">
                    <span className="text-sm">{t.label}</span>
                    {t.hint && <span className="text-xs text-muted">{t.hint}</span>}
                  </span>
                  <Switch checked={isToggleOn(settings, t)} label={t.label} onChange={(v) => flip([t], v)} />
                </div>
              ))}
            </section>
          );
        })}

        <p className="px-1 text-xs leading-snug text-muted">
          Notifications aren&apos;t sent yet. Your choices will apply once they are.
        </p>

        <BlockedPeople key={user?.id} />

        <Link
          href="/settings/delete-account"
          className="flex min-h-12 items-center rounded-card border border-border bg-surface px-4 text-sm font-semibold text-danger hover:border-danger"
        >
          Delete account
        </Link>
      </div>
    </div>
  );
}
