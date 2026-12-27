"use client";

import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { getSharedPlan, joinPlanAsCollaborator } from "@/lib/supabase/sharing";
import { fetchSharedOwnerEmail } from "@/lib/supabase/profiles";
import { usePlanStore, type Plan } from "@/lib/store/plan";
import { useAuthStore } from "@/lib/store/auth";
import { planGrandTotals, planSlotSummary } from "@/lib/planTotals";
import { getSlotsForPlan } from "@/lib/calc/semester";
import { formatMoney } from "@/lib/calc/currency";

export default function SharedPlanPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const authLoading = useAuthStore((s) => s.loading);
  const currency = usePlanStore((s) => s.defaultCurrency);
  const money = (n: number) => formatMoney(n, currency);

  const [plan, setPlan] = useState<Plan | null>(null);
  const [ownerEmail, setOwnerEmail] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "not-found">("loading");
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const supabase = createClient();
    getSharedPlan(supabase, token).then(async (p) => {
      if (cancelled) return;
      if (!p) {
        setStatus("not-found");
        return;
      }
      setPlan(p);
      // Not fetchProfileEmails: since 0009_lock_down_profiles.sql the `profiles`
      // policy hides the owner from a visitor who hasn't joined this plan yet,
      // which is exactly who this page is for. The token-scoped RPC returns just
      // the owner's email for this one plan instead.
      if (p.ownerId) {
        const email = await fetchSharedOwnerEmail(supabase, token);
        if (!cancelled) setOwnerEmail(email);
      }
      setStatus("ready");
    });
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (status === "loading") return <Centered>Loading shared plan…</Centered>;
  if (status === "not-found" || !plan) {
    return <Centered>This link no longer works. Ask for a new one.</Centered>;
  }

  const isCollabLink = plan.shareCollabToken === token;
  const g = planGrandTotals(plan);
  const slots = getSlotsForPlan(plan).filter((s) => plan.placements[s.id]?.stops.length);

  const handleJoin = async () => {
    if (authLoading) return;
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/shared/${token}`)}`);
      return;
    }
    setJoining(true);
    const supabase = createClient();
    await accountLoaded(user.id);
    const joined = await joinPlanAsCollaborator(supabase, token);
    setJoining(false);
    if (!joined) {
      alert("Couldn't join this plan. Try again in a moment.");
      return;
    }
    usePlanStore.getState().mergeRemote([joined]);
    usePlanStore.getState().switchPlan(joined.id);
    router.push("/itinerary");
  };

  const handleAddToCompare = () => {
    usePlanStore.getState().addSharedPlan(plan);
    // Compare lives inside the app, which is signed-in only. The plan is
    // already saved on this device, so it's waiting there after sign-in.
    router.push(user ? "/plans" : `/login?${new URLSearchParams({ next: "/plans" })}`);
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <div className="rounded-card border border-border bg-surface p-5">
        <h1 className="font-heading text-2xl font-semibold text-ink">{plan.name}</h1>
        <p className="mt-0.5 text-sm text-muted">
          {[ownerEmail && `Shared by ${ownerEmail}`, plan.home && `from ${plan.home}`, isCollabLink ? "you can edit" : "view only"].filter(Boolean).join(" · ")}
        </p>

        <p className="mt-3 text-xl font-semibold text-ink tabular-nums">
          {money(g.total)}
          <span className="ml-2 text-sm font-normal text-muted">
            per person, {g.count} trip{g.count === 1 ? "" : "s"}, {g.nights} night{g.nights === 1 ? "" : "s"}
          </span>
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {isCollabLink && (
            <button type="button" onClick={handleJoin} disabled={joining || authLoading} className="btn btn-primary btn-lg">
              {joining
                ? "Joining…"
                : authLoading
                  ? "Checking sign-in…"
                  : user
                    ? "Edit together"
                    : "Sign in to edit together"}
            </button>
          )}
          <button type="button" onClick={handleAddToCompare} className={`btn btn-lg ${isCollabLink ? "btn-secondary" : "btn-primary"}`}>
            {user || authLoading ? "Compare with my plan" : "Sign in to compare with my plan"}
          </button>
        </div>
      </div>

      <h2 className="mt-6 mb-2 font-heading text-lg font-semibold text-ink">Trips</h2>
      <div className="space-y-2">
        {slots.length ? (
          slots.map((s) => (
            <div key={s.id} id={`slot-${s.id}`} className="scroll-mt-24 rounded-xl border border-border bg-surface p-3 text-sm">
              <div className="text-xs text-muted">
                {s.label} · {s.date}
              </div>
              <div className="text-ink">{planSlotSummary(plan, s.id)}</div>
            </div>
          ))
        ) : (
          <div className="text-sm text-muted">No trips planned yet.</div>
        )}
      </div>
    </div>
  );
}

/** Resolves once this account's own plans are in the store, so the joined plan
 * lands among them. Gives up after 5 s; the plan is then picked up by the
 * account load itself whenever that succeeds. */
function accountLoaded(userId: string): Promise<void> {
  if (usePlanStore.getState().userId === userId) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(finish, 5000);
    const unsubscribe = usePlanStore.subscribe((s) => {
      if (s.userId === userId) finish();
    });
  });
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-1 items-center justify-center px-4 py-12 text-center text-sm text-muted">
      {children}
    </div>
  );
}
