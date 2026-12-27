"use client";

import Link from "next/link";
import { createClient } from "@/lib/supabase/client";
import { useAuthStore } from "@/lib/store/auth";
import { useSyncStatus } from "@/lib/useSyncStatus";
import Menu from "./ui/Menu";

export async function signOut() {
  await createClient().auth.signOut();
  // The app is signed-in only, so there's nothing left to refresh into. A full
  // load (not router.push) also drops the client router's cached pages, so
  // Back can't flash app screens after signing out.
  window.location.assign("/welcome");
}

/** Account button: initials, a dot for whether changes are saved, and the
 * account links. */
export default function UserMenu({ pathname }: { pathname: string }) {
  const user = useAuthStore((s) => s.user);
  const loading = useAuthStore((s) => s.loading);
  const sync = useSyncStatus();

  if (loading) return <span className="h-9 w-9 shrink-0" />;
  if (!user) {
    return (
      <Link href="/login" className="btn btn-primary btn-sm shrink-0">
        Sign in
      </Link>
    );
  }

  const email = user.email ?? "";
  const initials = email.replace(/@.*/, "").split(/[._-]+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join("") || "?";

  return (
    <Menu
      label={`Account menu. ${sync.label}`}
      className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-soft text-sm font-semibold text-primary hover:bg-border pointer-coarse:h-10 pointer-coarse:w-10"
      header={
        <>
          <p className="max-w-56 truncate text-sm text-ink">{email}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted">
            <span className={`h-2 w-2 shrink-0 rounded-full ${sync.dot}`} />
            {sync.label}
          </p>
        </>
      }
      items={[
        { label: "Profile", href: "/profile", active: pathname.startsWith("/profile") },
        { label: "Settings", href: "/settings", active: pathname.startsWith("/settings") },
        { label: "Sign out", onSelect: () => void signOut(), danger: true },
      ]}
    >
      {initials}
      <span className={`absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-surface ${sync.dot}`} />
    </Menu>
  );
}
