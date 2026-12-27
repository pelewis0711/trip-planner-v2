"use client";

import { useState } from "react";
import type { Plan } from "@/lib/store/plan";
import { usePlanStore } from "@/lib/store/plan";
import Dialog from "@/components/ui/Dialog";
import { Switch } from "@/components/social/controls";
import { createClient } from "@/lib/supabase/client";
import { enableViewShare, disableViewShare, enableCollabShare, disableCollabShare } from "@/lib/supabase/sharing";

function shareUrl(token: string) {
  return `${window.location.origin}/shared/${token}`;
}

export default function SharePanel({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const patchPlan = usePlanStore((s) => s.patchPlan);
  const [busy, setBusy] = useState<"view" | "collab" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<"view" | "collab" | null>(null);

  const toggle = async (kind: "view" | "collab") => {
    setBusy(kind);
    setError(null);
    const supabase = createClient();
    const enabled = kind === "view" ? !!plan.shareViewToken : !!plan.shareCollabToken;
    const fn =
      kind === "view"
        ? enabled
          ? disableViewShare
          : enableViewShare
        : enabled
          ? disableCollabShare
          : enableCollabShare;
    const updated = await fn(supabase, plan.id);
    if (updated) {
      patchPlan(plan.id, {
        shareViewToken: updated.shareViewToken,
        shareCollabToken: updated.shareCollabToken,
        collaboratorIds: updated.collaboratorIds,
      });
    } else {
      setError("Couldn't update sharing. Try again in a moment.");
    }
    setBusy(null);
  };

  const copy = async (kind: "view" | "collab", token: string) => {
    try {
      await navigator.clipboard.writeText(shareUrl(token));
      setCopied(kind);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setError("Couldn't copy. Select the link and copy it yourself.");
    }
  };

  const options = [
    { kind: "view" as const, label: "View link", hint: "Anyone with the link can see this plan.", token: plan.shareViewToken },
    { kind: "collab" as const, label: "Edit link", hint: "Anyone signed in with the link can change it.", token: plan.shareCollabToken },
  ];
  const joined = plan.collaboratorIds?.length ?? 0;

  return (
    <Dialog title="Share plan" subtitle={plan.name} onClose={onClose}>
      <div className="divide-y divide-border">
        {options.map((o) => (
          <div key={o.kind} className="py-3 first:pt-0 last:pb-0">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-ink">{o.label}</p>
                <p className="text-sm text-muted">{o.hint}</p>
              </div>
              <Switch checked={!!o.token} label={o.label} disabled={busy !== null} onChange={() => void toggle(o.kind)} />
            </div>
            {o.token && (
              <div className="mt-2 flex gap-2">
                <input readOnly value={shareUrl(o.token)} aria-label={`${o.label} address`} onFocus={(e) => e.target.select()} className="field field-sm min-w-0 flex-1" />
                <button type="button" onClick={() => copy(o.kind, o.token!)} className="btn btn-secondary btn-sm w-24">
                  {copied === o.kind ? "Copied" : "Copy link"}
                </button>
              </div>
            )}
            {o.kind === "collab" && o.token && joined > 0 && (
              <p className="mt-1.5 text-sm text-muted">{joined} {joined > 1 ? "people have" : "person has"} joined. Turning this off removes them.</p>
            )}
          </div>
        ))}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-danger">{error}</p>}
    </Dialog>
  );
}
