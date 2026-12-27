/** The one page heading: title, an optional line of facts, and the page's
 * actions on the right. Sits on the page, not in a card. */
export default function PageHeader({
  title,
  meta,
  actions,
  back,
}: {
  title: React.ReactNode;
  meta?: React.ReactNode;
  actions?: React.ReactNode;
  back?: React.ReactNode;
}) {
  return (
    <div>
      {back && <div className="mb-1 flex flex-wrap gap-x-4 text-sm">{back}</div>}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h1 className="font-heading text-2xl leading-tight font-semibold text-ink">{title}</h1>
          {meta && <p className="mt-0.5 text-sm text-muted">{meta}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div>}
      </div>
    </div>
  );
}
