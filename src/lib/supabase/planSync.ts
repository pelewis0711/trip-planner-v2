import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_ID, plansToSave, usePlanStore, type Plan } from "@/lib/store/plan";
import { fetchProfileEmails } from "./profiles";
import { planData, planToInsertRow, rowToPlan, savePlanData, type PlanRow } from "./sharing";

// Copies plans between this browser and the account. AuthSync decides WHEN
// (sign-in, after an edit, on reconnect); this decides WHAT.

const DUPLICATE_KEY = "23505";

/** Saves a plan the server has never seen. Returns whether it got there. */
async function createPlan(supabase: SupabaseClient, userId: string, plan: Plan): Promise<boolean> {
  const store = usePlanStore.getState;
  let p = plan;
  const withNewId = (): Plan | undefined => {
    const id = store().renamePlanId(p.id);
    return store().plans[id];
  };
  if (p.id === DEFAULT_ID) {
    const renamed = withNewId();
    if (!renamed) return false;
    p = renamed;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await supabase.from("plans").insert(planToInsertRow(userId, p)).select();
    if (!error) {
      const row = (data as PlanRow[] | null)?.[0];
      if (!row) return false;
      adopt(row, p.updated);
      // deleted here while the save was on its way
      if (store().userId === userId && !store().plans[p.id]) await deletePlans(supabase, [p.id]);
      return true;
    }
    if (error.code !== DUPLICATE_KEY) {
      console.error("Failed to create plan in Supabase", error);
      return false;
    }

    // The id is taken. If the row is ours, an earlier save worked and only the
    // reply was lost; otherwise it's someone else's and ours needs another id.
    const found = await supabase.from("plans").select("*").eq("id", p.id);
    if (found.error) return false;
    const row = (found.data as PlanRow[] | null)?.[0];
    if (row?.user_id === userId) {
      adopt(row, row.data.updated);
      const current = store().plans[p.id];
      return !current || current.updated === row.data.updated || updatePlan(supabase, current);
    }
    const renamed = withNewId();
    if (!renamed) return false;
    p = renamed;
  }
  return false;
}

function adopt(row: PlanRow, updated: number) {
  const saved = rowToPlan(row, new Map());
  usePlanStore.getState().markSaved(row.id, updated, {
    ownerId: saved.ownerId,
    shareViewToken: saved.shareViewToken,
    shareCollabToken: saved.shareCollabToken,
    collaboratorIds: saved.collaboratorIds,
  });
}

async function updatePlan(supabase: SupabaseClient, p: Plan): Promise<boolean> {
  const saved = await savePlanData(supabase, p.id, p.name, planData(p));
  if (!saved) return false;
  usePlanStore.getState().markSaved(p.id, p.updated, {
    lastEditedBy: saved.lastEditedBy,
    lastEditedAt: saved.lastEditedAt,
  });
  return true;
}

async function deletePlans(supabase: SupabaseClient, ids: string[]): Promise<boolean> {
  const { error } = await supabase.from("plans").delete().in("id", ids);
  if (error) console.error("Failed to delete synced plan(s)", error);
  return !error;
}

export interface PlanSync {
  /** Fetches the account's plans, merges them, then saves what's newer here.
   * False if the account couldn't be reached: call again later. */
  load: (userId: string) => Promise<boolean>;
  /** Saves every plan whose latest edit isn't on the server yet. */
  save: () => Promise<void>;
  /** Deletes a plan's server copy with the next save. */
  queueDelete: (id: string) => void;
}

export function createPlanSync(supabase: SupabaseClient, stillSignedIn: (userId: string) => boolean = () => true): PlanSync {
  const toDelete = new Set<string>();
  // One at a time, so a plan whose first save is still on its way isn't created twice.
  let chain: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    const run = chain.then(job);
    chain = run.catch((e) => console.error("Plan sync failed", e));
    return run;
  };

  async function saveNow() {
    const userId = usePlanStore.getState().userId;
    if (!userId) return;
    // Each plan is its own request, so one that's refused can't hold up the rest.
    const results = await Promise.all(
      plansToSave(usePlanStore.getState()).map((p) =>
        (p.ownerId ? updatePlan(supabase, p) : createPlan(supabase, userId, p)).catch((e) => {
          console.error("Failed to save plan", e);
          return false;
        })
      )
    );
    if (toDelete.size) {
      const ids = [...toDelete];
      if (await deletePlans(supabase, ids)) ids.forEach((id) => toDelete.delete(id));
    }
    // Signed out meanwhile: the plans on screen may not be the ones just sent.
    if (usePlanStore.getState().userId !== userId) return;
    const failed = results.includes(false);
    usePlanStore.getState().setPendingSync(failed ? plansToSave(usePlanStore.getState()).map((p) => p.id) : []);
  }

  async function loadNow(userId: string) {
    const [owned, collaborated] = await Promise.all([
      supabase.from("plans").select("*").eq("user_id", userId),
      supabase.from("plans").select("*").contains("collaborator_ids", [userId]),
    ]);
    if (owned.error || collaborated.error) {
      console.error("Failed to fetch plans from Supabase", owned.error ?? collaborated.error);
      return false;
    }
    const rows = [...(owned.data ?? []), ...(collaborated.data ?? [])] as PlanRow[];
    const emails = await fetchProfileEmails(
      supabase,
      rows.flatMap((r) => [r.user_id, r.last_edited_by, ...(r.collaborator_ids ?? [])].filter((x): x is string => !!x))
    );
    if (!stillSignedIn(userId)) return false;
    toDelete.clear();
    usePlanStore.getState().mergeAccount(userId, rows.map((row) => rowToPlan(row, emails)));
    await saveNow();
    return true;
  }

  return {
    load: (userId) => inTurn(() => loadNow(userId)),
    save: () => inTurn(saveNow),
    queueDelete: (id) => void toDelete.add(id),
  };
}
