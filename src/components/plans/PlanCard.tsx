"use client";

import { useState } from "react";
import type { Plan } from "@/lib/store/plan";
import { usePlanStore } from "@/lib/store/plan";
import { planGrandTotals } from "@/lib/planTotals";
import { makeCtx } from "@/lib/calc/context";
import { blendedTotals } from "@/lib/calc/costs";
import { exportPlanXlsx } from "@/lib/excel";
import { useLivePriceStore } from "@/lib/store/livePrices";
import { useLiveHotelPriceStore } from "@/lib/store/liveHotelPrices";
import { formatMoney } from "@/lib/calc/currency";
import SharePanel from "./SharePanel";
import SemesterPanel from "./SemesterPanel";
import Icon from "@/components/ui/Icon";
import Menu, { type MenuItem } from "@/components/ui/Menu";

export default function PlanCard({
  plan,
  isActive,
  isCompared,
  currentUserId,
  onOpen,
  onDuplicate,
  onRename,
  onExport,
  onDelete,
  onToggleCompare,
  onRemoveShared,
}: {
  plan: Plan;
  isActive: boolean;
  isCompared: boolean;
  currentUserId?: string;
  onOpen: () => void;
  onDuplicate: () => void;
  onRename: (name: string) => void;
  onExport: () => void;
  onDelete: () => void;
  onToggleCompare: () => void;
  onRemoveShared: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [nameInput, setNameInput] = useState(plan.name);
  const [buildingXlsx, setBuildingXlsx] = useState(false);
  const [panel, setPanel] = useState<"share" | "semester" | null>(null);
  const g = planGrandTotals(plan);
  // Same rule as the Itinerary page: booked prices count in place of estimates.
  const projected = blendedTotals(plan.placements, makeCtx(plan.home, plan.bag), plan.defaultTravelers ?? 1).blend;
  const overBudget = plan.budget !== null && projected > plan.budget;
  const isOwner = !plan.ownerId || plan.ownerId === currentUserId;
  const isCollaboration = !plan.readOnly && plan.sharingEnded === undefined && plan.ownerId && plan.ownerId !== currentUserId;
  const livePrices = useLivePriceStore((s) => s.prices);
  const liveHotelPrices = useLiveHotelPriceStore((s) => s.prices);
  const currency = usePlanStore((s) => s.defaultCurrency);
  const money = (n: number) => formatMoney(n, currency);

  const handleExportXlsx = async () => {
    setBuildingXlsx(true);
    try {
      await exportPlanXlsx(plan, livePrices, liveHotelPrices);
    } catch {
      alert("Something went wrong building the Excel file. Try again in a moment.");
    } finally {
      setBuildingXlsx(false);
    }
  };

  const menuItems: MenuItem[] = [
    {
      label: "Rename",
      onSelect: () => {
        setNameInput(plan.name);
        setRenaming(true);
      },
    },
    { label: "Duplicate", onSelect: onDuplicate },
    ...(isOwner ? [{ label: "Semester dates", onSelect: () => setPanel("semester") }] : []),
    { label: "Download Excel", onSelect: handleExportXlsx, disabled: buildingXlsx },
    { label: "Download plan file", onSelect: onExport },
    ...(isOwner ? [{ label: "Delete", onSelect: onDelete, danger: true }] : []),
  ];

  return (
    <article className={`rounded-card border bg-surface p-4 ${isActive ? "border-primary" : "border-border"}`}>
      <div className="flex items-start justify-between gap-2">
        {renaming ? (
          <input
            type="text"
            autoFocus
            aria-label="Plan name"
            value={nameInput}
            onChange={(e) => setNameInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setRenaming(false);
            }}
            onBlur={() => {
              onRename(nameInput);
              setRenaming(false);
            }}
            className="field field-sm min-w-0 flex-1 font-semibold"
          />
        ) : (
          <h2 className="min-w-0 pt-1 font-heading text-base leading-snug font-semibold break-words text-ink">{plan.name}</h2>
        )}
        {!plan.readOnly && (
          <Menu label={`More actions for ${plan.name}`} className="btn btn-quiet btn-icon -mt-0.5 -mr-1.5" items={menuItems}>
            <Icon name="more" />
          </Menu>
        )}
      </div>

      <p className="text-sm text-muted">
        {[
          plan.home,
          `${g.count} trip${g.count === 1 ? "" : "s"}`,
          g.count > 0 && `${g.nights} night${g.nights === 1 ? "" : "s"}`,
        ].filter(Boolean).join(" · ")}
      </p>
      <p className="mt-2 text-xl font-semibold text-ink tabular-nums">
        {money(g.total)}
        {plan.budget !== null && (
          <span className={`ml-2 text-sm font-medium ${overBudget ? "text-danger" : "text-muted"}`}>
            {money(Math.abs(plan.budget - projected))} {overBudget ? "over" : "under"} budget
          </span>
        )}
      </p>
      {(plan.readOnly || isCollaboration) && (
        <p className="mt-1 text-xs text-muted">
          {plan.readOnly ? "A friend's plan, view only" : "Shared with you to edit"}
          {plan.lastEditedBy && `. Last edited: ${plan.lastEditedBy}`}
          {plan.lastEditedBy && plan.lastEditedAt ? `, ${new Date(plan.lastEditedAt).toLocaleDateString()}` : ""}
        </p>
      )}

      {plan.sharingEnded !== undefined && <p className="mt-1 text-xs text-muted">No longer shared with you</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {plan.readOnly ? (
          <button type="button" onClick={onRemoveShared} className="btn btn-danger btn-sm -ml-3">
            Remove
          </button>
        ) : (
          <>
            {isActive ? (
              <span className="inline-flex h-9 items-center gap-1.5 text-sm font-semibold text-primary">
                <Icon name="check" /> Open now
              </span>
            ) : (
              <button type="button" onClick={onOpen} className="btn btn-secondary btn-sm">
                Open
              </button>
            )}
            {isOwner && (
              <button type="button" onClick={() => setPanel("share")} className="btn btn-quiet btn-sm">
                Share
              </button>
            )}
          </>
        )}
        <label className="ml-auto flex min-h-9 items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={isCompared} onChange={onToggleCompare} className="h-4 w-4 accent-primary" />
          Compare
        </label>
      </div>
      {buildingXlsx && <p role="status" className="mt-2 text-sm text-muted">Building the Excel file…</p>}

      {panel === "share" && <SharePanel plan={plan} onClose={() => setPanel(null)} />}
      {panel === "semester" && <SemesterPanel plan={plan} onClose={() => setPanel(null)} />}
    </article>
  );
}
