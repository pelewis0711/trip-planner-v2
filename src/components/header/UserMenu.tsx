"use client";

import Link from "next/link";
import { LogOut, Settings, User } from "lucide-react";
import { useSyncStatus, type SyncState } from "../OfflineIndicator";
import { userInitials } from "./nav";
import { useDropdown } from "./useDropdown";

const DOT: Record<SyncState, string> = {
  synced: "bg-success",
  syncing: "bg-warning",
  offline: "bg-danger",
};

// Avatar button (initials + a sync-status dot) with the account menu: email,
// one-line sync status, Profile, Settings, Sign out.
export default function UserMenu({
  email,
  name,
  onSignOut,
}: {
  email: string | null | undefined;
  name?: string | null;
  onSignOut: () => void;
}) {
  const { open, setOpen, close, rootRef, triggerRef, menuRef, onMenuKeyDown, onTriggerKeyDown } = useDropdown();
  const sync = useSyncStatus();
  const initials = userInitials(name, email);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="user-menu"
        aria-label={`Account menu. ${sync.message}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className="hdr-ctl hdr-ctl-icon hdr-ctl-tint hdr-avatar relative"
      >
        {initials}
        <span
          aria-hidden
          className={`absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${DOT[sync.state]}`}
        />
      </button>
      {open && (
        <div
          id="user-menu"
          ref={menuRef}
          role="menu"
          aria-label="Account"
          onKeyDown={onMenuKeyDown}
          className="hdr-menu right-0 w-64"
        >
          <div className="px-2.5 pt-1.5 pb-2">
            {email && <div className="truncate text-xs text-muted">{email}</div>}
            <div className="mt-1 flex items-center gap-1.5 text-xs text-ink">
              <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${DOT[sync.state]}`} />
              {sync.message}
            </div>
          </div>
          <div className="my-1 border-t border-border" role="separator" />
          <Link href="/profile" role="menuitem" onClick={() => close(false)} className="hdr-menu-item">
            <User size={16} aria-hidden className="text-muted" />
            Profile
          </Link>
          <Link href="/settings" role="menuitem" onClick={() => close(false)} className="hdr-menu-item">
            <Settings size={16} aria-hidden className="text-muted" />
            Settings
          </Link>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              close(false);
              onSignOut();
            }}
            className="hdr-menu-item hdr-menu-item-danger"
          >
            <LogOut size={16} aria-hidden />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
