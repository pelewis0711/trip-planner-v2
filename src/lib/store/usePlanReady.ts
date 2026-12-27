"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useActivePlan, usePlanStore } from "./plan";

const subscribe = (cb: () => void) => usePlanStore.persist?.onFinishHydration(cb) ?? (() => {});
const isHydrated = () => usePlanStore.persist?.hasHydrated() ?? true;

/** False until this browser's saved plans have loaded -- and, for a plan that
 * looks untouched, until the account copy has had a chance to arrive (or a few
 * seconds pass, e.g. offline). Pages show a skeleton meanwhile, instead of
 * flashing "set up first" at someone who already did. */
export function usePlanReady(): boolean {
  const hydrated = useSyncExternalStore(subscribe, isHydrated, () => false);
  const { home, semester } = useActivePlan();
  const merged = usePlanStore((s) => s.userId !== null);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWaited(true), merged ? 1200 : 5000);
    return () => clearTimeout(timer);
  }, [merged]);
  return hydrated && (!!home || !!semester || waited);
}
