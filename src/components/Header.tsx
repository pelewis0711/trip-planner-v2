"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { makeCtx } from "@/lib/calc/context";
import { grandTotals } from "@/lib/calc/costs";
import { describeTerm } from "@/lib/calc/semester";
import { formatMoney, RATES_AS_OF } from "@/lib/calc/currency";
import MessageBadge from "./social/MessageBadge";
import BrandIcon from "./BrandIcon";
import ContextSwitcher from "./ContextSwitcher";
import UserMenu, { signOut } from "./UserMenu";
import Icon from "./ui/Icon";
import Menu from "./ui/Menu";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/catalog", label: "Trips" },
  { href: "/calendar", label: "Calendar" },
  { href: "/itinerary", label: "Itinerary" },
  { href: "/plans", label: "Plans" },
];
const MORE = [
  { href: "/friends", label: "Friends" },
  { href: "/people", label: "Find people" },
];
const ACCOUNT = [
  { href: "/profile", label: "Profile" },
  { href: "/settings", label: "Settings" },
];

const isActive = (pathname: string, href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

export default function Header() {
  const pathname = usePathname();
  const { home, bag, placements, defaultTravelers, semester } = useActivePlan();
  const currency = usePlanStore((s) => s.defaultCurrency);
  const total = grandTotals(placements, makeCtx(home, bag), defaultTravelers ?? 1).total;
  const term = describeTerm(semester);

  // Remembering the page the drawer was opened on closes it on any navigation.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const menuOpen = openOn === pathname;
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenOn(null);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const moreActive = MORE.some((m) => isActive(pathname, m.href));
  const pill = (active: boolean) =>
    `inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-sm font-medium whitespace-nowrap transition-colors ${
      active ? "bg-primary text-white" : "text-muted hover:bg-primary-soft hover:text-primary"
    }`;

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-surface/95 backdrop-blur print:hidden">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-1 px-4 sm:gap-2 sm:px-6">
        <Link href="/" className="flex min-w-0 shrink-0 items-center gap-2" aria-label="WhereNext home">
          <BrandIcon size={28} />
          <span className="hidden min-[375px]:block">
            <span className="block font-heading text-xl leading-none font-semibold text-ink">WhereNext</span>
            <span className="hidden text-[11px] leading-tight font-medium text-muted sm:block">
              {term ? `${term.season} ${term.year} · ` : ""}per person, {currency}
              {currency !== "USD" && <span> (rates approx., {RATES_AS_OF})</span>}
            </span>
          </span>
        </Link>

        <nav aria-label="Main" className="ml-4 hidden items-center gap-1 xl:flex">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} aria-current={isActive(pathname, n.href) ? "page" : undefined} className={pill(isActive(pathname, n.href))}>
              {n.label}
            </Link>
          ))}
          <Menu align="left" className={`${pill(moreActive)} gap-1`} items={MORE.map((m) => ({ ...m, active: isActive(pathname, m.href) }))}>
            More
            <Icon name="chevronDown" size={14} />
          </Menu>
        </nav>

        <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
          <div className="hidden min-w-0 xl:block">
            <ContextSwitcher />
          </div>
          <span
            title="Estimated total for this plan, per person"
            className="inline-flex h-9 shrink-0 items-center rounded-full bg-primary-soft px-2.5 text-sm sm:px-3 font-semibold text-primary tabular-nums"
          >
            <span className="sr-only">Plan total per person: </span>
            {formatMoney(total, currency)}
          </span>
          <MessageBadge />
          <UserMenu pathname={pathname} />
          <button
            type="button"
            onClick={() => setOpenOn(menuOpen ? null : pathname)}
            className="btn btn-quiet btn-icon pointer-coarse:w-10 xl:hidden"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
          >
            <Icon name={menuOpen ? "close" : "menu"} size={22} />
          </button>
        </div>
      </div>

      {menuOpen && (
        <div id="mobile-menu" className="max-h-[calc(100dvh-4rem-60px)] overflow-y-auto border-t border-border bg-surface px-4 py-3 sm:px-6 xl:hidden">
          <ContextSwitcher fullWidth />
          <nav aria-label="All pages" className="mt-2">
            {[NAV, MORE, ACCOUNT].map((group, gi) => (
              <div key={gi} className={gi ? "mt-1.5 border-t border-border pt-1.5" : ""}>
                {group.map((n) => {
                  const active = isActive(pathname, n.href);
                  return (
                    <Link
                      key={n.href}
                      href={n.href}
                      onClick={() => setOpenOn(null)}
                      aria-current={active ? "page" : undefined}
                      className={`flex min-h-11 items-center rounded-lg px-3 text-[15px] font-medium ${active ? "bg-primary text-white" : "text-ink hover:bg-primary-soft"}`}
                    >
                      {n.label}
                    </Link>
                  );
                })}
                {group === ACCOUNT && (
                  <button type="button" onClick={() => void signOut()} className="flex min-h-11 w-full items-center rounded-lg px-3 text-[15px] font-medium text-danger">
                    Sign out
                  </button>
                )}
              </div>
            ))}
          </nav>
        </div>
      )}
    </header>
  );
}
