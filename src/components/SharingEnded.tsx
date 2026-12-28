"use client";

import { usePlanStore } from "@/lib/store/plan";

/** Tells a student that a friend's plan isn't shared with them any more, and
 * lets them decide what happens to the copy they still have here. Stays until
 * they choose, reloads included. */
export default function SharingEnded() {
  const plans = usePlanStore((s) => s.plans);
  const keep = usePlanStore((s) => s.keepEndedPlan);
  const remove = usePlanStore((s) => s.deletePlan);

  return Object.values(plans)
    .filter((p) => p.sharingEnded !== undefined)
    .map((p) => (
      <div key={p.id} className="mx-auto w-full max-w-7xl px-4 pt-3 sm:px-6">
        <div role="status" className="rounded-lg border border-border bg-surface p-4 text-sm text-ink">
          <p className="font-semibold break-words">{p.name} is no longer shared with you</p>
          <p className="mt-1 text-muted">
            Your friend stopped sharing it or deleted it. The copy you see here, with any changes you made, is only on this
            device. You can keep it as a separate plan of your own.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => keep(p.id)} className="btn btn-secondary btn-sm">
              Keep as my own plan
            </button>
            <button
              type="button"
              onClick={() => confirm(`Remove "${p.name}" from your plans? This can't be undone.`) && remove(p.id)}
              className="btn btn-danger btn-sm"
            >
              Remove
            </button>
          </div>
        </div>
      </div>
    ));
}
