import type { SupabaseClient } from "@supabase/supabase-js";

/** Own-row RLS applies; a failed request must never look like a first visit. */
export async function fetchTutorialPreference(
  client: SupabaseClient,
  userId: string,
) {
  const { data, error } = await client
    .from("user_settings")
    .select("onboarded_at,tutorial_dismissed_at")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  return data as {
    onboarded_at: string | null;
    tutorial_dismissed_at: string | null;
  } | null;
}

/** Update only this account's tutorial preference, never its setup answers. */
export async function dismissTutorial(
  client: SupabaseClient,
  userId: string,
  dismissedAt: string,
): Promise<boolean> {
  const { data, error } = await client
    .from("user_settings")
    .update({ tutorial_dismissed_at: dismissedAt })
    .eq("id", userId)
    .select("id")
    .maybeSingle();
  return !error && data?.id === userId;
}
