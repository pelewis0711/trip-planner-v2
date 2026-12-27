"use client";

import { useSyncExternalStore } from "react";
import { useAuthStore } from "@/lib/store/auth";
import { usePlanStore } from "@/lib/store/plan";

function subscribe(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

/** Whether edits have reached the account, as one plain sentence plus the
 * status-dot color for the account button. */
export function useSyncStatus(): { label: string; dot: string; attention: boolean } {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  const pending = usePlanStore((s) => s.pendingSyncIds.length);
  const unreachable = useAuthStore((s) => s.accountUnreachable);
  if (!online) return { label: "Offline. Changes are saved on this device.", dot: "bg-danger", attention: true };
  if (unreachable)
    return { label: "Can't reach your account yet. Changes are saved on this device.", dot: "bg-warning", attention: true };
  if (pending > 0)
    return { label: `Saving ${pending} plan${pending > 1 ? "s" : ""} to your account…`, dot: "bg-warning", attention: true };
  return { label: "All changes saved", dot: "bg-success", attention: false };
}
