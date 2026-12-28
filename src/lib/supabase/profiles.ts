import type { SupabaseClient } from "@supabase/supabase-js";
import { useAuthStore } from "@/lib/store/auth";

/** Whether a stored or typed name is really an email address. */
export const looksLikeEmail = (s: string) => /\S@\S/.test(s);

/** Profile names for these people, as far as the signed-in student may see
 * them, by user id. "You" for the student themselves. Anyone hidden by the
 * profile privacy rule is absent: show them with personLabel() below.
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
      if (row.display_name && !looksLikeEmail(row.display_name)) names.set(row.id, row.display_name);
    }
  } catch {
    // names are a nicety: never hold up loading or saving a plan
  }
  return names;
}

/** What to call someone on a plan: their name if this viewer may see it, else
 * their role. Collaborators are numbered in the order they joined, so two
 * people can be told apart and keep the same label on every weekend. */
export function personLabel(
  id: string,
  names: Map<string, string>,
  plan: { ownerId?: string; collaboratorIds?: string[] }
): string {
  const name = names.get(id);
  if (name) return name;
  if (id === plan.ownerId) return "Plan owner";
  const all = plan.collaboratorIds ?? [];
  const n = all.indexOf(id) + 1;
  return n && all.length > 1 ? `Collaborator ${n}` : "A collaborator";
}
