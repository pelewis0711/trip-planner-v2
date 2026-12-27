import Icon from "@/components/ui/Icon";

function tips(studyingInEurope: boolean) {
  return [
    ["Flights", "4–8 weeks ahead, or 2–3 months for holiday weekends. Budget fares climb fast in the last two weeks. Tuesday and Wednesday are cheapest."],
    [
      "Trains and buses",
      "Regional routes cost the same any day. High-speed and scenic trains (Spain, Italy, France, Switzerland) are cheapest the day booking opens, about 2–3 months out." +
        (studyingInEurope ? " Reserve Eurail seats early on popular lines." : ""),
    ],
    ["Stays", "3–6 weeks ahead, or 2–3 months for event weekends. Choose free cancellation and rebook if the price drops."],
    ["Activities", "Most are walk-up. Alhambra, Sagrada Família, the Last Supper, Anne Frank House and the Vatican sell out: book 3–8 weeks ahead."],
  ] as const;
}

export default function CheatSheet({ studyingInEurope = true }: { studyingInEurope?: boolean }) {
  return (
    <details className="disclosure rounded-card border border-border bg-surface">
      <summary className="min-h-12 px-4 font-semibold text-ink sm:px-5">
        When to book
        <Icon name="chevronDown" className="ml-auto text-muted" />
      </summary>
      <dl className="grid gap-x-8 gap-y-3 px-4 pb-4 text-sm sm:grid-cols-2 sm:px-5">
        {tips(studyingInEurope).map(([title, body]) => (
          <div key={title}>
            <dt className="font-semibold text-ink">{title}</dt>
            <dd className="text-muted">{body}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
