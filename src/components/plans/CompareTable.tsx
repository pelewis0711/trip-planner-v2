"use client";

import type { Plan } from "@/lib/store/plan";
import { usePlanStore } from "@/lib/store/plan";
import { planGrandTotals, planSlotSummary } from "@/lib/planTotals";
import { weekendRows, type CompareRow } from "@/lib/calc/changeSemester";
import { formatMoney } from "@/lib/calc/currency";

function Row({
  label,
  values,
  fmt,
  highlight = true,
}: {
  label: string;
  values: number[];
  fmt: (n: number) => string;
  /** Color the cheapest green and the priciest red. Costs only. */
  highlight?: boolean;
}) {
  const valid = highlight ? values.filter((v) => !Number.isNaN(v)) : [];
  const best = valid.length ? Math.min(...valid) : null;
  const worst = valid.length ? Math.max(...valid) : null;

  return (
    <tr className="border-b border-border/60">
      <td className="sticky left-0 w-[96px] shrink-0 bg-surface px-2.5 py-2 text-left text-muted sm:w-auto sm:px-3">
        {label}
      </td>
      {values.map((v, i) => {
        const cls =
          valid.length > 1 && best !== worst && v === best
            ? "text-success font-semibold"
            : valid.length > 1 && best !== worst && v === worst
              ? "text-danger"
              : "text-ink";
        return (
          <td key={i} className={`min-w-[92px] px-2.5 py-2 text-right tabular-nums sm:px-3 ${cls}`}>
            {Number.isNaN(v) ? "—" : fmt(v)}
          </td>
        );
      })}
    </tr>
  );
}

export default function CompareTable({
  plans,
  planIds,
  activeId,
}: {
  plans: Record<string, Plan>;
  planIds: string[];
  activeId: string;
}) {
  const currency = usePlanStore((s) => s.defaultCurrency);
  const money = (n: number) => formatMoney(n, currency);

  if (planIds.length < 2) {
    return (
      <p className="mt-1 text-sm text-muted">Tick Compare on two or more plans to see them side by side.</p>
    );
  }

  const chosen = planIds.map((id) => plans[id]).filter(Boolean);
  const totals = chosen.map(planGrandTotals);
  // Group rows only repeat the per-person ones when everyone travels solo.
  const hasGroups = totals.some((t) => t.totalGroup !== t.total);

  // plans being compared can have different semesters (a friend's custom
  // dates vs. the default AAU ones), so slot rows are the union across all
  // of them rather than one fixed list — for same-semester plans (the usual
  // case) this is exactly the same rows as before.
  const cellsOf = ({ ids }: CompareRow) =>
    chosen.map((p, i) => ids[i].map((id) => planSlotSummary(p, id)).filter(Boolean).join(" + ") || null);
  const slotRows = weekendRows(chosen)
    .map((row) => ({ slot: row.slot, cells: cellsOf(row) }))
    .filter(({ cells }) => cells.some(Boolean));

  return (
    <div className="mt-2 overflow-x-auto rounded-card border border-border bg-surface px-2 pb-2 sm:px-4">
      <table className="w-full border-collapse text-sm">
        <caption className="caption-bottom pt-2 text-left text-xs text-muted">Costs: green is lowest, red is highest.</caption>
        <thead>
          <tr className="border-b-2 border-border">
            <th className="sticky left-0 w-[96px] shrink-0 bg-surface px-2.5 py-2 text-left text-sm text-ink sm:w-auto sm:px-3">
              Plan
            </th>
            {chosen.map((p) => (
              <th key={p.id} className="min-w-[92px] px-2.5 py-2 text-right text-sm text-ink sm:px-3">
                {p.name}
                {p.id === activeId && <span className="block text-xs font-normal text-primary">open now</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td colSpan={chosen.length + 1} className="bg-surface-muted px-2.5 py-1.5 text-sm font-semibold text-ink sm:px-3">
              Trips
            </td>
          </tr>
          <tr className="border-b border-border/60">
            <td className="sticky left-0 w-[96px] shrink-0 bg-surface px-2.5 py-2 text-left text-muted sm:w-auto sm:px-3">
              Home base
            </td>
            {chosen.map((p) => (
              <td key={p.id} className="min-w-[92px] px-2.5 py-2 text-right text-ink sm:px-3">
                {p.home}
              </td>
            ))}
          </tr>
          <Row label="Trips scheduled" values={totals.map((t) => t.count)} fmt={String} highlight={false} />
          <Row label="Places visited" values={totals.map((t) => t.stops)} fmt={String} highlight={false} />
          <Row label="Total nights away" values={totals.map((t) => t.nights)} fmt={String} highlight={false} />

          <tr>
            <td colSpan={chosen.length + 1} className="bg-surface-muted px-2.5 py-1.5 text-sm font-semibold text-ink sm:px-3">
              Cost by category
            </td>
          </tr>
          <Row label="Travel" values={totals.map((t) => t.travel)} fmt={money} />
          <Row label="Lodging" values={totals.map((t) => t.lodg)} fmt={money} />
          {hasGroups && <Row label="Lodging, whole group" values={totals.map((t) => t.lodgGroup)} fmt={money} />}
          <Row label="Food" values={totals.map((t) => t.food)} fmt={money} />
          <Row label="Activities" values={totals.map((t) => t.act)} fmt={money} />
          <Row label="Total per person" values={totals.map((t) => t.total)} fmt={money} />
          {hasGroups && <Row label="Total, whole group" values={totals.map((t) => t.totalGroup)} fmt={money} />}
          <Row label="Total with 12% buffer" values={totals.map((t) => t.total * 1.12)} fmt={money} />
          <Row
            label="Per night away"
            values={totals.map((t) => (t.nights ? t.total / t.nights : NaN))}
            fmt={money}
          />

          <tr>
            <td colSpan={chosen.length + 1} className="bg-surface-muted px-2.5 py-1.5 text-sm font-semibold text-ink sm:px-3">
              Where you go each weekend
            </td>
          </tr>
          {slotRows.length ? (
            slotRows.map(({ slot, cells }) => (
              <tr key={slot.id} className="border-b border-border/60">
                <td className="sticky left-0 w-[96px] shrink-0 bg-surface px-2.5 py-2 text-left text-muted sm:w-auto sm:px-3">
                  {slot.label} <span className="text-muted">{slot.date}</span>
                </td>
                {cells.map((c, i) => (
                  <td key={i} className="min-w-[92px] px-2.5 py-2 text-right text-sm whitespace-normal text-ink sm:px-3">
                    {c ?? <span className="text-muted">—</span>}
                  </td>
                ))}
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={chosen.length + 1} className="px-3 py-3 text-center text-muted">
                No trips in these plans yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
