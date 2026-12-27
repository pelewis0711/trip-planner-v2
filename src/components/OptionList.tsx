"use client";

// A searchable, keyboard-friendly list of choices. Used inside the header's
// plan switcher for the home city (145+ of them, hence the search box) and
// the plan.
import { useMemo, useState } from "react";
import Icon from "./ui/Icon";

export interface Option {
  value: string;
  label: string;
}

export default function OptionList({
  label,
  value,
  options,
  onChange,
  searchPlaceholder,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
  /** Leave out for a short list that needs no search box. */
  searchPlaceholder?: string;
}) {
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(-1);

  // The current choice comes first, so it shows without scrolling.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) return options.filter((o) => o.label.toLowerCase().includes(q));
    return [...options].sort((a, b) => Number(b.value === value) - Number(a.value === value));
  }, [options, query, value]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((h) => Math.min(h + 1, filtered.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const pick = filtered[highlighted] ?? (query.trim() ? filtered[0] : undefined);
      if (pick) onChange(pick.value);
    }
  }

  return (
    <div>
      {searchPlaceholder && (
        <input
          type="search"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setHighlighted(-1);
          }}
          onKeyDown={onKeyDown}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          className="field field-sm mb-1 w-full"
        />
      )}
      <div role="group" aria-label={label} className="max-h-44 overflow-y-auto">
        {filtered.length === 0 && <p className="px-3 py-2 text-sm text-muted">No matches</p>}
        {filtered.map((o, i) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={`flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-3 text-left text-sm font-medium text-ink hover:bg-primary-soft pointer-coarse:min-h-11 ${
              i === highlighted ? "bg-primary-soft" : ""
            }`}
          >
            <span className="truncate">{o.label}</span>
            {o.value === value && <Icon name="check" className="text-primary" />}
          </button>
        ))}
      </div>
    </div>
  );
}
