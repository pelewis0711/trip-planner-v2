import type { SupabaseClient } from "@supabase/supabase-js";
import type { Plan } from "@/lib/store/plan";
import { generateSlots, planWithoutStPatricks } from "@/lib/calc/semester";
import { fetchVisibleNames } from "./profiles";
import { placementsWithActivityIds } from "@/lib/calc/activities";
import { planFields } from "@/lib/planMerge";
import { planTime, readPlanData } from "@/lib/readPlanData";

export interface PlanRow {
  id: string;
  user_id: string | null; // empty when a link is opened signed out
  name: string;
  data: Omit<
    Plan,
    "id" | "name" | "ownerId" | "readOnly" | "sharingEnded" | "shareViewToken" | "shareCollabToken" | "collaboratorIds" | "lastEditedBy" | "lastEditedAt"
  >;
  share_view_token: string | null;
  share_collab_token: string | null;
  collaborator_ids: string[];
  last_edited_by: string | null;
  last_edited_at: string | null;
  updated_at: string;
}

/** Throws if the plan's data can't be read (see readPlanData): then leave both
 * copies of it alone. */
export function rowToPlan(row: PlanRow, names: Map<string, string>): Plan {
  const data = readPlanData(row.data);
  // Phase 25: drop the old automatic St. Patrick's window from a synced copy
  // too, or a remote version winning the merge would bring it back.
  return planWithoutStPatricks({
    ...data,
    // after the contents, so these always come from the row itself
    id: row.id,
    name: row.name,
    readOnly: undefined,
    sharingEnded: undefined,
    // Backfill for a row synced before `slots`/`deletedAutoSlots` were part
    // of the sync payload (see planToInsertRow/AuthSync's savePlanData call)
    // -- without this, a plan round-tripped through a legacy row comes back
    // with slots: undefined, wiping the calendar the next time this remote
    // version wins a merge. Regenerating from the row's own semester loses
    // any manual weekend deletions made before this fix shipped (never
    // captured server-side), but a full edge-to-edge weekend list is far
    // better than a blank one.
    slots: data.slots ?? (data.semester ? generateSlots(data.semester) : []),
    // Phase 26: a row synced before activity ids stores picks as booleans by
    // list position -- convert them, or a remote copy winning a merge would
    // bring the old shape back.
    placements: placementsWithActivityIds(data.placements),
    ownerId: row.user_id ?? undefined,
    shareViewToken: row.share_view_token,
    shareCollabToken: row.share_collab_token,
    collaboratorIds: row.collaborator_ids ?? [],
    // edited, but by someone this viewer has no name for: "a friend"
    lastEditedBy: row.last_edited_at ? (names.get(row.last_edited_by ?? "") ?? NO_NAME) : null,
    lastEditedAt: row.last_edited_at ? new Date(row.last_edited_at).getTime() : null,
  });
}

/** Looks up the last editor's name and converts a PlanRow to a Plan in one step. */
export async function rowToPlanWithNames(supabase: SupabaseClient, row: PlanRow): Promise<Plan> {
  return rowToPlan(row, await fetchVisibleNames(supabase, [row.last_edited_by]));
}

/** What a last editor is called when there's no name to show. */
const NO_NAME = "a friend";

/** The part of a plan stored in its row's `data`. Used for both creating and
 * updating, so a new Plan field can't be saved by one and dropped by the other. */
export function planData(p: Plan): PlanRow["data"] {
  return { ...planFields(p), created: planTime(p.created), updated: planTime(p.updated) };
}

/** Row for creating a brand-new plan (owner-only INSERT — sharing columns
 * stay at their defaults and are only ever changed via the RPCs below). */
export function planToInsertRow(userId: string, p: Plan) {
  return {
    id: p.id,
    user_id: userId,
    name: p.name,
    data: planData(p),
    updated_at: new Date(planTime(p.updated)).toISOString(),
  };
}

async function planFromReply(
  supabase: SupabaseClient,
  fn: string,
  { data, error }: { data: unknown; error: unknown }
): Promise<Plan | null> {
  if (error) {
    console.error(`${fn} failed`, error);
    return null;
  }
  const row = (data as PlanRow[] | null)?.[0];
  if (!row) return null;
  try {
    return await rowToPlanWithNames(supabase, row);
  } catch (e) {
    console.error(`${fn} returned a plan that can't be read`, e);
    return null;
  }
}

const callPlanRpc = async (supabase: SupabaseClient, fn: string, args: Record<string, unknown>) =>
  planFromReply(supabase, fn, await supabase.rpc(fn, args));

export const enableViewShare = (supabase: SupabaseClient, planId: string) =>
  callPlanRpc(supabase, "enable_view_share", { p_id: planId });

export const disableViewShare = (supabase: SupabaseClient, planId: string) =>
  callPlanRpc(supabase, "disable_view_share", { p_id: planId });

export const enableCollabShare = (supabase: SupabaseClient, planId: string) =>
  callPlanRpc(supabase, "enable_collab_share", { p_id: planId });

export const disableCollabShare = (supabase: SupabaseClient, planId: string) =>
  callPlanRpc(supabase, "disable_collab_share", { p_id: planId });

export async function getSharedPlan(supabase: SupabaseClient, token: string): Promise<Plan | null> {
  const plan = await callPlanRpc(supabase, "get_shared_plan", { p_token: token });
  // signed in, and the plan came without a name for its last editor: ask by link
  if (!plan?.ownerId || plan.lastEditedBy !== NO_NAME) return plan;
  const { data } = await supabase.rpc("get_shared_plan_editor_name", { p_token: token });
  return typeof data === "string" && data ? { ...plan, lastEditedBy: data } : plan;
}

/** Whether to offer "Edit together" for a link. Works before and after
 * 20261228070000_shared_plan_contents.sql has been run. */
export async function isEditLink(supabase: SupabaseClient, token: string, plan: Plan): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_edit_link", { p_token: token });
  return error ? plan.shareCollabToken === token : data === true;
}

export const joinPlanAsCollaborator = (supabase: SupabaseClient, token: string) =>
  callPlanRpc(supabase, "join_plan_as_collaborator", { p_token: token });

const NO_SUCH_FUNCTION = "PGRST202";

/** Saves a plan only if the account's copy is still the one read at `seen` (its
 * `updated_at`). "changed" means someone saved in between: read, merge, retry.
 * Until 20261228050000_save_plan_if_unchanged.sql has been run it falls back to
 * the older save, which can't check, so only a save landing in the moment
 * between our read and our write can still be overwritten. */
export async function savePlanData(
  supabase: SupabaseClient,
  id: string,
  name: string,
  data: PlanRow["data"],
  seen: string
): Promise<Plan | "changed" | null> {
  const args = { p_id: id, p_name: name, p_data: data };
  const reply = await supabase.rpc("save_plan_if_unchanged", { ...args, p_seen: seen });
  if (reply.error?.code === NO_SUCH_FUNCTION) return callPlanRpc(supabase, "update_plan_data", args);
  if (!reply.error && !(reply.data as PlanRow[] | null)?.length) return "changed";
  return planFromReply(supabase, "save_plan_if_unchanged", reply);
}
