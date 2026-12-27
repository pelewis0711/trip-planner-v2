"use client";

import type { FilterGroup, FilterKey, FilterState } from "@/lib/filters";
import Chip from "./ui/Chip";

export default function FilterPanel({
  groups,
  filters,
  onToggle,
  compact,
}: {
  groups: FilterGroup[];
  filters: FilterState;
  onToggle: (key: FilterKey, val: string) => void;
  compact?: boolean;
}) {
  return (
    <div className={`grid gap-x-8 gap-y-4 border-y border-border py-4 ${compact ? "grid-cols-1" : "sm:grid-cols-2 lg:grid-cols-3"}`}>
      {groups.map((g) => (
        <fieldset key={g.key} className="min-w-0">
          <legend className="mb-1.5 text-sm font-semibold text-ink">{g.label}</legend>
          <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto p-0.5">
            {g.opts.map((o) => (
              <Chip key={o.val} selected={filters[g.key].has(o.val)} onClick={() => onToggle(g.key, o.val)}>
                {o.label}
              </Chip>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
