import Icon from "./Icon";

/** − n + control for nights and travelers. */
export default function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  hint?: React.ReactNode;
}) {
  const btn =
    "flex h-8 w-8 items-center justify-center text-ink hover:bg-primary-soft disabled:opacity-35 disabled:hover:bg-transparent pointer-coarse:h-11 pointer-coarse:w-11";
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm">
      <span className="text-muted">{label}</span>
      <span className="inline-flex items-center overflow-hidden rounded-lg border border-border bg-surface">
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(value - 1)} className={btn}>
          <span aria-hidden="true">−</span>
        </button>
        <span aria-live="polite" className="w-7 text-center font-semibold text-ink tabular-nums">{value}</span>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(value + 1)} className={btn}>
          <Icon name="plus" size={14} />
        </button>
      </span>
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </div>
  );
}
