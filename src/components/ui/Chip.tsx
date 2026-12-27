/** A choice you can switch on and off: filters, interests, dates. */
export default function Chip({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={`min-h-8 shrink-0 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors pointer-coarse:min-h-10 ${
        selected ? "border-primary bg-primary text-white" : "border-border-strong bg-surface text-ink hover:border-primary"
      }`}
    >
      {children}
    </button>
  );
}
