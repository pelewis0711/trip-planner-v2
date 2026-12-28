// Unsaved changes on /profile/edit: how they're kept, and how they're combined
// with a profile that was also saved on another device.
//
// Kept in sessionStorage: this tab only, gone when it closes, one account at a
// time. The 18+ box and the photo are never kept.

const KEY = "profileDraft";

/** Only the fields changed here: the saved value the student started from, and
 * what they have now. `clash` marks own details that need the student to look. */
interface Change {
  from: unknown;
  to: unknown;
  clash?: boolean;
}
export type Changes = Record<string, Change>;

export function readDraft(userId: string): Changes {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { userId: string; changes: Changes } | null;
    if (kept?.userId === userId) return kept.changes;
    if (kept) clearProfileDraft(); // someone else's
  } catch {
    /* storage blocked or unreadable: nothing kept */
  }
  return {};
}

export function keepDraft(userId: string, changes: Changes) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ userId, changes }));
  } catch {
    /* storage blocked or full: the form still works, it just isn't kept */
  }
}

export function clearProfileDraft() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked: nothing kept */
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sameItem = (a: unknown, b: unknown) =>
  typeof a === "string" && typeof b === "string" ? a.toLowerCase() === b.toLowerCase() : same(a, b);
const has = (list: unknown[], x: unknown) => list.some((y) => sameItem(x, y));

/** Fields that only make sense together count as one. */
const groupOf = (k: string) => (k === "gender" || k === "gender_custom" ? ["gender", "gender_custom"] : [k]);

/** The newest saved list, plus what was added here, minus what was removed here. */
function mergeList(from: unknown[], to: unknown[], saved: unknown[]) {
  if (same(from, saved)) return to;
  return [
    ...to.filter((x) => !has(from, x) || has(saved, x)),
    ...saved.filter((x) => !has(from, x) && !has(to, x)),
  ];
}

/** Whether one item was edited or removed on both sides. Combining would then
 * bring back a deleted detail, or keep two versions of one. */
function listClash(from: unknown[], to: unknown[], saved: unknown[]) {
  const added = (list: unknown[]) => list.some((x) => !has(from, x));
  return !same(to, saved) && from.some((x) => !has(to, x) && !has(saved, x)) && (added(to) || added(saved));
}

/** What the form shows: the saved profile with this form's changes on top.
 * `found` is false when there's no saved profile to go by (none yet, or it
 * couldn't load): then a changed list shows as it was left, not combined with a
 * blank one. */
export function applyChanges<T extends object>(saved: T, changes: Changes, found: boolean): T {
  return Object.fromEntries(
    Object.entries(saved).map(([k, value]) => {
      const c = changes[k];
      if (!c) return [k, value];
      return [k, found && Array.isArray(value) ? mergeList(c.from as unknown[], c.to as unknown[], value) : c.to];
    })
  ) as T;
}

/** The fields also saved elsewhere, to something other than what's here. */
export function conflictingFields<T extends object>(saved: T, changes: Changes): (keyof T)[] {
  return (Object.keys(saved) as (keyof T & string)[]).filter((k) => {
    const [first] = groupOf(k);
    if (k !== first || !changes[k]) return false;
    const value = saved[k];
    if (Array.isArray(value)) {
      if (k !== "custom_details") return false; // additions and removals combine cleanly
      const { from, to, clash } = changes[k];
      return !!clash || listClash(from as unknown[], to as unknown[], value);
    }
    const group = groupOf(k) as (keyof T & string)[];
    return group.some((g) => !same(changes[g].from, saved[g])) && group.some((g) => !same(changes[g].to, saved[g]));
  });
}

export function dropChange(changes: Changes, field: string): Changes {
  return Object.fromEntries(Object.entries(changes).filter(([k]) => !groupOf(field).includes(k)));
}

export function changeFields<T extends object>(saved: T, changes: Changes, values: Partial<T>, found: boolean): Changes {
  const draft = applyChanges(saved, changes, found);
  const conflicts = conflictingFields(saved, changes);
  let next = changes;
  for (const field of Object.keys(values) as (keyof T & string)[]) {
    const group = groupOf(field) as (keyof T & string)[];
    const to = (k: keyof T & string) => (k in values ? values[k] : draft[k]);
    const before = next;
    next = dropChange(next, field);
    // Without a saved profile, matching the blank one doesn't undo an earlier change.
    if (group.every((k) => same(to(k), saved[k]) && (found || !before[k] || same(to(k), before[k].from)))) continue;
    for (const k of group) {
      next[k] =
        found && Array.isArray(saved[k])
          ? // the list on screen already includes what was saved elsewhere
            { from: saved[k], to: to(k), clash: conflicts.includes(k) }
          : // keep what the change started from: a blank form says nothing about that
            { from: before[k] ? before[k].from : saved[k], to: to(k), clash: before[k]?.clash };
    }
  }
  return next;
}
