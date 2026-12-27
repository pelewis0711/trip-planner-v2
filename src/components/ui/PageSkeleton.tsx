/** Placeholder with the shape of a planning page: heading, a toolbar row and
 * a grid of blocks. Shown while saved plans load, so an empty state never
 * flashes for someone who has trips. */
export default function PageSkeleton({ blocks = 6, tall = false }: { blocks?: number; tall?: boolean }) {
  return (
    <div role="status" aria-label="Loading" className="page">
      <div className="skeleton h-8 w-52" />
      <div className="skeleton mt-2 h-4 w-72 max-w-full" />
      <div className="skeleton mt-5 h-10 w-full" />
      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: blocks }, (_, i) => (
          <div key={i} className={`skeleton rounded-card ${tall ? "h-80" : "h-32"}`} />
        ))}
      </div>
    </div>
  );
}

/** Same idea for the narrow list pages (friends, messages, groups). */
export function ListSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div role="status" aria-label="Loading" className="space-y-3">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-20 rounded-card" />
      ))}
    </div>
  );
}
