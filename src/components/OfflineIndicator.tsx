"use client";

import { useSyncExternalStore } from "react";
import { usePlanStore } from "@/lib/store/plan";

function subscribe(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}
const getSnapshot = () => navigator.onLine;
const getServerSnapshot = () => true;

export type SyncState = "synced" | "syncing" | "offline";

// The one place that decides sync state, from the browser's online flag and
// AuthSync's retry queue (pendingSyncIds). The header's avatar dot and its
// menu's status line both read this; nothing about sync itself changes here.
export function useSyncStatus(): { state: SyncState; pendingCount: number; message: string } {
  const online = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const pendingCount = usePlanStore((s) => s.pendingSyncIds.length);

  if (!online) return { state: "offline", pendingCount, message: "Offline — changes saved locally" };
  if (pendingCount > 0) {
    return {
      state: "syncing",
      pendingCount,
      message: `Syncing ${pendingCount} change${pendingCount > 1 ? "s" : ""}…`,
    };
  }
  return { state: "synced", pendingCount, message: "All changes synced" };
}

// A standalone pill version of the same status, for anywhere outside the
// header that wants it. Renders nothing when everything is synced.
export default function OfflineIndicator() {
  const { state, message } = useSyncStatus();
  if (state === "synced") return null;
  const tone =
    state === "offline"
      ? "border-danger/40 bg-danger/10 text-danger"
      : "border-warning/40 bg-warning/10 text-warning";
  return (
    <div className={`shrink-0 rounded-full border px-2.5 py-1.5 text-xs font-semibold ${tone}`}>{message}</div>
  );
}
