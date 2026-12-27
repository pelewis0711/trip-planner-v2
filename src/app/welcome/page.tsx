import type { Metadata } from "next";
import Link from "next/link";
import BrandIcon from "@/components/BrandIcon";
import { safeNext } from "@/lib/auth/gate";

// The signed-out front door. src/proxy.ts sends every signed-out page request
// here (with ?next= set to where they were headed) and sends signed-in visitors
// straight on into the app, so this page only ever renders for someone who
// isn't signed in: no Header, no plan store, nothing that assumes an account.
export const metadata: Metadata = {
  title: "WhereNext — plan your semester abroad",
};

const POINTS: [strong: string, rest: string][] = [
  ["Your calendar", "Every free weekend and break, from your program's dates"],
  ["Real costs", "Flights, stays, food and activities, alone or with friends"],
  ["212 trips in 43 countries", "With live fares where they exist and a Schengen day count"],
];

export default async function WelcomePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const { next } = await searchParams;
  const destination = safeNext(typeof next === "string" ? next : null);
  const signInHref = destination === "/" ? "/login" : `/login?${new URLSearchParams({ next: destination })}`;

  return (
    <div className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center px-4 py-10 sm:px-6">
      <div className="flex items-center gap-2">
        <BrandIcon size={32} />
        <span className="font-heading text-2xl leading-none font-semibold text-ink">WhereNext</span>
      </div>

      <h1 className="mt-6 font-heading text-2xl leading-tight font-semibold text-ink sm:text-3xl">
        Plan every weekend of your semester abroad.
      </h1>
      <p className="mt-3 text-muted">
        See what the whole semester costs before you book anything.
      </p>

      <dl className="mt-6 space-y-3 border-t border-border pt-5">
        {POINTS.map(([strong, rest]) => (
          <div key={strong}>
            <dt className="font-semibold text-ink">{strong}</dt>
            <dd className="text-sm text-muted">{rest}</dd>
          </div>
        ))}
      </dl>

      <Link href={signInHref} className="btn btn-primary btn-lg mt-7 w-full">
        Sign in with your school email
      </Link>
      <p className="mt-3 text-center text-xs text-muted">
        You need a university email, usually one ending in .edu.{" "}
        <Link href="/privacy" className="link">
          Privacy
        </Link>
      </p>
    </div>
  );
}
