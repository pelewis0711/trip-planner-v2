import type { SupabaseClient } from "@supabase/supabase-js";
import { useAuthStore } from "@/lib/store/auth";

/** Profile names for these people, as far as the signed-in student may see
 * them, by user id. "You" for the student themselves. Anyone hidden by the
 * profile privacy rule is absent: show them as "a friend".
 *
 * get_visible_names is in 20261227150000_shared_plan_names.sql. Until that has
 * been run, when signed out, or offline, everyone else is simply absent. */
export async function fetchVisibleNames(
  supabase: SupabaseClient,
  ids: (string | null | undefined)[],
  selfId: string | null = useAuthStore.getState().user?.id ?? null
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const others = [...new Set(ids)].filter((id): id is string => !!id && id !== selfId);
  if (selfId) names.set(selfId, "You");
  if (!others.length) return names;
  try {
    const { data } = await supabase.rpc("get_visible_names", { p_ids: others });
    for (const row of (data ?? []) as { id: string; display_name: string }[]) {
      if (row.display_name && !row.display_name.includes("@")) names.set(row.id, row.display_name);
    }
  } catch {
    // names are a nicety: never hold up loading or saving a plan
  }
  return names;
}
