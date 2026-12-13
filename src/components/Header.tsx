"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, LogOut, Menu, MessageCircle, Settings, User, X } from "lucide-react";
import { useActivePlan, usePlanStore } from "@/lib/store/plan";
import { useAuthStore } from "@/lib/store/auth";
import { createClient } from "@/lib/supabase/client";
import { HOMES } from "@/data/homes";
import { EUROPEAN_CITIES } from "@/data/europeanCities";
import { useCustomHomesStore } from "@/lib/store/customHomes";
import { lookupCity } from "@/lib/resolveHome";
import { makeCtx } from "@/lib/calc/context";
import { grandTotals } from "@/lib/calc/costs";
import { describeTerm } from "@/lib/calc/semester";
import { formatMoney, RATES_AS_OF } from "@/lib/calc/currency";
import { useInbox } from "./social/useInbox";
import BrandIcon from "./BrandIcon";
import ContextSwitcher from "./header/ContextSwitcher";
import NavMoreMenu from "./header/NavMoreMenu";
import UserMenu from "./header/UserMenu";
import { MORE_NAV, PRIMARY_NAV, isActive } from "./header/nav";

// The app's top bar. Desktop (xl+): one row -- brand, five pages + More,
// then the Home/Plan switcher, the total, messages and the account menu.
// Below xl: brand, total, avatar and a menu button that opens a drawer.
// All colors come from the theme tokens in globals.css; every control in the
// bar uses the shared .hdr-ctl class so heights and radii match.
export default function Header() {
  const pathname = usePathname();
  const { id, home, bag, placements, defaultTravelers, semester } = useActivePlan();
  const setHome = usePlanStore((s) => s.setHome);
  const switchPlan = usePlanStore((s) => s.switchPlan);
  const plans = usePlanStore((s) => s.plans);
  const currency = usePlanStore((s) => s.defaultCurrency);
  const user = useAuthStore((s) => s.user);
  const authLoading = useAuthStore((s) => s.loading);
  const total = grandTotals(placements, makeCtx(home, bag), defaultTravelers ?? 1).total;
  const term = describeTerm(semester);
  const { chats } = useInbox();
  const unread = chats.reduce((n, c) => n + Number(c.unread_count), 0);

  const customHomes = useCustomHomesStore((s) => s.homes);
  const addHome = useCustomHomesStore((s) => s.addHome);
  const [addingCity, setAddingCity] = useState(false);
  const [cityInput, setCityInput] = useState("");
  const [geocoding, setGeocoding] = useState(false);
  const [geocodeError, setGeocodeError] = useState<string | null>(null);
  const [manualEntry, setManualEntry] = useState(false);
  const [manualCountry, setManualCountry] = useState("");
  const [manualLat, setManualLat] = useState("");
  const [manualLon, setManualLon] = useState("");

  // The drawer remembers the page it was opened on, so navigating anywhere
  // closes it without an effect.
  const [menuOpenAt, setMenuOpenAt] = useState<string | null>(null);
  const menuOpen = menuOpenAt === pathname;
  const closeMenu = () => setMenuOpenAt(null);

  useEffect(() => {
    if (!menuOpen) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMenuOpenAt(null);
        document.getElementById("header-menu-button")?.focus();
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  async function handleAddCity() {
    const q = cityInput.trim();
    if (!q) return;
    setGeocoding(true);
    setGeocodeError(null);
    setManualEntry(false);
    const result = await lookupCity(q);
    setGeocoding(false);
    if ("error" in result) {
      setGeocodeError(result.error);
      return;
    }
    addHome(result.city, { lat: result.lat, lon: result.lon, country: result.country });
    setHome(result.city);
    setAddingCity(false);
    setCityInput("");
  }

  function confirmManualEntry() {
    const lat = Number(manualLat);
    const lon = Number(manualLon);
    if (!cityInput.trim() || Number.isNaN(lat) || Number.isNaN(lon)) return;
    const city = cityInput.trim();
    addHome(city, { lat, lon, country: manualCountry.trim() });
    setHome(city);
    setAddingCity(false);
    setManualEntry(false);
    setGeocodeError(null);
    setCityInput("");
  }

  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    // The app is signed-in only now, so there's nothing left to refresh into.
    // A full load (not router.push) also drops the client router's cached
    // pages, so Back can't flash app screens after signing out.
    window.location.assign("/welcome");
  }

  const planIds = Object.keys(plans).sort((a, b) => plans[b].updated - plans[a].updated);
  const homeOptions = [
    ...Object.keys(HOMES).map((h) => ({ value: h, label: h })),
    ...Object.keys(customHomes).map((h) => ({ value: h, label: h })),
  ];
  const planOptions = planIds.map((pid) => ({ value: pid, label: plans[pid].name }));
  const displayName =
    (user?.user_metadata?.full_name as string | undefined) ?? (user?.user_metadata?.name as string | undefined);

  const inputClass =
    "rounded-lg border border-border bg-surface-muted px-2 py-1.5 text-sm text-ink placeholder:text-muted";

  const addCityForm = (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex items-center gap-1.5">
        <input
          autoFocus
          type="text"
          list="header-city-options"
          value={cityInput}
          onChange={(e) => setCityInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && handleAddCity()}
          placeholder="Type a city…"
          aria-label="City name"
          className={`${inputClass} min-w-0 flex-1`}
        />
        <datalist id="header-city-options">
          {[...Object.keys(HOMES), ...Object.keys(EUROPEAN_CITIES)].map((c) => (
            <option key={c} value={c} />
          ))}
        </datalist>
        <button
          type="button"
          onClick={handleAddCity}
          disabled={geocoding}
          aria-label="Add city"
          className="hdr-ctl hdr-ctl-icon hdr-ctl-active disabled:opacity-50"
        >
          {geocoding ? "…" : <Check size={16} aria-hidden />}
        </button>
        <button
          type="button"
          onClick={() => {
            setAddingCity(false);
            setGeocodeError(null);
            setManualEntry(false);
          }}
          aria-label="Cancel adding a city"
          className="hdr-ctl hdr-ctl-icon"
        >
          <X size={16} aria-hidden />
        </button>
      </div>
      {geocodeError && !manualEntry && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-danger">{geocodeError}</span>
          <button type="button" onClick={() => setManualEntry(true)} className="btn btn-ghost btn-sm">
            Enter coordinates manually
          </button>
        </div>
      )}
      {manualEntry && (
        <div className="flex flex-wrap items-center gap-1.5">
          <input
            type="text"
            value={manualCountry}
            onChange={(e) => setManualCountry(e.target.value)}
            placeholder="Country"
            aria-label="Country"
            className={`${inputClass} w-24`}
          />
          <input
            type="number"
            step="any"
            value={manualLat}
            onChange={(e) => setManualLat(e.target.value)}
            placeholder="Lat"
            aria-label="Latitude"
            className={`${inputClass} w-20`}
          />
          <input
            type="number"
            step="any"
            value={manualLon}
            onChange={(e) => setManualLon(e.target.value)}
            placeholder="Lon"
            aria-label="Longitude"
            className={`${inputClass} w-20`}
          />
          <button type="button" onClick={confirmManualEntry} className="btn btn-primary btn-sm">
            Use
          </button>
        </div>
      )}
    </div>
  );

  const contextSwitcher = (fullWidth: boolean) => (
    <ContextSwitcher
      home={home}
      homeOptions={homeOptions}
      onHomeChange={setHome}
      onOtherCity={() => setAddingCity(true)}
      addingCity={addingCity}
      addCityForm={addCityForm}
      planId={id}
      planOptions={planOptions}
      onPlanChange={switchPlan}
      fullWidth={fullWidth}
    />
  );

  const totalPill = (
    <div
      className="hdr-ctl hdr-ctl-tint"
      title="Total per person for this plan"
      aria-label={`Total per person: ${formatMoney(total, currency)}`}
    >
      {formatMoney(total, currency)}
    </div>
  );

  // While auth is loading, hold the avatar's space so the bar doesn't jump.
  const account = authLoading ? (
    <span className="hdr-ctl hdr-ctl-icon" aria-hidden />
  ) : user ? (
    <UserMenu email={user.email} name={displayName} onSignOut={handleSignOut} />
  ) : (
    <Link href="/login" className="hdr-ctl hdr-ctl-active">
      Sign in
    </Link>
  );

  const drawerLink = (href: string, label: string, extra?: React.ReactNode) => {
    const here = isActive(href, pathname);
    return (
      <Link
        key={href}
        href={href}
        onClick={closeMenu}
        aria-current={here ? "page" : undefined}
        className={`hdr-menu-item justify-between ${here ? "hdr-menu-item-active" : ""}`}
      >
        {label}
        {extra}
      </Link>
    );
  };

  return (
    <header className="sticky top-0 z-50 border-b border-border bg-surface/95 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
        <Link href="/" className="flex min-w-0 items-center gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <BrandIcon size={28} />
          <div className="min-w-0">
            <div className="font-heading text-xl leading-none font-semibold text-ink">WhereNext</div>
            <div
              className="truncate text-[10.5px] leading-tight font-medium tracking-wide text-muted"
              title={currency !== "USD" ? `Prices shown in ${currency}; rates approx., ${RATES_AS_OF}` : undefined}
            >
              {term ? `${term.season.toUpperCase()} ${term.year} · ` : ""}PER PERSON {currency}
              {currency !== "USD" && (
                <span className="ml-1 normal-case tracking-normal">(rates approx., {RATES_AS_OF})</span>
              )}
            </div>
          </div>
        </Link>

        {/* desktop */}
        <nav aria-label="Main" className="hidden shrink-0 items-center gap-1 xl:flex">
          {PRIMARY_NAV.map((item) => {
            const here = isActive(item.href, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.fullLabel}
                aria-current={here ? "page" : undefined}
                className={`hdr-ctl ${here ? "hdr-ctl-active" : ""}`}
              >
                {item.label}
              </Link>
            );
          })}
          <NavMoreMenu pathname={pathname} />
        </nav>

        <div className="ml-auto hidden min-w-0 items-center gap-2 xl:flex">
          {contextSwitcher(false)}
          {totalPill}
          <Link
            href="/messages"
            aria-label={`Messages${unread ? `, ${unread} unread` : ""}`}
            aria-current={isActive("/messages", pathname) ? "page" : undefined}
            className={`hdr-ctl hdr-ctl-icon relative ${isActive("/messages", pathname) ? "hdr-ctl-active" : ""}`}
          >
            <MessageCircle size={16} aria-hidden />
            {unread > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-semibold text-white ring-2 ring-surface">
                {unread > 99 ? "99+" : unread}
              </span>
            )}
          </Link>
          {account}
        </div>

        {/* below xl */}
        <div className="ml-auto flex shrink-0 items-center gap-2 xl:hidden">
          {totalPill}
          {account}
          <button
            id="header-menu-button"
            type="button"
            onClick={() => setMenuOpenAt(menuOpen ? null : pathname)}
            className="hdr-ctl hdr-ctl-icon relative"
            aria-label={menuOpen ? "Close menu" : `Open menu${unread ? `, ${unread} unread messages` : ""}`}
            aria-expanded={menuOpen}
            aria-controls="header-drawer"
          >
            {menuOpen ? <X size={18} aria-hidden /> : <Menu size={18} aria-hidden />}
            {unread > 0 && !menuOpen && (
              <span aria-hidden className="absolute top-1 right-1 h-2 w-2 rounded-full bg-primary ring-2 ring-surface" />
            )}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div id="header-drawer" className="border-t border-border bg-surface xl:hidden">
          <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:px-6">
            {contextSwitcher(true)}
            <nav aria-label="Main" className="flex flex-col gap-0.5">
              {PRIMARY_NAV.map((item) => drawerLink(item.href, item.fullLabel ?? item.label))}
              {MORE_NAV.map((item) => drawerLink(item.href, item.label))}
              {drawerLink(
                "/messages",
                "Messages",
                unread > 0 ? (
                  <span className="rounded-full bg-primary px-1.5 text-[10px] leading-4 font-semibold text-white">
                    {unread > 99 ? "99+" : unread}
                  </span>
                ) : undefined
              )}
            </nav>
            {user && (
              <div className="flex flex-col gap-0.5 border-t border-border pt-3">
                <Link href="/profile" onClick={closeMenu} className={`hdr-menu-item ${isActive("/profile", pathname) ? "hdr-menu-item-active" : ""}`}>
                  <User size={16} aria-hidden />
                  Profile
                </Link>
                <Link href="/settings" onClick={closeMenu} className={`hdr-menu-item ${isActive("/settings", pathname) ? "hdr-menu-item-active" : ""}`}>
                  <Settings size={16} aria-hidden />
                  Settings
                </Link>
                <button type="button" onClick={handleSignOut} className="hdr-menu-item hdr-menu-item-danger">
                  <LogOut size={16} aria-hidden />
                  Sign out
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
