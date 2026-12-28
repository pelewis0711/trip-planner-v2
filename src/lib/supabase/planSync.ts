import type { SupabaseClient } from "@supabase/supabase-js";
import { readPlanData } from "@/lib/readPlanData";
import { DEFAULT_ID, plansToSave, usePlanStore, type Plan } from "@/lib/store/plan";
import { planContent } from "@/lib/planMerge";
import { fetchVisibleNames } from "./profiles";
import { planData, planToInsertRow, rowToPlan, rowToPlanWithNames, savePlanData, type PlanRow } from "./sharing";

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
      adopt(row, p);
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
      return updatePlan(supabase, userId, p.id);
    }
    const renamed = withNewId();
    if (!renamed) return false;
    p = renamed;
  }
  return false;
}

function adopt(row: PlanRow, sent: Plan) {
  const saved = rowToPlan(row, new Map());
  usePlanStore.getState().markSaved(row.id, sent, {
    ownerId: saved.ownerId,
    shareViewToken: saved.shareViewToken,
    shareCollabToken: saved.shareCollabToken,
    collaboratorIds: saved.collaboratorIds,
  });
}

// Someone would have to save in the same split second this many times in a row.
const MAX_TRIES = 5;

/** Reads the account's copy, merges anything saved by someone else, and saves
 * the result -- never a blind overwrite. If somebody saves in between, goes
 * round again; after MAX_TRIES the plan stays pending for the 30 s retry. */
async function updatePlan(supabase: SupabaseClient, userId: string, id: string): Promise<boolean> {
  const store = usePlanStore.getState;
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const { data, error } = await supabase.from("plans").select("*").eq("id", id);
    const row = (data as PlanRow[] | null)?.[0];
    if (error || !row) {
      console.error("Couldn't read the saved copy of a plan", error);
      return false;
    }
    const local = store().plans[id];
    const editedAt = row.last_edited_at && new Date(row.last_edited_at).getTime();
    // usually nobody else has saved, and there is nothing to merge
    const current = !!local?.ownerId && !!store().knownCopies[id] && (local.lastEditedAt ?? null) === editedAt;
    if (current) readPlanData(row.data); // throws: never save over what can't be read
    const server = current ? null : await rowToPlanWithNames(supabase, row);
    // signed out or deleted while we were asking
    if (store().userId !== userId || !store().plans[id]) return false;
    if (server) store().mergeRemote([server]);

    const p = plansToSave(store()).find((x) => x.id === id);
    if (!p) return true;
    store().markSending(id, planContent(p));
    const saved = await savePlanData(supabase, id, p.name, planData(p), row.updated_at);
    if (!saved) return false;
    if (saved === "changed") continue;
    store().markSaved(id, p, { lastEditedBy: saved.lastEditedBy, lastEditedAt: saved.lastEditedAt });
    return true;
  }
  return false;
}

async function deletePlans(supabase: SupabaseClient, ids: string[]): Promise<boolean> {
  const { error } = await supabase.from("plans").delete().in("id", ids);
  if (error) console.error("Failed to delete synced plan(s)", error);
  return !error;
}

/** The sign-in this browser is using, if it has a few minutes left to run. */
async function currentSignIn(supabase: SupabaseClient, userId: string): Promise<string | null> {
  const session = (await supabase.auth?.getSession())?.data.session;
  if (session?.user.id !== userId || (session.expires_at ?? 0) * 1000 - Date.now() < 3 * 60_000) return null;
  return session.access_token;
}

/** Whether the account can still open this plan; null if that isn't certain. A
 * request without a sign-in also gets an empty list, so "no" only counts when
 * the same, unexpired sign-in was there before and after. */
async function stillShared(supabase: SupabaseClient, userId: string, id: string): Promise<boolean | null> {
  try {
    const signIn = await currentSignIn(supabase, userId);
    if (!signIn) return null;
    const { data, error } = await supabase.from("plans").select("*").eq("id", id);
    if (error || !Array.isArray(data)) return null;
    if (data.length) return true;
    return (await currentSignIn(supabase, userId)) === signIn ? false : null;
  } catch {
    return null;
  }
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
  // Plans the account is known to have. A friend's plan that isn't among them
  // gets looked up before the next save.
  let known = new Set<string>();
  // One at a time, so a plan whose first save is still on its way isn't created twice.
  let chain: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(job: () => Promise<T>): Promise<T> => {
    const run = chain.then(job);
    chain = run.catch((e) => console.error("Plan sync failed", e));
    return run;
  };

  /** Finds friends' plans that are no longer shared with this student. */
  async function checkSharing(userId: string) {
    const store = usePlanStore.getState;
    const unsure = Object.values(store().plans).filter(
      (p) => !p.readOnly && p.ownerId && p.ownerId !== userId && p.collaboratorIds?.includes(userId) && !known.has(p.id)
    );
    for (const p of unsure) {
      const shared = await stillShared(supabase, userId, p.id);
      if (shared) known.add(p.id);
      // not if they signed out or joined it again while we were asking
      else if (shared === false && store().userId === userId && store().plans[p.id]?.collaboratorIds === p.collaboratorIds)
        store().endSharing(p.id);
    }
  }

  async function saveNow() {
    const userId = usePlanStore.getState().userId;
    if (!userId) return;
    await checkSharing(userId);
    // Each plan is its own request, so one that's refused can't hold up the rest.
    const results = await Promise.all(
      plansToSave(usePlanStore.getState()).map((p) =>
        (p.ownerId ? updatePlan(supabase, userId, p.id) : createPlan(supabase, userId, p)).catch((e) => {
          console.error("Failed to save plan", e);
          return false;
        })
      )
    );
    if (toDelete.size) {
      const ids = [...toDelete];
      if (await deletePlans(supabase, ids)) ids.forEach((id) => toDelete.delete(id));
    }
    if (results.includes(false)) {
      for (const p of plansToSave(usePlanStore.getState())) known.delete(p.id);
      await checkSharing(userId);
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
    const names = await fetchVisibleNames(supabase, rows.map((r) => r.last_edited_by), userId);
    if (!stillSignedIn(userId)) return false;
    known = new Set(rows.map((r) => r.id));
    toDelete.clear();
    // One plan that can't be read mustn't stop the others. It isn't saved over
    // either: updatePlan reads it again first, and fails there.
    const plans: Plan[] = [];
    const unreadable: PlanRow[] = [];
    for (const row of rows) {
      try {
        plans.push(rowToPlan(row, names));
      } catch (e) {
        console.error("Couldn't read a saved plan", e);
        unreadable.push(row);
      }
    }
    usePlanStore.getState().mergeAccount(userId, plans, unreadable);
    await saveNow();
    return true;
  }

  return {
    load: (userId) => inTurn(() => loadNow(userId)),
    save: () => inTurn(saveNow),
    queueDelete: (id) => void toDelete.add(id),
  };
}
