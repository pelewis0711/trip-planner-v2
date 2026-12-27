"use client";

import { create } from "zustand";
import type { User } from "@supabase/supabase-js";

interface AuthState {
  user: User | null;
  loading: boolean;
  /** Signed in, but the account's plans couldn't be loaded yet, so nothing is
   * being saved to it (e.g. the app was opened offline). */
  accountUnreachable: boolean;
  setUser: (user: User | null) => void;
  setAccountUnreachable: (accountUnreachable: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  loading: true,
  accountUnreachable: false,
  setUser: (user) => set({ user, loading: false }),
  setAccountUnreachable: (accountUnreachable) => set({ accountUnreachable }),
}));
