// The header's navigation, in one place so the desktop bar and the mobile
// drawer can never disagree about labels, routes or which item is active.
export interface NavItem {
  href: string;
  label: string; // short label for the bar
  fullLabel?: string; // longer label for the drawer and screen readers
}

export const PRIMARY_NAV: NavItem[] = [
  { href: "/", label: "Overview" },
  { href: "/catalog", label: "Trips", fullLabel: "Trip Catalog" },
  { href: "/calendar", label: "Calendar", fullLabel: "My Calendar" },
  { href: "/itinerary", label: "Itinerary", fullLabel: "Itinerary & Totals" },
  { href: "/plans", label: "Plans", fullLabel: "Plans & Compare" },
];

export const MORE_NAV: NavItem[] = [
  { href: "/friends", label: "Friends" },
  { href: "/people", label: "Find people" },
];

export function isActive(href: string, pathname: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

export function isMoreActive(pathname: string): boolean {
  return MORE_NAV.some((item) => isActive(item.href, pathname));
}

// Two-letter initials for the avatar: from a profile/display name when there
// is one, else from the email's local part ("jane.doe@x" -> "JD", "pel4@x" -> "P").
export function userInitials(name: string | null | undefined, email: string | null | undefined): string {
  const source = name?.trim() || email?.split("@")[0]?.trim() || "";
  const parts = source.split(/[\s._+-]+/).filter(Boolean);
  if (!parts.length) return "?";
  const first = parts[0][0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase();
}
