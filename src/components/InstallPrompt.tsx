"use client";

import Icon from "@/components/ui/Icon";
import { useState, useSyncExternalStore } from "react";

const DISMISSED_KEY = "installPromptDismissed";

function noopSubscribe() {
  return () => {};
}
const getIsIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const getIsIOSServer = () => false;
const getIsStandalone = () => window.matchMedia("(display-mode: standalone)").matches;
const getIsStandaloneServer = () => false;

export default function InstallPrompt() {
  // getServerSnapshot always returns false, so this renders nothing during
  // SSR/first paint and only appears after hydration on an actual iOS
  // Safari browser -- no server/client mismatch to worry about.
  const isIOS = useSyncExternalStore(noopSubscribe, getIsIOS, getIsIOSServer);
  const isStandalone = useSyncExternalStore(noopSubscribe, getIsStandalone, getIsStandaloneServer);
  const [dismissed, setDismissed] = useState(
    () => typeof window !== "undefined" && localStorage.getItem(DISMISSED_KEY) === "1"
  );

  if (!isIOS || isStandalone || dismissed) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISSED_KEY, "1");
    setDismissed(true);
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pt-3 sm:px-6">
      <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface py-2 pr-2 pl-4 text-sm text-ink">
        <span>
          To use WhereNext offline, tap <b>Share</b> in Safari, then <b>Add to Home Screen</b>.
        </span>
        <button type="button" onClick={dismiss} className="btn btn-quiet btn-icon" aria-label="Dismiss">
          <Icon name="close" />
        </button>
      </div>
    </div>
  );
}
