"use client";

// Multi-plan system: named plans, each with its own home city, bag setting,
// budget, and placements. Mirrors v1's PLANS/ACTIVE model (reference-v1-app.html
// :1742-1786) closely enough that exported .json plan files round-trip.
import { create } from "zustand";
import { createJSONStorage, persist, type PersistStorage } from "zustand/middleware";
import { TRIPS, type Trip } from "@/data/trips";
import { isKnownCity } from "@/lib/resolveHome";
import type { BagOption } from "@/lib/calc/pricing";
import type { Placement, Placements, SlotActuals, Stop } from "@/lib/calc/types";
import { generateSlots, DEFAULT_SEMESTER, fmtMonthDay, planWithoutStPatricks, slotsWithoutStPatricks, withoutStPatricks, type SemesterConfig, DEFAULT_LEAVE_DAY } from "@/lib/calc/semester";
import type { Currency } from "@/components/onboarding/OnboardingFlow";
import { LEGACY_SLOTS, type Slot, type SlotKind } from "@/data/slots";
import { sanitizeCalendar, sanitizePlacements } from "@/lib/planIO";
import { nextEditTime } from "@/lib/readPlanData";
import { mergeServerCopy, planContent, sameContent, type KnownCopy, type MergeNotice, type PlanContent } from "@/lib/planMerge";
import { nightsLeft } from "@/lib/calc/dates";
import { changeSemester, isCustomSlot } from "@/lib/calc/changeSemester";
import { migrateAct, placementsWithActivityIds } from "@/lib/calc/activities";

const isKnownHome = isKnownCity;

const TRIP_BY_ID = new Map(TRIPS.map((t) => [t.id, t]));

export interface Plan {
  id: string;
  name: string;
  home: string;
  bag: BagOption;
  budget: number | null;
  placements: Placements;
  created: number;
  updated: number;
  // this plan's actual calendar -- generated from `semester` (see below) the
  // moment it's set/changed, then directly editable afterward (add/rename/
  // delete/adjust dates from the Calendar page's "Edit slots" mode).
  // Undefined/empty means "not configured yet" (Phase 9's setup-wizard
  // empty state), same signal as `semester` being unset.
  slots?: Slot[];
  // the start/end/breaks slots were last generated from -- kept alongside
  // `slots` so the "customize semester" panel has something to pre-fill and
  // so regenerating (changing dates) has a starting point to diff against.
  semester?: SemesterConfig;
  // Auto-generated (weekend/break/post) slots the user explicitly deleted,
  // tracked by date-range rather than id (ids are just a positional
  // counter, not stable if the semester's shape changes) -- so that
  // regenerating slots from the SAME semester window again (e.g. re-saving
  // unrelated changes in the Semester panel) never silently resurrects a
  // deleted weekend. Cleared automatically the moment the semester's own
  // start/end actually change, since a deletion tied to old dates has
  // nothing meaningful to refer to once the dates are different.
  deletedAutoSlots?: { s: [number, number]; e: [number, number] }[];
  // when true, totals use live flight prices (where fetched) in place of
  // the estimate for flight legs — see src/lib/calc/livePricing.ts
  useLivePrices?: boolean;
  // Phase 8: this plan's default party size for any slot that hasn't set
  // its own travelers count. undefined -> 1 (solo), same fallback shape as
  // everything else in the calc engine.
  defaultTravelers?: number;

  // account sync / sharing (all optional — absent for plans that have never
  // touched Supabase, e.g. anonymous local-only use)
  ownerId?: string; // account that owns this plan once it's been synced
  readOnly?: boolean; // true for a friend's plan pulled in view-only (Compare only, never synced)
  shareViewToken?: string | null;
  shareCollabToken?: string | null;
  collaboratorIds?: string[];
  // set once a friend's plan is no longer shared with this student: the
  // `updated` of the last edit their friend also has (0 if some never got there)
  sharingEnded?: number;
  lastEditedBy?: string | null; // a name to show
  lastEditedAt?: number | null;
}

// Phase 7: activities start unchecked -- with 15-25 per city incoming, auto-
// checking everything would make every stop look absurdly expensive and
// defeats the point of choice. Signature dishes stay auto-checked: they're a
// $0 bucket list now (see costs.ts), so "all on" costs nothing and reads
// naturally as "here's what to try."
function defaultStop(t: Trip, nights = t.g): Stop {
  return {
    tripId: t.id,
    nights,
    act: [],
    sig: t.f.map(() => true),
    l: 0,
    fd: 0,
  };
}

// Every browser starts with one blank plan under this fixed id. It is a LOCAL
// placeholder: plans.id is unique across the whole database, not per account,
// so this id must never be uploaded (the second account to try is refused).
// A plan gets its own uid() when setup fills it in, or just before it is first
// saved. The one server row that already has this id keeps it.
export const DEFAULT_ID = "p_default";
// "" means "no home city chosen yet" -- deliberately NOT a real city, so a
// brand-new visitor doesn't silently look like whoever built this app.
// Every consumer of Plan.home already treats an unrecognized string as
// "not set" (see isKnownHome below), so this needs no other type change.
const NO_HOME = "";
const DEFAULT_PLAN: Plan = {
  id: DEFAULT_ID,
  name: "My semester plan",
  home: NO_HOME,
  bag: "cabin",
  budget: null,
  placements: {},
  slots: [],
  created: 0,
  updated: 0,
};

/** What this browser holds for one account while another one is signed in. */
type AccountCopy = Pick<
  PlanStoreState,
  | "plans"
  | "activeId"
  | "compareIds"
  | "pendingSyncIds"
  | "knownCopies"
  | "mergeNotices"
  | "defaultHome"
  | "defaultSemester"
  | "defaultSlots"
  | "defaultStudyingInEurope"
  | "defaultCurrency"
>;

interface PlanStoreState {
  plans: Record<string, Plan>;
  activeId: string;
  compareIds: string[];
  // signed-in user id, set by AuthSync — not persisted to localStorage
  userId: string | null;
  // ids of plans with edits that failed to sync (offline) and are waiting
  // to retry — persisted so a queued edit survives closing the app offline
  pendingSyncIds: string[];
  // the `updated` value the server is known to hold, per plan. A plan needs
  // saving when its own `updated` differs. Not persisted: rebuilt on every load.
  savedUpdated: Record<string, number>;
  // the account's copy of each saved plan as this browser last knew it: what
  // tells our changes from someone else's when both edited (planMerge.ts).
  // Persisted with the plans, so it still works after a reload or offline.
  knownCopies: Record<string, KnownCopy>;
  // what the student should be told about edits that clashed; kept until dismissed
  mergeNotices: MergeNotice[];
  // the account the plans above belong to. Unlike userId it survives sign-out,
  // so a different student signing in on the same computer can be told apart.
  lastUserId: string | null;
  // other accounts' copies, set aside until they sign in here again -- never
  // shown to or uploaded for anyone else. (A future persist migration that
  // reshapes plans has to reshape these too.)
  otherAccounts: Record<string, AccountCopy>;
  // friends' plans added to Compare while signed out: they belong to whoever
  // signs in next, not to the previous account
  guestPlanIds: string[];

  // Phase 6: onboarding answers, used as the seed for every NEW plan going
  // forward (newPlan() below) — never applied to existing plans.
  defaultHome: string;
  defaultSemester: SemesterConfig | undefined;
  // generated from defaultSemester the moment it's set (see
  // setOnboardingDefaults) -- newPlan() seeds every new plan's `slots` from
  // this, same seeding pattern as defaultHome/defaultSemester.
  defaultSlots: Slot[];
  // Phase 9 step 3: local mirror of the two Phase 9 step 2 fields, so an
  // anonymous visitor who completes the setup wizard locally (no account)
  // has somewhere to keep these -- previously they only ever reached
  // Supabase's user_settings table, which anonymous use has no access to.
  defaultStudyingInEurope: boolean;
  defaultCurrency: Currency;

  // Phase 9 step 3: dismissible "set up your trip" banner shown to
  // anonymous visitors with no home chosen yet -- global, not per-plan.
  setupPromptDismissed: boolean;
  dismissSetupPrompt: () => void;

  // Phase 11: one-time "Got it" ack for the wizard's brief privacy mention --
  // global, not per-plan, same shape as setupPromptDismissed.
  privacyNoticeSeen: boolean;
  dismissPrivacyNotice: () => void;

  // mutate the ACTIVE plan
  addStop: (slotId: string, tripId: string) => void;
  removeStop: (slotId: string, stopIndex: number) => void;
  updateStop: (slotId: string, stopIndex: number, patch: Partial<Stop>) => void;
  toggleAct: (slotId: string, stopIndex: number, actId: string) => void;
  toggleSig: (slotId: string, stopIndex: number, sigIndex: number) => void;
  /** Adds activities to a stop, skipping any already picked (Phase 26 step 3:
   * the "Add all must-dos" shortcut and picks carried in from the catalog). */
  addActivities: (slotId: string, stopIndex: number, actIds: string[]) => void;
  moveStop: (slotId: string, from: number, to: number) => void;
  clearSlot: (slotId: string) => void;
  clearAll: () => void;
  setActual: (slotId: string, key: keyof SlotActuals, value: number | null) => void;
  setBag: (bag: BagOption) => void;
  setBudget: (budget: number | null) => void;
  setHome: (home: string) => void;
  setUseLivePrices: (useLivePrices: boolean) => void;
  setDefaultTravelers: (travelers: number) => void;
  setTravelersFor: (slotId: string, travelers: number) => void;

  // slot editing (Calendar page's "Edit slots" mode) -- all act on the
  // ACTIVE plan's own `slots` array
  addSlot: (label: string, start: [number, number], end: [number, number], kind: SlotKind) => void;
  renameSlot: (slotId: string, label: string) => void;
  updateSlotDates: (slotId: string, start: [number, number], end: [number, number]) => void;
  updateSlotNote: (slotId: string, note: string) => void;
  deleteSlot: (slotId: string) => void;

  // plan management
  newPlan: (name?: string) => string;
  duplicatePlan: (id: string) => string;
  renamePlan: (id: string, name: string) => void;
  deletePlan: (id: string) => void;
  switchPlan: (id: string) => void;
  importPlans: (incoming: Partial<Plan>[]) => void;
  toggleCompare: (id: string) => void;
  compareAll: () => void;
  clearCompare: () => void;

  // account sync
  setUserId: (userId: string | null) => void;
  // everything that happens to local plans once the account's own rows have
  // arrived: set another account's plans aside, drop an untouched blank plan if
  // the account has real ones, merge, and give a first plan its own id.
  // `unreadable` plans are only mentioned to the student
  mergeAccount: (userId: string, remotePlans: Plan[], unreadable?: Pick<Plan, "id" | "name">[]) => void;
  // gives a never-saved plan a fresh id everywhere it's referenced; returns the
  // new id (or the same one if the plan is already saved, since that id is the
  // server's)
  renamePlanId: (id: string) => string;
  // about to send this copy: if the answer gets lost, we can still tell that a
  // change on the server is our own
  markSending: (id: string, sent: PlanContent) => void;
  // records the copy the server now holds, plus any sharing/edit metadata
  markSaved: (id: string, copy: Plan, patch: Partial<Plan>) => void;
  dismissMergeNotices: () => void;
  setPendingSync: (ids: string[]) => void;
  // account deleted: drop its plans here, keep other accounts' copies
  forgetAccount: () => void;
  // merges a few server rows into local plans (joining a friend's plan, or
  // someone else saved first); returns ids of local plans that still need saving
  mergeRemote: (remotePlans: Plan[]) => string[];
  // a friend's plan is no longer shared: stop saving it, keep what's here
  endSharing: (id: string) => void;
  // the student keeps that copy, as a separate plan of their own
  keepEndedPlan: (id: string) => void;
  // shallow-merge arbitrary fields into any plan by id (sharing/sync metadata)
  // -- does NOT bump `updated`, so patching sync metadata never re-triggers a sync
  patchPlan: (id: string, patch: Partial<Plan>) => void;
  // like patchPlan, but for real content edits from a specific plan card
  // (not necessarily the active plan). Recomputes the auto-generated slots
  // (weekend/break/post) from the new semester, keeping every trip on its dates
  // (changeSemester.ts). Drops trips whose dates are gone, so callers must show
  // semesterWarning() first and get a yes (see SemesterPanel).
  regenerateSlotsFor: (id: string, semester: SemesterConfig) => void;
  // add/refresh a friend's plan pulled in via a share link — always readOnly
  addSharedPlan: (plan: Plan) => void;
  removeSharedPlan: (id: string) => void;

  // onboarding
  setOnboardingDefaults: (
    home: string,
    semester: SemesterConfig | undefined,
    studyingInEurope: boolean,
    currency: Currency
  ) => void;
}

function withStop(
  placements: Placements,
  slotId: string,
  stopIndex: number,
  fn: (stop: Stop) => Stop
): Placements {
  const p = placements[slotId];
  if (!p || !p.stops[stopIndex]) return placements;
  const stops = p.stops.map((s, i) => (i === stopIndex ? fn(s) : s));
  return { ...placements, [slotId]: { ...p, stops } };
}

// run fn against the active plan and write back the result, bumping `updated`
function withActive(
  state: PlanStoreState,
  fn: (plan: Plan) => Partial<Plan>
): Pick<PlanStoreState, "plans"> {
  const p = state.plans[state.activeId];
  if (!p) return { plans: state.plans };
  return {
    plans: {
      ...state.plans,
      [state.activeId]: { ...p, ...fn(p), updated: editTime(p) },
    },
  };
}

function uid() {
  return "p" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

const isPlaceholderId = (p: Plan) => p.id === DEFAULT_ID || p.created === 0;

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A first plan holding nothing the student did themselves: still blank, or
 * only filled in automatically from their saved setup answers (which is what a
 * second device does). Safe to drop when the account has real plans. */
export function isUntouchedPlaceholder(p: Plan, defaults: Pick<PlanStoreState, "defaultHome" | "defaultSemester">): boolean {
  return (
    isPlaceholderId(p) &&
    !p.ownerId &&
    !p.readOnly &&
    p.name === DEFAULT_PLAN.name &&
    p.bag === DEFAULT_PLAN.bag &&
    p.budget === null &&
    !p.useLivePrices &&
    (p.defaultTravelers ?? 1) === 1 &&
    Object.keys(p.placements).length === 0 &&
    !p.deletedAutoSlots?.length &&
    (!p.home || p.home === defaults.defaultHome) &&
    (!p.semester || sameJson(p.semester, defaults.defaultSemester)) &&
    sameJson(p.slots ?? [], p.semester ? generateSlots(p.semester) : [])
  );
}

/** Nothing in it yet, not even setup answers: never worth uploading. */
function isBlank(p: Plan): boolean {
  return !p.home && !p.semester && isUntouchedPlaceholder(p, { defaultHome: "", defaultSemester: undefined });
}

type PlanRefs = Pick<PlanStoreState, "plans" | "activeId" | "compareIds" | "pendingSyncIds">;

/** Turns the copy left from a friend's plan into the student's own, never-saved
 * plan under a new id. */
function withOwnCopy(s: PlanRefs, id: string, name: string): PlanRefs {
  const own: Plan = {
    ...s.plans[id],
    name,
    ownerId: undefined,
    sharingEnded: undefined,
    lastEditedBy: undefined,
    lastEditedAt: undefined,
  };
  return withRenamedPlan({ ...s, plans: { ...s.plans, [id]: own } }, id, uid());
}

/** A plan that had stopped being shared is back: the server's copy takes its
 * place, and changes that never got there are kept beside it. */
function withoutEndedCopy(s: PlanRefs, back: Plan): PlanRefs {
  const p = s.plans[back.id];
  if (p?.sharingEnded === undefined) return s;
  if (p.updated !== p.sharingEnded || p.updated > back.updated) {
    const kept = withOwnCopy(s, p.id, `${p.name} (my copy)`);
    return { ...kept, activeId: s.activeId, compareIds: s.compareIds };
  }
  const plans = { ...s.plans };
  delete plans[p.id];
  return { ...s, plans };
}

/** Moves a never-saved plan to a new id in every place that refers to it. */
function withRenamedPlan(s: PlanRefs, id: string, newId: string): PlanRefs {
  const p = s.plans[id];
  if (!p || p.ownerId) return s;
  const plans = { ...s.plans, [newId]: { ...p, id: newId } };
  delete plans[id];
  const swap = (x: string) => (x === id ? newId : x);
  return {
    plans,
    activeId: swap(s.activeId),
    compareIds: s.compareIds.map(swap),
    pendingSyncIds: s.pendingSyncIds.map(swap),
  };
}

/** Merges server copies into local plans, keeping both sides' edits -- but only
 * between two copies of the SAME plan. A never-saved local plan that merely has
 * the same id as an incoming one is moved to a new id, so both survive. With
 * `onFailure`, a plan that can't be merged is skipped instead of stopping the
 * rest; without it that throws, so nothing goes on to save over it. */
function withRemotePlans<S extends PlanRefs & Pick<PlanStoreState, "knownCopies" | "mergeNotices">>(
  state: S,
  remotePlans: Plan[],
  userId: string | null,
  onFailure?: (plan: Plan) => void
): S {
  let refs: PlanRefs = state;
  const knownCopies = { ...state.knownCopies };
  const mergeNotices = [...state.mergeNotices];
  for (const rp of remotePlans) {
    refs = withoutEndedCopy(refs, rp);
    const local = refs.plans[rp.id];
    let next = rp;
    if (local && !local.readOnly) {
      const samePlan =
        !!local.ownerId ||
        // an earlier save reached the server but its reply got lost. A uid()
        // can't clash with another of my plans; the fixed id can, so for that
        // one the last edit has to match too.
        (rp.ownerId === userId && (rp.id !== DEFAULT_ID || rp.updated === local.updated));
      if (!samePlan) refs = withRenamedPlan(refs, rp.id, uid());
      else {
        let merged: ReturnType<typeof mergeServerCopy>;
        try {
          merged = mergeServerCopy(local, rp, knownCopies[rp.id], state.pendingSyncIds.includes(rp.id));
        } catch (e) {
          if (!onFailure) throw e;
          console.error("Couldn't merge a saved plan", e);
          onFailure(rp);
          continue; // both copies stay as they are
        }
        next = merged.plan;
        mergeNotices.push(...merged.notices.filter((n) => !mergeNotices.some((m) => sameJson(m, n))));
      }
    }
    knownCopies[rp.id] = { base: planContent(rp) };
    refs = { ...refs, plans: { ...refs.plans, [rp.id]: next } };
  }
  return { ...state, ...refs, knownCopies, mergeNotices };
}

/** A friend's plan as kept for Compare. */
const compareCopy = (p: Plan): Plan => ({
  ...p,
  readOnly: true,
  shareViewToken: undefined,
  shareCollabToken: undefined,
  collaboratorIds: undefined,
});

/** The budget and the amounts paid are for the people who can edit a plan. The
 * database leaves them out for everyone else; this also covers copies fetched or
 * saved before it did. */
function withoutAmounts(p: Plan): Plan {
  const placements = Object.entries(p.placements ?? {}).map(([slotId, weekend]) => {
    const rest = { ...weekend };
    delete rest.actual;
    return [slotId, rest];
  });
  return { ...p, budget: null, placements: Object.fromEntries(placements) };
}

const hasAmounts = (p: Plan) => p.budget != null || Object.values(p.placements ?? {}).some((w) => w?.actual);

/** Takes them out of every view-only copy this browser has stored, for every
 * account. Returns the same object if there were none. */
function withoutViewOnlyAmounts<S extends Partial<Pick<PlanStoreState, "plans" | "otherAccounts">>>(state: S): S {
  let changed = false;
  const clean = (plans: Record<string, Plan>) =>
    Object.fromEntries(
      Object.entries(plans).map(([id, p]) => {
        if (!p?.readOnly || !hasAmounts(p)) return [id, p];
        changed = true;
        return [id, withoutAmounts(p)];
      })
    );
  const next = { ...state };
  if (state.plans) next.plans = clean(state.plans);
  if (state.otherAccounts) {
    next.otherAccounts = Object.fromEntries(
      Object.entries(state.otherAccounts).map(([id, copy]) => [id, { ...copy, plans: clean(copy.plans ?? {}) }])
    );
  }
  return changed ? next : state;
}

// set while loading, so the cleaned copies get written back
let strippedOnLoad = false;

const newestFirst = (a: Plan, b: Plan) => b.updated - a.updated;

const mayEdit = (p: Plan, userId: string | null) =>
  !p.ownerId || p.ownerId === userId || !!(userId && p.collaboratorIds?.includes(userId));

/** `updated` for a new edit of this plan. */
const editTime = (p: Plan) => nextEditTime(p.updated);

/** A plan opened signed out doesn't say whose it is. It can be kept for Compare,
 * but never stands in for a plan in the account: it would be saved as a new one. */
const fromAccount = (p: Plan) => !!p.ownerId;

/** Plans whose latest edit the server doesn't have yet. Compares `updated`, not
 * object identity: recording a successful save makes a new object without
 * being an edit, and must not trigger another save. */
export function plansToSave(s: Pick<PlanStoreState, "plans" | "savedUpdated" | "userId">): Plan[] {
  return Object.values(s.plans).filter(
    (p) => !p.readOnly && !isBlank(p) && mayEdit(p, s.userId) && (!p.ownerId || s.savedUpdated[p.id] !== p.updated)
  );
}

const emptyAccount = (): AccountCopy => ({
  plans: { [DEFAULT_ID]: DEFAULT_PLAN },
  activeId: DEFAULT_ID,
  compareIds: [],
  pendingSyncIds: [],
  knownCopies: {},
  mergeNotices: [],
  defaultHome: NO_HOME,
  defaultSemester: undefined,
  defaultSlots: [],
  defaultStudyingInEurope: true,
  defaultCurrency: "USD",
});

const accountCopy = (s: PlanStoreState): AccountCopy => ({
  plans: s.plans,
  activeId: s.activeId,
  compareIds: s.compareIds,
  pendingSyncIds: s.pendingSyncIds,
  knownCopies: s.knownCopies,
  mergeNotices: s.mergeNotices,
  defaultHome: s.defaultHome,
  defaultSemester: s.defaultSemester,
  defaultSlots: s.defaultSlots,
  defaultStudyingInEurope: s.defaultStudyingInEurope,
  defaultCurrency: s.defaultCurrency,
});

/** Whose plans are in this browser. Before lastUserId existed, saved plans
 * still name their owner; if they're all someone else's, so is the rest. */
function previousAccount(s: PlanStoreState, userId: string): string | null {
  if (s.lastUserId) return s.lastUserId;
  const saved = Object.values(s.plans).filter((p) => p.ownerId && !p.readOnly);
  return saved.length && saved.every((p) => !mayEdit(p, userId)) ? saved[0].ownerId! : null;
}

/** Sets the previous account's plans aside and brings back this account's, if a
 * different student signed in on this computer. */
function withAccount(s: PlanStoreState, userId: string): PlanStoreState {
  const previous = previousAccount(s, userId);
  if (!previous || previous === userId) return s;
  const guest = Object.fromEntries(s.guestPlanIds.filter((id) => s.plans[id]?.readOnly).map((id) => [id, s.plans[id]]));
  const leaving = accountCopy(s);
  leaving.plans = Object.fromEntries(Object.entries(s.plans).filter(([id]) => !guest[id]));
  leaving.compareIds = s.compareIds.filter((id) => !guest[id]);
  const { [userId]: returning, ...others } = s.otherAccounts;
  // a copy set aside by an older version has fewer fields
  const mine = { ...emptyAccount(), ...returning };
  return {
    ...s,
    ...mine,
    plans: { ...guest, ...mine.plans },
    savedUpdated: {},
    otherAccounts: { ...others, [previous]: leaving },
  };
}

function newSlotId() {
  return "custom_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// Which of this plan's weekends with trips in them would disappear if
// `semester` were applied. semesterWarning() is the text to show for it.
export const slotsToBeLost = (plan: Plan, semester: SemesterConfig): Slot[] => changeSemester(plan, semester).lost;

// One-time migration helper: turns a pre-existing plan (no `slots` field --
// either the ancient pre-Stage-6 shape or any real Stage-6+ plan that relied
// on the old implicit "no semester -> hardcoded AAU SLOTS" fallback) into an
// explicit, generated slot list, remapping its placements so nothing placed
// gets silently orphaned. A plan that already has `slots`, or one with no
// real home and no trips (never actually configured/used), is left alone --
// exactly the same "configured vs not" signal Phase 9 step 3 already uses.
export function migratePlanToSlots(plan: Plan): Plan {
  if (plan.slots) return plan;
  const hasTrips = Object.values(plan.placements).some((p) => p.stops.length);
  if (!plan.home && !hasTrips) return { ...plan, slots: [] };

  if (plan.semester) {
    // already using the dynamic generator (a friend's custom semester) --
    // its placement ids already came from generateSlots, so no remap needed
    return { ...plan, slots: generateSlots(plan.semester) };
  }

  // the implicit AAU-fallback case (Parker's real plan, most likely) --
  // migrate to an explicit semester and remap old static-file ids (s01,
  // sSP, ...) to whichever new slot covers the same dates
  const newSlots = generateSlots(DEFAULT_SEMESTER);
  const keptLegacySlots: Slot[] = [];
  const placements: Placements = {};
  Object.entries(plan.placements).forEach(([oldId, p]) => {
    const oldSlot = LEGACY_SLOTS.find((s) => s.id === oldId);
    const match = oldSlot && newSlots.find((s) => s.s[0] === oldSlot.s[0] && s.s[1] === oldSlot.s[1] && s.e[0] === oldSlot.e[0] && s.e[1] === oldSlot.e[1]);
    // never drop a placement -- fall back to keeping it under its original
    // id if no matching new slot is found. Since Phase 25 the old St.
    // Patrick's window (sSP) is no longer generated, so a trip placed there
    // keeps its legacy slot too, or it would be invisible.
    if (!match && oldSlot && p.stops.length > 0) keptLegacySlots.push({ ...oldSlot });
    placements[match ? match.id : oldId] = p;
  });
  const slots = [...newSlots, ...keptLegacySlots].sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1]);
  return { ...plan, semester: DEFAULT_SEMESTER, slots, placements };
}

type Kept = Pick<PlanStoreState, "knownCopies" | "otherAccounts">;

/** This browser's storage, for when it's full (writing then throws, which used
 * to stop whatever was going on, saving to the account included). The
 * remembered account copies go first: plans still merge without them, just less
 * exactly. If even that doesn't fit, edits carry on in memory and still save to
 * the account. */
function planStorage<S extends Kept>(): PersistStorage<S> | undefined {
  const storage = createJSONStorage<S>(() => window.localStorage);
  if (!storage) return undefined;
  return {
    ...storage,
    setItem: (name, value) => {
      try {
        return storage.setItem(name, value);
      } catch {
        // fall through to the smaller version
      }
      const otherAccounts = Object.fromEntries(
        Object.entries(value.state.otherAccounts).map(([id, copy]) => [id, { ...copy, knownCopies: {} }])
      );
      try {
        return storage.setItem(name, { ...value, state: { ...value.state, knownCopies: {}, otherAccounts } });
      } catch (e) {
        console.error("This browser's storage is full: plans aren't being kept on this device", e);
      }
    },
  };
}

export const usePlanStore = create<PlanStoreState>()(
  persist(
    (set, get) => ({
      plans: { [DEFAULT_ID]: DEFAULT_PLAN },
      activeId: DEFAULT_ID,
      compareIds: [],
      userId: null,
      pendingSyncIds: [],
      savedUpdated: {},
      knownCopies: {},
      mergeNotices: [],
      lastUserId: null,
      otherAccounts: {},
      guestPlanIds: [],
      defaultHome: NO_HOME,
      defaultSemester: undefined,
      defaultSlots: [],
      defaultStudyingInEurope: true,
      defaultCurrency: "USD",
      setupPromptDismissed: false,
      privacyNoticeSeen: false,

      addStop: (slotId, tripId) =>
        set((state) =>
          withActive(state, (p) => {
            const t = TRIP_BY_ID.get(tripId);
            if (!t) return {};
            const existing: Placement = p.placements[slotId] || { stops: [] };
            // A new trip takes the nights that fit; what's already there is never touched.
            const slot = p.slots?.find((s) => s.id === slotId);
            const nights = slot ? Math.min(t.g, nightsLeft(slot, existing.stops)) : t.g;
            return {
              placements: {
                ...p.placements,
                [slotId]: { ...existing, stops: [...existing.stops, defaultStop(t, nights)] },
              },
            };
          })
        ),

      removeStop: (slotId, stopIndex) =>
        set((state) =>
          withActive(state, (p) => {
            const slot = p.placements[slotId];
            if (!slot) return {};
            const stops = slot.stops.filter((_, i) => i !== stopIndex);
            const next = { ...p.placements };
            if (stops.length) next[slotId] = { ...slot, stops };
            else delete next[slotId];
            return { placements: next };
          })
        ),

      updateStop: (slotId, stopIndex, patch) =>
        set((state) =>
          withActive(state, (p) => ({
            placements: withStop(p.placements, slotId, stopIndex, (s) => ({ ...s, ...patch })),
          }))
        ),

      toggleAct: (slotId, stopIndex, actId) =>
        set((state) =>
          withActive(state, (p) => ({
            placements: withStop(p.placements, slotId, stopIndex, (s) => {
              // migrateAct also cleans up a stop still in the old
              // position-based shape before the toggle is applied
              const act = migrateAct(s.tripId, s.act);
              return { ...s, act: act.includes(actId) ? act.filter((x) => x !== actId) : [...act, actId] };
            }),
          }))
        ),

      toggleSig: (slotId, stopIndex, sigIndex) =>
        set((state) =>
          withActive(state, (p) => ({
            placements: withStop(p.placements, slotId, stopIndex, (s) => {
              const sig = [...s.sig];
              sig[sigIndex] = !sig[sigIndex];
              return { ...s, sig };
            }),
          }))
        ),

      addActivities: (slotId, stopIndex, actIds) =>
        set((state) =>
          withActive(state, (p) => ({
            placements: withStop(p.placements, slotId, stopIndex, (s) => {
              const act = migrateAct(s.tripId, s.act);
              const add = actIds.filter((id, i) => !act.includes(id) && actIds.indexOf(id) === i);
              return add.length ? { ...s, act: [...act, ...add] } : s;
            }),
          }))
        ),

      moveStop: (slotId, from, to) =>
        set((state) =>
          withActive(state, (p) => {
            const slot = p.placements[slotId];
            if (!slot || !slot.stops[from] || to < 0 || to >= slot.stops.length) return {};
            const stops = [...slot.stops];
            const [moved] = stops.splice(from, 1);
            stops.splice(to, 0, moved);
            return { placements: { ...p.placements, [slotId]: { ...slot, stops } } };
          })
        ),

      clearSlot: (slotId) =>
        set((state) =>
          withActive(state, (p) => {
            const next = { ...p.placements };
            delete next[slotId];
            return { placements: next };
          })
        ),

      clearAll: () => set((state) => withActive(state, () => ({ placements: {} }))),

      setActual: (slotId, key, value) =>
        set((state) =>
          withActive(state, (p) => {
            const slot = p.placements[slotId];
            if (!slot) return {};
            return {
              placements: {
                ...p.placements,
                [slotId]: { ...slot, actual: { ...slot.actual, [key]: value } },
              },
            };
          })
        ),

      setBag: (bag) => set((state) => withActive(state, () => ({ bag }))),
      setBudget: (budget) => set((state) => withActive(state, () => ({ budget }))),
      setHome: (home) => set((state) => withActive(state, () => ({ home: isKnownHome(home) ? home : NO_HOME }))),
      setUseLivePrices: (useLivePrices) => set((state) => withActive(state, () => ({ useLivePrices }))),
      setDefaultTravelers: (travelers) =>
        set((state) => withActive(state, () => ({ defaultTravelers: Math.max(1, Math.round(travelers)) }))),

      setTravelersFor: (slotId, travelers) =>
        set((state) =>
          withActive(state, (p) => {
            const existing = p.placements[slotId];
            if (!existing) return {};
            return {
              placements: {
                ...p.placements,
                [slotId]: { ...existing, travelers: Math.max(1, Math.round(travelers)) },
              },
            };
          })
        ),

      addSlot: (label, start, end, kind) =>
        set((state) =>
          withActive(state, (p) => {
            const newSlot: Slot = {
              id: newSlotId(),
              label: label.trim() || "Untitled",
              date: fmtMonthDay(start, end),
              s: start,
              e: end,
              kind,
            };
            return { slots: [...(p.slots ?? []), newSlot].sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1]) };
          })
        ),

      renameSlot: (slotId, label) =>
        set((state) =>
          withActive(state, (p) => ({
            slots: (p.slots ?? []).map((s) => (s.id === slotId ? { ...s, label: label.trim() || s.label } : s)),
          }))
        ),

      updateSlotDates: (slotId, start, end) =>
        set((state) =>
          withActive(state, (p) => ({
            slots: (p.slots ?? [])
              .map((s) => (s.id === slotId ? { ...s, s: start, e: end, date: fmtMonthDay(start, end) } : s))
              .sort((a, b) => a.s[0] - b.s[0] || a.s[1] - b.s[1]),
          }))
        ),

      updateSlotNote: (slotId, note) =>
        set((state) =>
          withActive(state, (p) => ({
            slots: (p.slots ?? []).map((s) => (s.id === slotId ? { ...s, note: note.trim() || undefined } : s)),
          }))
        ),

      deleteSlot: (slotId) =>
        set((state) =>
          withActive(state, (p) => {
            const next = { ...p.placements };
            delete next[slotId];
            const target = (p.slots ?? []).find((s) => s.id === slotId);
            const deletedAutoSlots =
              target && !isCustomSlot(slotId)
                ? [...(p.deletedAutoSlots ?? []), { s: target.s, e: target.e }]
                : p.deletedAutoSlots;
            return {
              slots: (p.slots ?? []).filter((s) => s.id !== slotId),
              placements: next,
              deletedAutoSlots,
            };
          })
        ),

      newPlan: (name) => {
        const id = uid();
        const now = Date.now();
        const { defaultHome, defaultSemester, defaultSlots } = get();
        // A new plan leaves on Friday unless setup said otherwise.
        const semester =
          defaultSemester && !defaultSemester.leaveDay
            ? { ...defaultSemester, leaveDay: DEFAULT_LEAVE_DAY }
            : defaultSemester;
        const slots =
          semester === defaultSemester ? defaultSlots.map((s) => ({ ...s })) : generateSlots(semester!);
        set((state) => ({
          plans: {
            ...state.plans,
            [id]: {
              id,
              name: name || "Untitled plan",
              home: defaultHome,
              bag: "cabin",
              budget: null,
              placements: {},
              created: now,
              updated: now,
              semester,
              slots,
            },
          },
          activeId: id,
        }));
        return id;
      },

      duplicatePlan: (id) => {
        const src = get().plans[id];
        const newId = uid();
        const now = Date.now();
        if (!src) return newId;
        set((state) => ({
          plans: {
            ...state.plans,
            [newId]: {
              ...src,
              id: newId,
              name: `${src.name} (copy)`,
              placements: JSON.parse(JSON.stringify(src.placements)),
              slots: (src.slots ?? []).map((s) => ({ ...s })),
              created: now,
              updated: now,
              // a duplicate is always your own fresh, unshared, unsynced
              // plan -- never inherit the source's ownership/sharing state
              // (critical for a readOnly shared plan: without this the copy
              // would stay permanently read-only and never sync)
              ownerId: undefined,
              readOnly: undefined,
              shareViewToken: undefined,
              shareCollabToken: undefined,
              collaboratorIds: undefined,
              sharingEnded: undefined,
              lastEditedBy: undefined,
              lastEditedAt: undefined,
            },
          },
        }));
        return newId;
      },

      renamePlan: (id, name) =>
        set((state) => {
          const p = state.plans[id];
          if (!p || !name.trim()) return state;
          return { plans: { ...state.plans, [id]: { ...p, name: name.trim(), updated: editTime(p) } } };
        }),

      deletePlan: (id) =>
        set((state) => {
          const next = { ...state.plans };
          delete next[id];
          // a view-only plan can't be the open one
          const remaining = Object.keys(next).filter((x) => !next[x].readOnly);
          let activeId = state.activeId;
          if (activeId === id) {
            if (remaining.length) {
              activeId = remaining.sort((a, b) => next[b].updated - next[a].updated)[0];
            } else {
              const freshId = uid();
              const now = Date.now();
              next[freshId] = { ...DEFAULT_PLAN, id: freshId, created: now, updated: now };
              activeId = freshId;
            }
          }
          return {
            plans: next,
            activeId,
            compareIds: state.compareIds.filter((cid) => cid !== id),
          };
        }),

      switchPlan: (id) =>
        // read-only shared plans are Compare-only, never editable/active
        set((state) => (state.plans[id] && !state.plans[id].readOnly ? { activeId: id } : state)),

      importPlans: (incoming) =>
        set((state) => {
          const plans = { ...state.plans };
          const now = Date.now();
          incoming.forEach((pl) => {
            const id = uid();
            // a JSON export can predate Plan.slots the same way an old
            // localStorage save might -- migratePlanToSlots gives it real,
            // correctly-remapped slots instead of an empty calendar
            // (and an older file can still hold the automatic St. Patrick's window)
            plans[id] = planWithoutStPatricks(migratePlanToSlots({
              id,
              name: `${pl.name || "Imported"} (imported)`,
              home: pl.home && isKnownHome(pl.home) ? pl.home : NO_HOME,
              bag: pl.bag === "none" || pl.bag === "checked" ? pl.bag : "cabin",
              budget: typeof pl.budget === "number" ? pl.budget : null,
              // Defense in depth: parsePlanFile() already sanitizes this
              // (the real untrusted-file boundary), but importPlans is a
              // public store action any caller could reach directly, so
              // this doesn't just trust whatever's on pl.placements.
              placements: sanitizePlacements(pl.placements),
              // the file's own calendar: without it trips land on other dates
              ...sanitizeCalendar(pl),
              created: now,
              updated: now,
            }));
          });
          return { plans };
        }),

      toggleCompare: (id) =>
        set((state) => ({
          compareIds: state.compareIds.includes(id)
            ? state.compareIds.filter((x) => x !== id)
            : [...state.compareIds, id],
        })),
      compareAll: () => set((state) => ({ compareIds: Object.keys(state.plans) })),
      clearCompare: () => set({ compareIds: [] }),

      setUserId: (userId) => set({ userId }),

      mergeAccount: (userId, fetched, unreadable = []) =>
        set((state) => {
          const remotePlans = fetched.filter(fromAccount);
          let s = withAccount(state, userId);
          const own = remotePlans.filter((p) => p.ownerId === userId).sort(newestFirst);

          // A new device opens on a blank plan. Once the account's real plans
          // are here, that one goes and the latest real plan opens instead.
          const spare = own.length ? Object.values(s.plans).filter((p) => isUntouchedPlaceholder(p, s)) : [];
          if (spare.length) {
            const gone = new Set(spare.map((p) => p.id));
            const keep = (id: string) => !gone.has(id);
            s = {
              ...s,
              plans: Object.fromEntries(Object.entries(s.plans).filter(([id]) => keep(id))),
              activeId: keep(s.activeId) ? s.activeId : own[0].id,
              compareIds: s.compareIds.filter(keep),
              pendingSyncIds: s.pendingSyncIds.filter(keep),
            };
          }

          const skipped = [...unreadable];
          s = withRemotePlans(s, remotePlans, userId, (p) => skipped.push(p));
          // shared again, but unreadable: what's here can't be compared with it, so
          // it's kept as a copy rather than still being called "no longer shared"
          for (const { id } of skipped) {
            const p = s.plans[id];
            if (p?.sharingEnded !== undefined) s = { ...s, ...withOwnCopy(s, id, `${p.name} (my copy)`) };
          }
          const news = skipped
            .map(({ id, name }) => ({
              planId: id,
              text: s.plans[id]
                ? `"${name}" in your account couldn't be read, so changes you make here aren't saved to it. Nothing in it was changed or deleted. To keep working on the copy you see here, open Plans and choose Duplicate: the duplicate is saved as usual.`
                : `"${name}" couldn't be read, so it isn't shown on this device. Nothing in it was changed or deleted.`,
              unreadable: true as const,
            }))
            .filter((x) => !s.mergeNotices.some((m) => sameJson(m, x)));
          if (news.length) s = { ...s, mergeNotices: [...s.mergeNotices, ...news] };

          // Rescue a first plan that could never be saved under the fixed id.
          const first = s.plans[DEFAULT_ID];
          if (first && !first.ownerId && !first.readOnly && !isBlank(first)) {
            const newId = uid();
            s = { ...s, ...withRenamedPlan(s, DEFAULT_ID, newId) };
            s.plans = { ...s.plans, [newId]: { ...s.plans[newId], created: first.created || first.updated || Date.now() } };
          }

          return {
            ...s,
            knownCopies: Object.fromEntries(Object.entries(s.knownCopies).filter(([id]) => s.plans[id])),
            savedUpdated: Object.fromEntries([
              ...remotePlans.map((p) => [p.id, p.updated] as const),
              // a skipped plan only waits to be saved if it was edited here
              ...skipped.map(({ id }) => {
                const local = s.plans[id];
                const base = s.knownCopies[id]?.base;
                return [id, local && base && sameContent(planContent(local), base) ? local.updated : -1] as const;
              }),
            ]),
            userId,
            lastUserId: userId,
            guestPlanIds: [],
          };
        }),

      mergeRemote: (fetched) => {
        const remotePlans = fetched.filter(fromAccount);
        set((state) => ({
          ...withRemotePlans(state, remotePlans, state.userId),
          savedUpdated: { ...state.savedUpdated, ...Object.fromEntries(remotePlans.map((p) => [p.id, p.updated])) },
        }));
        return plansToSave(get()).map((p) => p.id);
      },

      endSharing: (id) =>
        set((state) => {
          const p = state.plans[id];
          if (!p) return state;
          // the remembered copy knows best; the times alone miss an edit made
          // just before the app was closed. It has no use after this.
          const { [id]: last, ...knownCopies } = state.knownCopies;
          const unsaved = last
            ? !sameContent(planContent(p), last.base)
            : state.pendingSyncIds.includes(id) || (state.savedUpdated[id] ?? p.updated) !== p.updated;
          return {
            plans: {
              ...state.plans,
              [id]: {
                ...p,
                sharingEnded: unsaved ? 0 : p.updated,
                shareViewToken: undefined,
                shareCollabToken: undefined,
                collaboratorIds: undefined,
              },
            },
            pendingSyncIds: state.pendingSyncIds.filter((x) => x !== id),
            knownCopies,
            mergeNotices: state.mergeNotices.filter((n) => n.planId !== id || !n.unreadable),
          };
        }),

      keepEndedPlan: (id) =>
        set((state) => (state.plans[id]?.sharingEnded === undefined ? state : withOwnCopy(state, id, state.plans[id].name))),

      renamePlanId: (id) => {
        const p = get().plans[id];
        if (!p || p.ownerId) return id;
        const newId = uid();
        set((state) => withRenamedPlan(state, id, newId));
        return newId;
      },

      markSending: (id, sent) =>
        set((state) => ({ knownCopies: { ...state.knownCopies, [id]: { ...state.knownCopies[id], sent } } })),

      markSaved: (id, copy, patch) =>
        set((state) => {
          const p = state.plans[id];
          if (!p) return state;
          return {
            plans: { ...state.plans, [id]: { ...p, ...patch } },
            savedUpdated: { ...state.savedUpdated, [id]: copy.updated },
            knownCopies: { ...state.knownCopies, [id]: { base: planContent(copy) } },
          };
        }),

      dismissMergeNotices: () => set({ mergeNotices: [] }),

      setPendingSync: (ids) => set((state) => (sameJson(state.pendingSyncIds, ids) ? state : { pendingSyncIds: ids })),

      forgetAccount: () => set({ ...emptyAccount(), savedUpdated: {}, userId: null, lastUserId: null, guestPlanIds: [] }),

      patchPlan: (id, patch) =>
        set((state) => {
          const p = state.plans[id];
          if (!p) return state;
          return { plans: { ...state.plans, [id]: { ...p, ...patch } } };
        }),

      regenerateSlotsFor: (id, semester) =>
        set((state) => {
          const p = state.plans[id];
          if (!p) return state;
          const { slots, placements, deletedAutoSlots } = changeSemester(p, semester);
          return {
            plans: {
              ...state.plans,
              [id]: { ...p, semester, slots, placements, deletedAutoSlots, updated: editTime(p) },
            },
          };
        }),

      addSharedPlan: (plan) =>
        set((state) => {
          const local = state.plans[plan.id];
          // already here as a plan you can edit (your own link, or one you
          // joined): a view-only copy would only take that away
          if (local?.ownerId && !local.readOnly) return state;
          // your own never-saved plan that happens to share the id: keep both
          const refs = local && !local.readOnly ? withRenamedPlan(state, plan.id, uid()) : state;
          return {
            ...refs,
            plans: { ...refs.plans, [plan.id]: withoutAmounts(compareCopy(plan)) },
            guestPlanIds: state.userId ? state.guestPlanIds : [...new Set([...state.guestPlanIds, plan.id])],
          };
        }),

      removeSharedPlan: (id) =>
        // read-only shared plans can never be the active plan (switchPlan
        // refuses them), so there's no activeId fallback to handle here
        set((state) => {
          if (!state.plans[id]?.readOnly) return state;
          const next = { ...state.plans };
          delete next[id];
          return { plans: next, compareIds: state.compareIds.filter((cid) => cid !== id) };
        }),

      // Seeds the store-wide "defaults for future new plans" AND, when the
      // currently-active plan is still genuinely unconfigured (no home, no
      // semester -- the same isUnconfigured signal used by Calendar/Catalog/
      // Itinerary's empty states), configures that plan too. Without this
      // second part, finishing onboarding never touched the plan actually on
      // screen, so isUnconfigured stayed true forever and every setup-gated
      // page kept re-showing the "let's set up your trip first" prompt --
      // the reported infinite loop. An already-configured plan (e.g. one
      // with a real home already chosen) is left completely untouched, same
      // guarantee Phase 6 established.
      setOnboardingDefaults: (home, semester, studyingInEurope, currency) =>
        set((state) => {
          const defaultSlots = semester ? generateSlots(semester) : [];
          const activeId = state.activeId;
          const active = state.plans[activeId];
          let refs: PlanRefs = state;
          // a friend's plan that isn't set up yet is theirs to set up
          const theirs = !!active?.ownerId && !!state.userId && active.ownerId !== state.userId;
          if (active && !theirs && !active.home && !active.semester && semester) {
            // nobody is asked here, so nothing may be dropped
            const { slots, placements, deletedAutoSlots } = changeSemester(active, semester, true);
            const now = Date.now();
            const filled = { ...active, home, semester, slots, placements, deletedAutoSlots, created: active.created || now, updated: editTime(active) };
            refs = { ...state, plans: { ...state.plans, [activeId]: filled } };
            // no longer a blank placeholder, so it needs an id of its own
            if (activeId === DEFAULT_ID) refs = withRenamedPlan(refs, DEFAULT_ID, uid());
          }
          return {
            plans: refs.plans,
            activeId: refs.activeId,
            compareIds: refs.compareIds,
            pendingSyncIds: refs.pendingSyncIds,
            defaultHome: home,
            defaultSemester: semester,
            defaultSlots,
            defaultStudyingInEurope: studyingInEurope,
            defaultCurrency: currency,
          };
        }),

      dismissSetupPrompt: () => set({ setupPromptDismissed: true }),
      dismissPrivacyNotice: () => set({ privacyNoticeSeen: true }),
    }),
    {
      storage: planStorage(),
      name: "activePlan",
      version: 6,
      partialize: (state) => ({
        plans: state.plans,
        activeId: state.activeId,
        compareIds: state.compareIds,
        pendingSyncIds: state.pendingSyncIds,
        knownCopies: state.knownCopies,
        mergeNotices: state.mergeNotices,
        lastUserId: state.lastUserId,
        otherAccounts: state.otherAccounts,
        guestPlanIds: state.guestPlanIds,
        defaultHome: state.defaultHome,
        defaultSemester: state.defaultSemester,
        defaultSlots: state.defaultSlots,
        defaultStudyingInEurope: state.defaultStudyingInEurope,
        defaultCurrency: state.defaultCurrency,
        setupPromptDismissed: state.setupPromptDismissed,
        privacyNoticeSeen: state.privacyNoticeSeen,
      }),
      // version 2 -> 3 (Phase 25): strip the St. Patrick's window that used
      // to be added automatically -- from every saved plan (only where it's
      // empty) and from the defaults new plans are seeded from. Runs after
      // the older steps, so it covers every starting version.
      //
      // version 3 -> 4 (Phase 26): picked activities move from booleans by
      // list position to permanent activity ids. Also runs after the older
      // steps, so it covers every starting version.
      //
      // version 4 -> 5: lastEditedBy holds a name to show.
      //
      // version 5 -> 6: plans kept for Compare are stored one way (compareCopy).
      migrate: (persisted, version) => migratePersistedPlans(persisted, version),
      // every load, whichever version (or older tab still open) saved it
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<PlanStoreState>;
        const cleaned = withoutViewOnlyAmounts(saved);
        strippedOnLoad = cleaned !== saved;
        return { ...current, ...cleaned };
      },
      onRehydrateStorage: () => (state) => {
        // Any change writes the store back to storage. Not after a failed load
        // (no state), which would write over what couldn't be read. Loading can
        // finish before usePlanStore exists, hence the wait.
        if (state) queueMicrotask(() => strippedOnLoad && usePlanStore.setState({}));
      },
    }
  )
);

/** The persist migration, exported so tests run exactly what the app runs
 * (Zustand's persist API isn't attached without browser storage). */
export function migratePersistedPlans(persisted: unknown, version: number): PlanStoreState {
  return withTidyPlans(withActivityIds(removeAutoStPatricks(migrateToV2(persisted, version))));
}

function tidyPlan(p: Plan): Plan {
  const tidy = p?.readOnly ? compareCopy(p) : p;
  // the next account load fills the name in again
  return tidy?.lastEditedBy?.includes("@") ? { ...tidy, lastEditedBy: null } : tidy;
}

function withTidyPlans(state: PlanStoreState): PlanStoreState {
  const clean = (plans: Record<string, Plan>) =>
    Object.fromEntries(Object.entries(plans ?? {}).map(([id, p]) => [id, tidyPlan(p)]));
  const next = { ...state, plans: clean(state.plans) };
  if (state.otherAccounts) {
    next.otherAccounts = Object.fromEntries(
      Object.entries(state.otherAccounts).map(([id, copy]) => [id, { ...copy, plans: clean(copy.plans) }])
    );
  }
  return next;
}

function withActivityIds(state: PlanStoreState): PlanStoreState {
  const plans: Record<string, Plan> = {};
  for (const [id, p] of Object.entries(state.plans ?? {})) {
    plans[id] = { ...p, placements: placementsWithActivityIds(p.placements) };
  }
  return { ...state, plans };
}

function removeAutoStPatricks(state: PlanStoreState): PlanStoreState {
  const plans: Record<string, Plan> = {};
  for (const [id, p] of Object.entries(state.plans ?? {})) plans[id] = planWithoutStPatricks(p);
  return {
    ...state,
    plans,
    defaultSemester: withoutStPatricks(state.defaultSemester),
    defaultSlots: state.defaultSlots ? slotsWithoutStPatricks(state.defaultSlots) : state.defaultSlots,
  };
}

function migrateToV2(persisted: unknown, version: number): PlanStoreState {
  const state = (persisted ?? {}) as Record<string, unknown>;
  if (version >= 2 && state.plans) return state as unknown as PlanStoreState;

  // version 1 -> 2: real multi-plan shape already, just needs every
  // plan given real, correctly-remapped slots (see migratePlanToSlots
  // for why this can't just be "start from an empty calendar" --
  // Parker's own real placed trips depend on this being right).
  if (version >= 1 && state.plans) {
    const plans = state.plans as Record<string, Plan>;
    const migratedPlans: Record<string, Plan> = {};
    for (const [id, p] of Object.entries(plans)) migratedPlans[id] = migratePlanToSlots(p);
    return { ...state, plans: migratedPlans } as unknown as PlanStoreState;
  }

  // pre-Stage-6 shape: a single flat {placements, bag, budget}. Carry it
  // forward as a real plan instead of silently dropping it. This branch
  // only runs for truly ancient (version 0, no `plans`) localStorage --
  // anyone already on version 1+ hits the branch above instead.
  let home = NO_HOME;
  try {
    const raw = window.localStorage.getItem("homeBase");
    if (raw) home = JSON.parse(raw)?.state?.home || NO_HOME;
  } catch {
    // ignore — leave home unset
  }
  const id = uid();
  const now = Date.now();
  const migrated: Plan = migratePlanToSlots({
    id,
    name: "My semester plan",
    home,
    bag: (state.bag as BagOption) || "cabin",
    budget: (state.budget as number | null) ?? null,
    placements: (state.placements as Placements) || {},
    created: now,
    updated: now,
  });
  return { plans: { [id]: migrated }, activeId: id, compareIds: [] } as unknown as PlanStoreState;
}

export function useActivePlan(): Plan {
  return usePlanStore((s) => s.plans[s.activeId] ?? DEFAULT_PLAN);
}
