"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { useAuthStore } from "@/lib/store/auth";
import { usePlanStore } from "@/lib/store/plan";
import { useCustomHomesStore } from "@/lib/store/customHomes";
import { resolveHome, isKnownCity } from "@/lib/resolveHome";
import { createPlanSync } from "@/lib/supabase/planSync";
import { fetchUserSettings, saveUserSettings, rowToOnboardingValues } from "@/lib/supabase/settings";

import { freeWeekends } from "@/lib/social/friends";
import { clearProfileDraft } from "@/lib/social/profileDraft";
import { syncFreeWeekends } from "@/lib/supabase/friends";
import { termOf } from "@/lib/calc/semester";

/** Mounted once in the root layout. Tracks Supabase auth state, merges local
 * plans into the account on sign-in (both plans you own and ones you
 * collaborate on), keeps Postgres in sync with localStorage (the offline
 * cache / source of truth for anonymous use) afterwards, and queues +
 * retries any edit that fails to sync while offline. */
export default function AuthSync() {
  const setUser = useAuthStore((s) => s.setUser);
  const router = useRouter();

  useEffect(() => {
    const supabase = createClient();
    let cancelled = false;
    let signedInAs: string | null = null;
    let loadedFor: string | null = null;
    let loading = false;
    const sync = createPlanSync(supabase, (userId) => !cancelled && signedInAs === userId);

    // The plan store's localStorage hydration is asynchronous even though
    // localStorage itself is synchronous (Zustand's persist middleware
    // always resolves it as a microtask) -- so this effect can run BEFORE
    // it completes. If loadAccount reads the store in that window,
    // plans[activeId] is still the unhydrated DEFAULT_PLAN, whose
    // `updated: 0` loses to literally any real remote timestamp in
    // the merge's comparison -- silently overwriting a just-made local
    // edit (e.g. a weekend deletion) with stale/incomplete account data
    // the moment the page reloads. Waiting for hydration removes the race
    // instead of trying to patch around its symptoms.
    function whenHydrated(fn: () => void) {
      if (usePlanStore.persist.hasHydrated()) {
        fn();
        return;
      }
      const unsub = usePlanStore.persist.onFinishHydration(() => {
        unsub();
        if (!cancelled) fn();
      });
    }

    /** Phase 6: pulls the account's onboarding answers (if any) so this
     * device's plan defaults + custom home city match what was set up
     * elsewhere, and sends a never-onboarded account to /onboarding once.
     * Runs after the plan merge above so a redirect doesn't race it.
     *
     * Phase 9 step 3: if there's no Supabase row yet but this device already
     * completed the anonymous setup wizard (defaultHome is set locally),
     * push those local answers up as the account's first user_settings row
     * instead of forcing a fresh /onboarding redirect that would make them
     * re-answer questions they already answered. Host/home university are
     * left blank on this path -- the local wizard doesn't collect them any
     * differently than the signed-in one does (both treat them as
     * optional), and this is disclosed in CLAUDE.md, not a silent gap. */
    async function checkOnboarding(userId: string) {
      const row = await fetchUserSettings(supabase, userId);
      if (!row) {
        const { defaultHome, defaultSemester, defaultStudyingInEurope, defaultCurrency } = usePlanStore.getState();
        if (defaultHome) {
          const resolved = resolveHome(defaultHome);
          const host = resolved ? { city: defaultHome, country: resolved.country ?? "", lat: resolved.lat, lon: resolved.lon } : null;
          if (host && defaultSemester) {
            await saveUserSettings(
              supabase,
              userId,
              {
                host,
                hostUniversity: "",
                homeUniversity: "",
                term: termOf(defaultSemester),
                semester: defaultSemester,
                studyingInEurope: defaultStudyingInEurope,
                currency: defaultCurrency,
              },
              false
            );
            return;
          }
        }
        if (window.location.pathname !== "/onboarding") router.push("/onboarding");
        return;
      }
      const values = rowToOnboardingValues(row);
      if (!isKnownCity(values.host.city)) {
        useCustomHomesStore.getState().addHome(values.host.city, {
          lat: values.host.lat,
          lon: values.host.lon,
          country: values.host.country,
        });
      }
      usePlanStore.getState().setOnboardingDefaults(values.host.city, values.semester, values.studyingInEurope, values.currency);
      if (!row.onboarded_at && window.location.pathname !== "/onboarding") router.push("/onboarding");
    }

    /** Loads the account once per sign-in. If it can't be reached (the app was
     * opened offline), the reconnect and 30 s triggers below try again. */
    async function loadAccount() {
      const userId = signedInAs;
      if (!userId || loading || loadedFor === userId) return;
      loading = true;
      let ok = false;
      try {
        ok = await sync.load(userId);
      } catch {
        // already logged; retried below
      }
      loading = false;
      if (cancelled) return;
      if (signedInAs !== userId) return void loadAccount();
      useAuthStore.getState().setAccountUnreachable(!ok);
      if (!ok) return;
      loadedFor = userId;
      checkOnboarding(userId);
    }

    function onUser(user: User | null) {
      setUser(user);
      signedInAs = user?.id ?? null;
      // a different account signed in without a sign-out in between (another
      // tab): stop saving until its own plans have loaded
      const store = usePlanStore.getState();
      if (store.userId && store.userId !== signedInAs) store.setUserId(null);
      if (user) whenHydrated(() => void loadAccount());
    }

    supabase.auth.getSession().then(({ data }) => {
      if (!cancelled) onUser(data.session?.user ?? null);
    });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      onUser(session?.user ?? null);
      if (event === "SIGNED_OUT") {
        loadedFor = null;
        clearProfileDraft();
        usePlanStore.getState().setUserId(null);
      }
    });

    // write-through: push plan changes to Postgres while signed in. save()
    // works out what's unsaved from the store itself, so edits to several plans
    // inside the delay all go, and recording a save doesn't cause another.
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = usePlanStore.subscribe((state, prevState) => {
      const userId = state.userId;
      if (!userId || state.plans === prevState.plans) return;
      // only the owner's own deletions propagate -- a collaborator
      // removing their local copy of a shared plan just drops it locally
      // (leaving a collaboration isn't wired up yet, see CLAUDE.md)
      if (prevState.userId === userId) {
        for (const [id, p] of Object.entries(prevState.plans)) {
          if (!state.plans[id] && p.ownerId === userId && !p.readOnly) sync.queueDelete(id);
        }
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void sync.save(), 600);
    });

    // retry on reconnect -- 'online' fires most of the time, but a periodic
    // fallback covers the cases (common in installed PWAs) where it doesn't
    const retry = () => {
      if (!navigator.onLine || !signedInAs) return;
      if (loadedFor === signedInAs) void sync.save();
      else whenHydrated(() => void loadAccount());
    };
    window.addEventListener("online", retry);
    const interval = setInterval(retry, 30_000);

    return () => {
      cancelled = true;
      sub.subscription.unsubscribe();
      unsubscribe();
      if (timer) clearTimeout(timer);
      window.removeEventListener("online", retry);
      clearInterval(interval);
    };
  }, [setUser, router]);

  // Publish dates only, after hydration AND the signed-in plan merge.
  // Keep work serialized and derive each payload from the latest active plan.
  useEffect(() => {
    const supabase = createClient();
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let chain = Promise.resolve();
    function schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        chain = chain.then(async () => {
          if (stopped || !usePlanStore.persist.hasHydrated()) return;
          const state = usePlanStore.getState();
          const id = useAuthStore.getState().user?.id;
          if (!id || id !== state.userId) return;
          try { await syncFreeWeekends(supabase, id, freeWeekends(state.plans[state.activeId])); }
          catch { /* Offline: retry on reconnect/focus and the periodic sweep. */ }
        });
      }, 300);
    }
    const offPlans = usePlanStore.subscribe((state, prev) => {
      if (state.activeId !== prev.activeId || state.plans !== prev.plans || state.userId !== prev.userId) schedule();
    });
    const offAuth = useAuthStore.subscribe(schedule);
    const offHydrated = usePlanStore.persist.onFinishHydration(schedule);
    if (usePlanStore.persist.hasHydrated()) schedule();
    window.addEventListener("wherenext-social-settings", schedule);
    window.addEventListener("online", schedule);
    window.addEventListener("focus", schedule);
    const retry = setInterval(schedule, 30_000);
    return () => {
      stopped = true; offPlans(); offAuth(); offHydrated();
      if (timer) clearTimeout(timer);
      clearInterval(retry);
      window.removeEventListener("wherenext-social-settings", schedule);
      window.removeEventListener("online", schedule);
      window.removeEventListener("focus", schedule);
    };
  }, []);

  return null;
}
