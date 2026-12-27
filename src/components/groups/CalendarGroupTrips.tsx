"use client";
import Link from "next/link";
import { useActivePlan } from "@/lib/store/plan";
import { tripConflicts, type TripSummary } from "@/lib/social/groups";
import { weekendLabel } from "@/lib/social/friends";
import { useGroupData } from "./useGroupData";
export default function CalendarGroupTrips() {
  const plan = useActivePlan();
  const { data, error } = useGroupData<TripSummary[]>("list_group_trips");
  const going = data?.filter((t) => t.my_status === "going") ?? [];
  if (error)
    return (
      <p className="mt-4 text-sm text-muted">
        Couldn&apos;t load your group weekends.{" "}
        <Link className="link" href="/groups">Open groups</Link>
      </p>
    );
  if (!going.length) return null;
  return (
    <section aria-label="Group weekends" className="mt-4 divide-y divide-border rounded-card border border-border bg-surface px-4 text-sm">
      {going.map((t) => {
        const conflicts = tripConflicts(plan, t);
        return (
          <p key={t.id} className="flex min-h-11 flex-wrap items-center gap-x-3 py-2">
            <span className="text-muted">Group weekend</span>
            <Link href={`/weekends/${t.id}`} className="link font-semibold">{t.title}</Link>
            <span className="text-ink">{weekendLabel(t)}</span>
            {!!conflicts.length && (
              <span className="text-warning">You also have a trip on {conflicts.map((s) => s.label).join(", ")}</span>
            )}
          </p>
        );
      })}
    </section>
  );
}
