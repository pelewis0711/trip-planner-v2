"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlanStore } from "@/lib/store/plan";
import { useAuthStore } from "@/lib/store/auth";
import { downloadPlanJson, parsePlanFile } from "@/lib/planIO";
import { extractShareToken } from "@/lib/supabase/sharedLink";
import PlanCard from "@/components/plans/PlanCard";
import CompareTable from "@/components/plans/CompareTable";
import PageHeader from "@/components/ui/PageHeader";
import PageSkeleton from "@/components/ui/PageSkeleton";
import { usePlanReady } from "@/lib/store/usePlanReady";

export default function PlansPage() {
  const router = useRouter();
  const ready = usePlanReady();
  const plans = usePlanStore((s) => s.plans);
  const activeId = usePlanStore((s) => s.activeId);
  const compareIds = usePlanStore((s) => s.compareIds);
  const newPlan = usePlanStore((s) => s.newPlan);
  const duplicatePlan = usePlanStore((s) => s.duplicatePlan);
  const renamePlan = usePlanStore((s) => s.renamePlan);
  const deletePlan = usePlanStore((s) => s.deletePlan);
  const switchPlan = usePlanStore((s) => s.switchPlan);
  const importPlans = usePlanStore((s) => s.importPlans);
  const toggleCompare = usePlanStore((s) => s.toggleCompare);
  const compareAll = usePlanStore((s) => s.compareAll);
  const clearCompare = usePlanStore((s) => s.clearCompare);
  const removeSharedPlan = usePlanStore((s) => s.removeSharedPlan);
  const currentUserId = useAuthStore((s) => s.user?.id);

  const fileInput = useRef<HTMLInputElement>(null);
  const [friendLink, setFriendLink] = useState("");

  const ids = Object.keys(plans).sort((a, b) => plans[b].updated - plans[a].updated);
  const validCompareIds = compareIds.filter((id) => plans[id]);

  const handleImport = (file: File) => {
    file
      .text()
      .then((text) => {
        const incoming = parsePlanFile(text);
        if (!incoming.length) throw new Error("That doesn't look like a plan file.");
        importPlans(incoming);
      })
      .catch((err: unknown) => {
        alert(err instanceof Error ? err.message : "Could not read that plan file.");
      });
  };

  const handleDelete = (id: string) => {
    if (confirm(`Delete "${plans[id].name}"? This can't be undone.`)) deletePlan(id);
  };

  const handleOpenFriendLink = () => {
    const token = extractShareToken(friendLink);
    if (!token) {
      alert("That doesn't look like a share link — paste the full link a friend sent you.");
      return;
    }
    setFriendLink("");
    router.push(`/shared/${token}`);
  };

  const handleNew = () => {
    const name = prompt("Name this plan", `Plan ${ids.length + 1}`);
    if (name !== null) newPlan(name.trim() || undefined); // null = cancelled
  };

  if (!ready) return <PageSkeleton blocks={3} />;

  return (
    <div className="page">
      <PageHeader
        title="Plans"
        meta="Try different versions of your semester and compare the cost."
        actions={
          <>
            <button type="button" onClick={() => fileInput.current?.click()} className="btn btn-secondary btn-md">
              Import file
            </button>
            <button type="button" onClick={handleNew} className="btn btn-primary btn-md">
              New plan
            </button>
          </>
        }
      />
      <input
        ref={fileInput}
        type="file"
        accept="application/json,.json"
        aria-label="Import a plan file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleImport(file);
          e.target.value = "";
        }}
      />

      <div className="mt-4 grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {ids.map((id) => (
          <PlanCard
            key={id}
            plan={plans[id]}
            isActive={id === activeId}
            isCompared={validCompareIds.includes(id)}
            currentUserId={currentUserId}
            onOpen={() => switchPlan(id)}
            onDuplicate={() => duplicatePlan(id)}
            onRename={(name) => name.trim() && renamePlan(id, name)}
            onExport={() => downloadPlanJson(plans[id])}
            onDelete={() => handleDelete(id)}
            onToggleCompare={() => toggleCompare(id)}
            onRemoveShared={() => removeSharedPlan(id)}
          />
        ))}
      </div>

      <form
        className="mt-4 flex flex-wrap items-center gap-2 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          handleOpenFriendLink();
        }}
      >
        <label htmlFor="friend-link" className="text-muted">Open a friend&apos;s plan</label>
        <input
          id="friend-link"
          type="text"
          value={friendLink}
          onChange={(e) => setFriendLink(e.target.value)}
          placeholder="Paste their share link"
          className="field field-sm min-w-0 flex-1 basis-56 sm:max-w-md"
        />
        <button disabled={!friendLink.trim()} className="btn btn-secondary btn-sm">Open link</button>
      </form>

      {ids.length > 1 && (
        <section className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-lg font-semibold text-ink">Compare</h2>
            <div className="flex gap-1">
              {validCompareIds.length < ids.length && (
                <button type="button" onClick={compareAll} className="btn btn-quiet btn-sm">Compare all</button>
              )}
              {validCompareIds.length > 0 && (
                <button type="button" onClick={clearCompare} className="btn btn-quiet btn-sm">Clear</button>
              )}
            </div>
          </div>
          <CompareTable plans={plans} planIds={validCompareIds} activeId={activeId} />
        </section>
      )}
    </div>
  );
}
