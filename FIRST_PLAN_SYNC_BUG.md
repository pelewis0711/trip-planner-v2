# Bug: a student's first plan never saves to their account

**Handoff for Claude Code.** Written Dec 26, 2026 against `main` at `dd2b855` (PR #32, live).
Nothing here has been fixed yet. Line numbers may drift, so search by function name.

Each finding is marked:
- **[Reproduced]** seen happening, in a test or a real browser against a local copy of the database rules
- **[Live]** counted on the live database (read-only)
- **[Read]** concluded from the code, not run

---

## 1. Summary

Every browser starts with one blank plan whose id is the fixed text `p_default`. The database's `plans.id` is a primary key for the **whole table**, not per user. The first account to save took `p_default`. Every later account is refused with `duplicate key value violates unique constraint "plans_pkey"`.

**[Live] on Dec 26:** 11 accounts, 6 finished setup, **1** has a saved plan. The other **5 finished setup and have no plan saved**. The table holds one row, `p_default`, owned by the oldest account. It has no collaborators and no share links, so the overwrite in 3.2 hasn't hit that row.

What a student sees: the plan works in their browser, the account menu stays on "Saving 1 plan to your account…", and the plan is gone if they switch device or clear their browser.

**Changing the id alone is not a safe fix.** It would make every new device save an extra blank plan to the account (3.3), and it wouldn't stop friends' plans colliding (3.2).

---

## 2. The project

Read the repo's `CLAUDE.md` first. It is the full history and has Parker's settled decisions. What matters here:

| | |
|---|---|
| App | WhereNext (formerly Semesterly, "Trip Planner v2"), a study-abroad trip and budget planner |
| Live | https://usewherenext.com (also trip-planner-v2-gamma.vercel.app) |
| Repo | `pelewis0711/trip-planner-v2`. Merging to `main` deploys to production through Vercel |
| Stack | Next.js 16.2.12 App Router, React 19, TypeScript, Tailwind v4, Zustand 5 (`persist`), Supabase, Vitest, PGlite |
| Database | Supabase project `ngrwkofyvaspcweptbyp`, migrations `0001`+ in `supabase/migrations/` |
| Access | Signed-in only. The gate is `src/proxy.ts`. Next 16 ignores `middleware.ts` |

**Parker has never written code.** Explain in plain English and keep it short. Ask multiple-choice questions before big decisions. Tell him exactly what to click to check your work.

**Rules**
- Never modify `reference-v1-app.html`.
- Next 16 differs from older versions. Check `node_modules/next/dist/docs/` before using an API from memory.
- Don't re-run old migrations. Re-running `0002` now fails partway (Phase 22 in `CLAUDE.md` explains why).
- Don't change prices, the calculation code, the sign-in gate or the look of the app.
- Don't weaken row-level security or restore direct UPDATE on `plans` (removed in `0011` for a security reason).

### How saving works

1. The browser is the main copy. `usePlanStore` persists to localStorage under **`activePlan`**, version 4.
2. `AuthSync` (mounted once in the layout) copies plans to Supabase.
3. On **every page load and sign-in**, `mergeOnSignIn` runs: fetch owned and collaborated rows → `mergeRemote` → upload what's newer locally → `flushPendingSync` → `checkOnboarding`.
4. After any change to `plans`, a 600 ms delayed write-through runs `syncPlansUp`.
5. `syncPlansUp` **inserts** plans with no `ownerId` and calls the `update_plan_data` function for the rest. Failures go into `pendingSyncIds`, retried every 30 s and on reconnect.

`ownerId` present means "saved before". `activeId`, `compareIds` and `pendingSyncIds` are per device and never synced.

### Files

| File | What's in it |
|---|---|
| `src/lib/store/plan.ts` | `DEFAULT_ID`, `DEFAULT_PLAN`, `uid()`, `withActive`, `newPlan`, `duplicatePlan`, `deletePlan`, `mergeRemote`, `patchPlan`, `addSharedPlan`, `setOnboardingDefaults`, `migratePersistedPlans`, `useActivePlan` |
| `src/components/AuthSync.tsx` | `syncPlansUp`, `flushPendingSync`, `mergeOnSignIn`, `checkOnboarding`, the write-through effect |
| `src/lib/supabase/sharing.ts` | `planToInsertRow`, `rowToPlan`, `savePlanData`, share and join calls |
| `src/app/shared/[token]/page.tsx` | "Edit together" (`mergeRemote([joined])`) and "Compare with my plan" (`addSharedPlan`) |
| `src/lib/store/usePlanReady.ts` | Holds pages on a skeleton until the account copy has had a chance to arrive |
| `src/lib/useSyncStatus.ts` | The "Saving…" / "All changes saved" text |
| `supabase/migrations/0001`, `0002`, `0011` | Table, sharing, and the current `update_plan_data` and column permissions |
| `src/lib/social/__tests__/database.ts` | `socialDatabase()` runs every real migration in local Postgres (PGlite); `asUser()` runs SQL as a user |

---

## 3. What goes wrong

### 3.1 The insert is refused [Reproduced, Live]

```ts
// src/lib/store/plan.ts
const DEFAULT_ID = "p_default";
plans: { [DEFAULT_ID]: DEFAULT_PLAN }, activeId: DEFAULT_ID,
```
```sql
-- 0001_plans.sql
create table plans (id text primary key, user_id uuid not null ...);
```

Setup (`setOnboardingDefaults`) fills in this same plan and keeps the id. Plans from `newPlan`, `duplicatePlan` and `importPlans` use `uid()` and are fine.

**It also blocks other plans.** `syncPlansUp` inserts all new plans in one request, so one refused id rejects them all **[Reproduced]**. A valid plan made offline can stay stuck behind `p_default`, because `flushPendingSync` sends the whole queue together **[Read]**.

### 3.2 Friends' plans collide with yours: real data loss [Reproduced]

The one saved row is `p_default`, and every other student's own plan is also `p_default` in their browser. When that plan is shared:

| Friend does this | Result |
|---|---|
| "Edit together", their own plan is **newer** | On their next page load, **their plan overwrites the owner's plan on the server**. Confirmed in a real browser: the owner's calendar was replaced |
| "Edit together", their own plan is **older** | Their own plan is replaced by the owner's. It was never saved, so it's gone |
| "Compare with my plan" | Their own plan is replaced by the owner's, read-only, and stays the open plan |

Cause of the overwrite: `mergeRemote` matches on id only. `mergeOnSignIn` then copies the remote `ownerId` onto the local plan, so `syncPlansUp` treats it as an update. The server allows it, because the friend really is a collaborator.

**Until this is fixed, the owner of the `p_default` plan should not share it.**

### 3.3 A second device opens a blank duplicate [Reproduced]

A new browser starts with a blank `p_default`. After the real plans arrive, `activeId` still points at the blank one. `checkOnboarding` then calls `setOnboardingDefaults`, which gives the blank plan a city and dates. The student sees an empty "My semester plan" at $0 beside the real one.

Today the duplicate usually can't be saved. **If you only make the id unique, it will be**, once per new device.

### 3.4 Saving never stops after one edit [Reproduced]

After a single budget edit on an already saved plan, the browser sent **49 saves in 30 seconds**, and kept going. A page nobody edits sends none.

Cause: a successful save calls `patchPlan` with a new `lastEditedAt`. That makes a new plan object, the write-through compares objects (`prev[p.id] !== p`), sees a "change", and saves again. The comment on `patchPlan` says this can't happen, but the check doesn't look at `updated`.

It matters here because fixing 3.1 gives every student a saved plan, so **every student would start this loop**. It also means one collaborator's open tab keeps overwriting another's edits. Fix it in the same change.

### 3.5 Quick edits to two plans can lose one [Read]

The 600 ms timer compares against the state just before the **last** change only. If two different plans change within 600 ms, the first isn't sent until its next edit or page load. This will bite if the fix renames a plan and patches another right after.

---

## 4. Recommended fix

App code only. **No migration should be needed.**

**A. `p_default` is a local placeholder and is never uploaded.**
- Give a plan a real `uid()` when it stops being blank: in `setOnboardingDefaults`, on the first content edit (`withActive`, `renamePlan`), and for existing browsers during `mergeOnSignIn`.
- "Blank" means no `home`, no `semester`, no `placements`, no `ownerId`.
- Write one helper that renames a plan in a **single** `set()`: the key in `plans`, `plan.id`, `activeId`, `compareIds`, `pendingSyncIds`. Set `created` if it is 0, and keep `updated`.

**B. Existing students' plans must be rescued, not dropped.** Before `mergeRemote` runs, if the browser has a non-blank `p_default` with no `ownerId`, rename it and upload it.

*Exception, the one legitimate owner:* the row `p_default` stays as it is. If the account owns a remote `p_default` **and** its `updated` equals the local one, it's the same plan: take on its `ownerId`. Otherwise rename the local one so both survive. `created` can't tell them apart; it is 0 on every first plan.

**C. Never merge by id alone.** In `mergeRemote` and `addSharedPlan`, if a local plan without an `ownerId` has the same id as an incoming plan, rename the local one first. Never copy someone else's `ownerId` onto local content. This must also cover a signed-out visitor using "Compare with my plan", where a blank `p_default` is the open plan: the open plan must never become read-only.

**D. Second device.** After merging and **before** `checkOnboarding`, if the open plan is the blank placeholder and the account has its own plans, remove the placeholder and open the most recently updated plan the account owns (not a collaborator's). A new account with no plans keeps the placeholder for setup to fill in.

**E. Insert plans one at a time,** so one failure can't block the others.

**F. Safety net for a duplicate-key error (`23505`).** Look the id up with `select`. If a row owned by this user comes back, an earlier save worked and only the reply was lost: take on its details. If not, rename and retry once. Don't retry forever.

**G. Stop the save loop (3.4, 3.5).** Track the `updated` value last saved for each plan, and only send plans whose `updated` differs. Every real edit bumps `updated`; `patchPlan` doesn't. Don't rely on the last state change alone.

### Considered and rejected

| Idea | Why not |
|---|---|
| Only change `DEFAULT_ID` to a random id | Doesn't rescue existing students, and creates 3.3 for everyone |
| Primary key of `(user_id, id)` | `plan_votes` and `plan_comments` point to `plans(id)`, and every sharing function looks plans up by id alone |
| Rename the live `p_default` row | Votes and comments don't follow an id change. Tolerating one odd row is safer |
| `upsert` instead of `insert` | UPDATE on `plans` was removed in `0011` on purpose |

### Traps
- Keep the `whenHydrated` guard. Without it the merge runs before the browser's plans load and wipes recent edits (Phase 19).
- The write-through deletes a server plan when it disappears locally **and** its `ownerId` is you. Renaming an unsaved plan is safe because it has no `ownerId`. Never rename one that has.
- If you generate a random id when the module loads, the server and the browser will disagree about it. Create it on an action instead.
- If you add a persist migration, bump to version 5 and keep every older step.

---

## 5. Tests

Save this as `src/lib/store/__tests__/firstPlanSync.test.ts`. **All 7 pass on today's code because they describe the bug.** Run it first to confirm you see the same thing, then rewrite each expectation to the correct behavior as you fix it.

```ts
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";
import { usePlanStore, type Plan } from "@/lib/store/plan";
import { DEFAULT_SEMESTER } from "@/lib/calc/semester";

// Reproduces the "first plan never saves" bug as it stands on main today.
// Every test here PASSES against the buggy code: each one documents what goes
// wrong. As you fix the bug, flip each expectation to the correct behavior.

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const row = (user: string, id: string, name: string) =>
  `insert into plans(id,user_id,name,data) values('${id}','${user}','${name}','{}')`;

describe("database: one id shared by every account", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await socialDatabase();
    await db.exec(`insert into auth.users(id,email) values('${A}','a@illinois.edu'),('${B}','b@illinois.edu')`);
    await asUser(db, A, row(A, "p_default", "A plan"));
  }, 30000);
  afterAll(async () => void (await db?.close()));

  it("refuses the second account's first plan", async () => {
    await expect(asUser(db, B, row(B, "p_default", "B plan"))).rejects.toThrow(/duplicate key.*plans_pkey/);
  });

  it("refuses every other new plan sent in the same request too", async () => {
    await expect(
      asUser(db, B, `insert into plans(id,user_id,name,data) values('p_ok','${B}','Fine','{}'),('p_default','${B}','B plan','{}')`)
    ).rejects.toThrow(/duplicate key/);
    expect((await asUser(db, B, "select id from plans")).rows).toEqual([]);
  });

  it("lets a collaborator's own p_default overwrite the owner's plan", async () => {
    await db.exec(`reset role; update plans set collaborator_ids='{${B}}' where id='p_default'`);
    await asUser(db, B, `select update_plan_data('p_default','B plan','{"from":"b"}'::jsonb)`);
    const { rows } = await asUser(db, A, "select name from plans where id='p_default'");
    expect(rows).toEqual([{ name: "B plan" }]);
  });
});

describe("browser store: id collisions with a friend's p_default", () => {
  const initial = usePlanStore.getInitialState();
  const mine = () => usePlanStore.getState().plans["p_default"];
  const friends = (updated: number): Plan => ({
    ...initial.plans["p_default"], name: "Friend's plan", home: "Rome", ownerId: A, updated,
  });
  beforeEach(() => {
    usePlanStore.setState(initial, true);
    usePlanStore.getState().setOnboardingDefaults("Prague", DEFAULT_SEMESTER, true, "USD");
    usePlanStore.getState().addStop(mine().slots![0].id, "vienna");
  });

  it("Add to Compare replaces your own plan with the friend's, read-only", () => {
    usePlanStore.getState().addSharedPlan(friends(1));
    expect(mine()).toMatchObject({ name: "Friend's plan", readOnly: true, placements: {} });
    expect(usePlanStore.getState().activeId).toBe("p_default");
  });

  it("joining a newer friend's plan wipes your own", () => {
    usePlanStore.getState().mergeRemote([friends(Date.now() + 60_000)]);
    expect(mine()).toMatchObject({ name: "Friend's plan", placements: {} });
  });

  it("joining an older friend's plan queues YOUR plan for upload under their id", () => {
    expect(usePlanStore.getState().mergeRemote([friends(1)])).toContain("p_default");
    expect(mine().name).toBe("My semester plan");
  });
});

describe("browser store: second device", () => {
  it("fills the leftover blank plan and keeps it open instead of the real one", () => {
    const initial = usePlanStore.getInitialState();
    usePlanStore.setState(initial, true);
    const real: Plan = { ...initial.plans["p_default"], id: "p_real", name: "Real", home: "Prague", semester: DEFAULT_SEMESTER, ownerId: B, updated: 5 };
    expect(usePlanStore.getState().mergeRemote([real])).toEqual(["p_default"]); // blank plan offered for upload
    usePlanStore.getState().setOnboardingDefaults("Prague", DEFAULT_SEMESTER, true, "USD");
    const s = usePlanStore.getState();
    expect(s.activeId).toBe("p_default");
    expect(Object.keys(s.plans)).toHaveLength(2);
    expect(s.plans["p_default"].home).toBe("Prague"); // now looks like a real, empty, duplicate plan
  });
});
```

The three database tests describe the server's rules, which stay the same. Keep those as they are and add tests that the app no longer triggers them.

**Also cover**
1. New account: finish setup → the plan has a non-`p_default` id, is uploaded, and gets an `ownerId`.
2. Existing browser with a filled-in, unsaved `p_default`: renamed and uploaded with its trips, dates, name, budget, and its place as the open and compared plan.
3. The legitimate `p_default` owner: same id, no duplicate.
4. Second device: opens the real plan, no blank extra, nothing new uploaded.
5. Join and Compare with a friend's `p_default`: both plans survive, and the friend's server copy is unchanged.
6. One refused plan doesn't block another.
7. `23505` when the row is already yours: adopted, not duplicated.
8. One edit causes one save. Two plans edited within 600 ms both save.
9. Offline edit, reconnect: saved, and "All changes saved" appears.

`AuthSync` is a component, so pull the decision logic into plain functions you can test. Playwright isn't in the repo.

**Commands**
```
npx tsc --noEmit
npx eslint --ignore-pattern '.claude/**'
npx vitest run --exclude '.claude/**'
npm run build
```
Baseline: 468 of 470 tests pass without the file above. The 2 failures are in `launch-check.test.ts`, assume an earlier date, and aren't part of this.

**Warning:** `.env.local` normally points at the **live** Supabase project, so `npm run dev` reads and writes real data. Don't create test plans or accounts there without asking Parker.

---

## 6. Setting up and releasing

**Start from a fresh copy.** When last checked, Parker's `~/trip-planner-v2` folder was at least 28 commits behind GitHub, with uncommitted changes to about 20 files, including `AuthSync.tsx`. Don't pull, reset, stash or commit in it without asking him.

```
git clone https://github.com/pelewis0711/trip-planner-v2.git ~/wherenext-first-plan-fix
cd ~/wherenext-first-plan-fix
npm ci
git checkout -b fix/first-plan-sync
```
`.env.local` isn't in GitHub. Copy it from the old folder only if you need to run the app.

**Release**
1. Open a pull request and wait for Parker's go-ahead. Merging makes it live.
2. After it's live, count again (read-only). `setup_but_no_plan` was 5:
   ```sql
   select (select count(*) from public.user_settings) finished_setup,
          (select count(distinct user_id) from public.plans) accounts_with_a_plan,
          (select count(*) from public.user_settings s
             where not exists (select 1 from public.plans p where p.user_id = s.id)) setup_but_no_plan;
   ```
3. It drops only as those students **reopen the site in the same browser**. Their plans exist nowhere else, so ones from cleared browsers can't be recovered. Don't create plans for them in the database.
4. Installed phone apps may need closing and reopening to get the new version.

**Parker's checks**
1. Sign in as usual: trips, total and plan name are unchanged, and there's no new blank plan.
2. Account menu says "All changes saved" within a few seconds of an edit.
3. Sign in from a private window: your real plan opens.
4. With a second school account: finish setup, add a trip, then sign in from another browser. The trip is there.
5. Share a plan with that account using "Edit together". Both people's own plans survive.

Finish by adding a short phase entry to `CLAUDE.md` and removing the "Found, not changed" note under Phase 32.

---

## 7. Related, not part of this fix

Ask Parker before touching these.

- **Shared computers [Read].** Signing out leaves plans in the browser. An unsaved plan is then uploaded to whichever account signs in next. Fixing 3.1 makes this more likely to succeed, so raise it with him early.
- **Two settings don't sync [Read].** `useLivePrices` and `defaultTravelers` are missing from both save payloads, so a plan's total can differ on another device. Small fix in `planToInsertRow` and `syncPlansUp`.
- **Redirect check [Read].** `safeNext` accepts `/.//evil.com` (recorded under Phase 30 in `CLAUDE.md`).
