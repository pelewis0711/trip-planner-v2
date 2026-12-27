"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { groupRpc } from "@/lib/supabase/groups";
import { useGroupData, groupsChanged } from "@/components/groups/useGroupData";
import PageHeader from "@/components/ui/PageHeader";
import { ListSkeleton } from "@/components/ui/PageSkeleton";
import { inputClass } from "@/components/social/controls";
import CreateWeekend from "@/components/groups/CreateWeekend";
import type { TripSummary } from "@/lib/social/groups";
import { weekendLabel } from "@/lib/social/friends";
export default function GroupsPage() {
  const { data, loaded, error } =
    useGroupData<{ id: string; name: string }[]>("list_groups");
  const trips = useGroupData<TripSummary[]>("list_group_trips");
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [weekend, setWeekend] = useState(false);
  async function create() {
    setBusy(true);
    setFailure("");
    try {
      const id = await groupRpc<string>(createClient(), "create_group", {
        p_name: name,
      });
      groupsChanged();
      router.push(`/groups/${id}`);
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Could not create group.");
    } finally {
      setBusy(false);
    }
  }
  const going = { going: "Going", maybe: "Maybe", out: "Not going" } as Record<string, string>;
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-6">
      <PageHeader title="Groups and weekends" back={<Link href="/messages" className="link">Messages</Link>} />

      <section className="mt-5">
        <h2 className="font-heading text-lg font-semibold">Weekends</h2>
        {trips.error && <p role="alert" className="text-danger">{trips.error}</p>}
        {!trips.loaded && <div className="mt-2"><ListSkeleton rows={1} /></div>}
        {!!trips.data?.length && (
          <ul className="mt-2 divide-y divide-border rounded-card border border-border bg-surface">
            {trips.data.map((t) => (
              <li key={t.id}>
                <Link href={`/weekends/${t.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 hover:bg-primary-soft">
                  <span>
                    <span className="block font-semibold">{t.title}</span>
                    <span className="block text-sm text-muted">{weekendLabel(t)}</span>
                  </span>
                  <span className="text-sm text-muted">{going[t.my_status ?? ""] ?? ""}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3">
          {weekend ? (
            <CreateWeekend onCancel={() => setWeekend(false)} />
          ) : (
            <button className="btn btn-secondary btn-md" onClick={() => setWeekend(true)}>Plan a weekend</button>
          )}
        </div>
      </section>

      <section className="mt-8">
        <h2 className="font-heading text-lg font-semibold">Groups</h2>
        <p className="text-sm text-muted">Up to 10 people, with a shared chat.</p>
        {error && <p role="alert" className="text-danger">{error}</p>}
        {!loaded && <div className="mt-2"><ListSkeleton rows={1} /></div>}
        {!!data?.length && (
          <ul className="mt-2 divide-y divide-border rounded-card border border-border bg-surface">
            {data.map((g) => (
              <li key={g.id}>
                <Link href={`/groups/${g.id}`} className="flex min-h-12 items-center px-4 font-semibold hover:bg-primary-soft">{g.name}</Link>
              </li>
            ))}
          </ul>
        )}
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            required
            maxLength={100}
            aria-label="New group name"
            className={`${inputClass} min-w-0 flex-1 basis-48`}
            placeholder="New group name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button disabled={busy || !name.trim()} className="btn btn-secondary btn-md">
            {busy ? "Creating…" : "Create group"}
          </button>
        </form>
        {failure && <p role="alert" className="mt-2 text-danger">{failure}</p>}
      </section>
    </div>
  );
}
