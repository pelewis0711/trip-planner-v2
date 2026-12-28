// Unsaved typing on /profile/edit, kept so that leaving the form and coming
// back doesn't lose it. sessionStorage: this tab only, gone when it closes.
// Holds one account's typing at a time. The 18+ box and the photo are never kept.

const KEY = "profileDraft";

/** Only the fields that were changed, each with the saved value it replaces. */
type Changes = Record<string, { from: unknown; to: unknown }>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function read(userId: string): Changes {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { userId: string; changes: Changes } | null;
    if (kept?.userId === userId) return kept.changes;
    if (kept) clearProfileDraft(); // someone else's
  } catch {
    /* storage blocked or unreadable: nothing kept */
  }
  return {};
}

export function keepProfileChange(userId: string, field: string, from: unknown, to: unknown) {
  const changes = read(userId);
  if (same(from, to)) delete changes[field];
  else changes[field] = { from, to };
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ userId, changes }));
  } catch {
    /* storage blocked or full: the form still works, it just isn't kept */
  }
}

/** Puts kept typing back on top of freshly loaded values. A field whose saved
 * value has changed since (another device, or the first load failed and showed
 * it blank) keeps the saved value, so Save can't undo work the student never saw. */
export function withProfileChanges<T extends object>(userId: string, loaded: T): T {
  const changes = read(userId);
  const fresh = Object.entries(loaded).map(([field, value]) => {
    const change = changes[field];
    return [field, change && same(change.from, value) ? change.to : value];
  });
  return Object.fromEntries(fresh) as T;
}

/** For a form that's already open and has just been loaded again: `open` is what's
 * on screen and what it started from. Same rule as above, but reads typing off
 * the screen first, so it survives even when storage is blocked. */
export function reloadDraft<T extends object>(userId: string, open: { draft: T; loaded: T }, fresh: T): T {
  const next = withProfileChanges(userId, fresh);
  for (const k of Object.keys(fresh) as (keyof T)[]) {
    if (!same(open.draft[k], open.loaded[k]) && same(open.loaded[k], fresh[k])) next[k] = open.draft[k];
  }
  return next;
}

export function clearProfileDraft() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked: nothing kept */
  }
}
