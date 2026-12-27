import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";
import { usePlanStore, type Plan } from "@/lib/store/plan";
import { createPlanSync } from "@/lib/supabase/planSync";
import { DEFAULT_SEMESTER } from "@/lib/calc/semester";

// Every browser's first plan used to carry the same id, `p_default`, and
// plans.id is unique across ALL accounts -- so only one student's first plan
// could ever be saved. These run the app's real sync code against the real
// migrations.

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const row = (user: string, id: string, name: string) =>
  `insert into plans(id,user_id,name,data) values('${id}','${user}','${name}','{}')`;
const q = (v: unknown) => `'${(typeof v === "string" ? v : JSON.stringify(v)).replaceAll("'", "''")}'`;

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const plans = () => Object.values(store().plans);
const active = () => store().plans[store().activeId];
const reset = () => usePlanStore.setState(initial, true);
const setUp = () => store().setOnboardingDefaults("Prague", DEFAULT_SEMESTER, true, "USD");
const addTrip = () => store().addStop(active().slots![0].id, "vienna");
const trips = (p: Plan) => Object.values(p.placements).flatMap((x) => x.stops.map((s) => s.tripId));

/** A browser as it was before the fix: a filled-in first plan still under p_default. */
function oldBrowser() {
  setUp();
  addTrip();
  const p = active();
  usePlanStore.setState({ plans: { p_default: { ...p, id: "p_default", created: 0 } }, activeId: "p_default" });
}

let db: PGlite;
beforeAll(async () => {
  db = await socialDatabase();
}, 30000);
afterAll(async () => void (await db?.close()));
beforeEach(async () => {
  reset();
  await db.exec(`reset role; delete from auth.users; insert into auth.users(id,email) values('${A}','a@illinois.edu'),('${B}','b@illinois.edu')`);
});

/** The few supabase-js calls the sync code makes, run as `user` on the local database. */
function client(user: string) {
  const calls: string[] = [];
  const opts = { offline: false, refuse: "", loseReply: false };
  // one shared connection: a statement must finish before the next sets its user
  let turn: Promise<unknown> = Promise.resolve();
  const run = (kind: string, sql: string, id = "") => {
    calls.push(kind);
    const job = turn.then(async () => {
      if (opts.offline || (opts.refuse && id === opts.refuse)) return { data: null, error: { code: "", message: "Failed to fetch" } };
      try {
        const { rows } = await asUser(db, user, sql);
        if (kind === "insert" && opts.loseReply) {
          opts.loseReply = false;
          return { data: null, error: { code: "", message: "Failed to fetch" } };
        }
        return { data: rows, error: null };
      } catch (e) {
        return { data: null, error: { code: (e as { code: string }).code, message: String(e) } };
      }
    });
    turn = job;
    return job;
  };
  const supabase = {
    from: (table: string) => ({
      select: () => ({
        eq: (col: string, v: string) => run("select", `select * from ${table} where ${col}=${q(v)}`),
        in: (col: string, v: string[]) => run("emails", `select * from ${table} where ${col} in (${v.map(q).join(",") || "null"})`),
        contains: (col: string, v: string[]) => run("select", `select * from ${table} where ${col} @> '{${v.join(",")}}'`),
      }),
      insert: (r: { id: string; user_id: string; name: string; data: unknown; updated_at: string }) => ({
        select: () =>
          run(
            "insert",
            `insert into plans(id,user_id,name,data,updated_at) values(${q(r.id)},${q(r.user_id)},${q(r.name)},${q(r.data)},${q(r.updated_at)}) returning *`,
            r.id
          ),
      }),
      delete: () => ({ in: (_: string, ids: string[]) => run("delete", `delete from plans where id in (${ids.map(q).join(",")})`) }),
    }),
    rpc: (fn: string, a: { p_id: string; p_name: string; p_data: unknown }) =>
      run(fn, `select * from ${fn}(${q(a.p_id)},${q(a.p_name)},${q(a.p_data)}::jsonb)`, a.p_id),
  } as unknown as SupabaseClient;
  const sync = createPlanSync(supabase);
  return { opts, sync, calls, saves: () => calls.filter((c) => c === "insert" || c === "update_plan_data").length };
}

type Row = { id: string; user_id: string; name: string; data: Plan };
async function saved(user?: string): Promise<Row[]> {
  await db.exec("reset role");
  return (await db.query<Row>(`select * from plans ${user ? `where user_id='${user}'` : ""} order by id`)).rows;
}

describe("database rules the app has to live with", () => {
  beforeEach(async () => void (await asUser(db, A, row(A, "p_default", "A plan"))));

  it("refuses the second account's p_default", async () => {
    await expect(asUser(db, B, row(B, "p_default", "B plan"))).rejects.toThrow(/duplicate key.*plans_pkey/);
  });

  it("refuses every other new plan sent in the same request too", async () => {
    await expect(
      asUser(db, B, `insert into plans(id,user_id,name,data) values('p_ok','${B}','Fine','{}'),('p_default','${B}','B plan','{}')`)
    ).rejects.toThrow(/duplicate key/);
    expect((await asUser(db, B, "select id from plans")).rows).toEqual([]);
  });

  it("lets a collaborator overwrite the owner's plan by id", async () => {
    await db.exec(`reset role; update plans set collaborator_ids='{${B}}' where id='p_default'`);
    await asUser(db, B, `select update_plan_data('p_default','B plan','{"from":"b"}'::jsonb)`);
    const { rows } = await asUser(db, A, "select name from plans where id='p_default'");
    expect(rows).toEqual([{ name: "B plan" }]);
  });
});

describe("the first plan reaches the account", () => {
  it("new account: a blank plan isn't uploaded; finishing setup saves it under its own id", async () => {
    await asUser(db, A, row(A, "p_default", "A plan"));
    const b = client(B);
    await b.sync.load(B);
    expect(b.saves()).toBe(0);
    setUp();
    await b.sync.save();
    const [r] = await saved(B);
    expect(r.id).not.toBe("p_default");
    expect(active()).toMatchObject({ id: r.id, ownerId: B, home: "Prague" });
    expect(store().pendingSyncIds).toEqual([]);
  });

  it("a blank plan edited before setup is saved under its own id too", async () => {
    const b = client(B);
    await b.sync.load(B);
    store().setBudget(800);
    await b.sync.save();
    const [r] = await saved(B);
    expect(r.id).not.toBe("p_default");
    expect(active()).toMatchObject({ id: r.id, ownerId: B, budget: 800 });
  });

  it("two students setting up one after the other both get saved", async () => {
    for (const u of [A, B]) {
      reset();
      const c = client(u);
      await c.sync.load(u);
      setUp();
      await c.sync.save();
    }
    expect(await saved()).toHaveLength(2);
  });

  it("rescues a plan stuck from before the fix, with everything in it", async () => {
    await asUser(db, A, row(A, "p_default", "A plan"));
    oldBrowser();
    store().renamePlan("p_default", "Spring!");
    store().setBudget(1234);
    usePlanStore.setState({ compareIds: ["p_default"], pendingSyncIds: ["p_default"] });
    const before = active();
    await client(B).sync.load(B);
    const [r] = await saved(B);
    expect(plans()).toHaveLength(1);
    expect(active()).toMatchObject({ id: r.id, name: "Spring!", budget: 1234, ownerId: B, semester: before.semester, slots: before.slots });
    expect(active().created).toBeGreaterThan(0);
    expect(trips(r.data)).toEqual(["vienna"]);
    expect(store().compareIds).toEqual([r.id]);
    expect(store().pendingSyncIds).toEqual([]);
    expect((await saved(A))[0].name).toBe("A plan");
  });

  it("the account that really owns p_default keeps it, without a copy", async () => {
    oldBrowser();
    const p = active();
    await asUser(db, A, `insert into plans(id,user_id,name,data) values('p_default','${A}','${p.name}',${q(p)})`);
    const a = client(A);
    await a.sync.load(A);
    expect(plans()).toHaveLength(1);
    expect(active()).toMatchObject({ id: "p_default", ownerId: A });
    expect(a.saves()).toBe(0);
    store().setBudget(50);
    await a.sync.save();
    expect((await saved())[0]).toMatchObject({ id: "p_default", data: { budget: 50 } });
  });

  it("that same account's different, never-saved p_default is kept as a second plan", async () => {
    oldBrowser();
    await asUser(db, A, `insert into plans(id,user_id,name,data) values('p_default','${A}','Saved',${q({ ...active(), updated: 5 })})`);
    await client(A).sync.load(A);
    expect((await saved(A)).map((r) => r.name).sort()).toEqual(["My semester plan", "Saved"]);
    expect(active().name).toBe("My semester plan");
  });
});

describe("a second device", () => {
  const older = { id: "p_old", name: "Older", home: "Rome", semester: DEFAULT_SEMESTER, placements: {}, updated: 5 };
  const real = { ...older, id: "p_real", name: "Real", home: "Prague", updated: 9 };
  beforeEach(async () => {
    for (const p of [older, real])
      await asUser(db, B, `insert into plans(id,user_id,name,data) values('${p.id}','${B}','${p.name}',${q(p)})`);
    const friends = { ...real, id: undefined, updated: 99 };
    await asUser(db, A, `insert into plans(id,user_id,name,data) values('p_friend','${A}','Friend',${q(friends)})`);
    await db.exec(`reset role; update plans set collaborator_ids='{${B}}' where id='p_friend'`);
  });

  it("opens your latest real plan, with no blank extra", async () => {
    const b = client(B);
    await b.sync.load(B);
    setUp(); // what checkOnboarding does next
    expect(store().activeId).toBe("p_real");
    expect(Object.keys(store().plans).sort()).toEqual(["p_friend", "p_old", "p_real"]);
    expect(b.saves()).toBe(0);
  });

  it("removes an empty copy filled in by the old version", async () => {
    oldBrowser();
    store().clearAll();
    await client(B).sync.load(B);
    expect(store().activeId).toBe("p_real");
    expect(await saved(B)).toHaveLength(2);
  });

  it.each([
    ["a trip", () => {}],
    ["a budget", () => (store().clearAll(), store().setBudget(900))],
    ["a deleted weekend", () => (store().clearAll(), store().deleteSlot(active().slots![2].id))],
    ["a note", () => (store().clearAll(), store().updateSlotNote(active().slots![2].id, "Exam"))],
  ])("keeps and saves a copy that has %s", async (_, change) => {
    oldBrowser();
    change();
    await client(B).sync.load(B);
    expect(await saved(B)).toHaveLength(3);
  });
});

describe("a friend's plan with the same id", () => {
  const friends = (updated: number): Plan => ({
    ...initial.plans["p_default"], name: "Friend's plan", home: "Rome", ownerId: A, updated,
  });

  it.each([["newer", Date.now() + 1e9], ["older", 1]])("joining a %s one keeps both", async (_, updated) => {
    await asUser(db, A, `insert into plans(id,user_id,name,data) values('p_default','${A}','Friend''s plan',${q(friends(updated))})`);
    await db.exec(`reset role; update plans set collaborator_ids='{${B}}' where id='p_default'`);
    oldBrowser();
    store().mergeRemote([{ ...friends(updated), collaboratorIds: [B] }]);
    expect(trips(active())).toEqual(["vienna"]);
    await client(B).sync.load(B); // the next page load is where the overwrite happened
    expect(store().plans["p_default"].name).toBe("Friend's plan");
    expect(trips(active())).toEqual(["vienna"]);
    expect((await saved(A)).map((r) => r.name)).toEqual(["Friend's plan"]);
    expect((await saved(B)).map((r) => trips(r.data))).toEqual([["vienna"]]);
  });

  it("your setup answers never fill in a friend's plan that isn't set up", () => {
    const blank = { ...friends(1), id: "x", home: "", collaboratorIds: [B] };
    usePlanStore.setState({ plans: { x: blank }, activeId: "x", userId: B });
    setUp();
    expect(store().plans.x).toEqual(blank);
  });

  it("comparing keeps yours open and editable", () => {
    oldBrowser();
    store().addSharedPlan(friends(1));
    expect(trips(active())).toEqual(["vienna"]);
    expect(active().readOnly).toBeUndefined();
    expect(store().plans["p_default"]).toMatchObject({ name: "Friend's plan", readOnly: true });
  });

  it("comparing while signed out never makes the friend's plan the open one", async () => {
    store().addSharedPlan(friends(1));
    expect(active()).toMatchObject({ home: "" });
    expect(active().readOnly).toBeUndefined();
    await client(B).sync.load(B);
    setUp();
    expect(active()).toMatchObject({ home: "Prague" });
    expect(store().plans["p_default"].readOnly).toBe(true);
  });

  it("comparing with a plan you can already edit doesn't make it view-only", () => {
    usePlanStore.setState({ plans: { x: { ...friends(1), id: "x" } }, activeId: "x" });
    store().addSharedPlan({ ...friends(1), id: "x" });
    expect(store().plans.x.readOnly).toBeUndefined();
  });

  it("joining a plan you were only comparing makes it editable", () => {
    store().addSharedPlan({ ...friends(1), id: "x" });
    store().mergeRemote([{ ...friends(1), id: "x" }]);
    expect(store().plans.x.readOnly).toBeUndefined();
  });
});

describe("saving", () => {
  async function signedIn() {
    const b = client(B);
    await b.sync.load(B);
    setUp();
    await b.sync.save();
    b.calls.length = 0;
    return b;
  }

  it("one edit is one save", async () => {
    const b = await signedIn();
    store().setBudget(700);
    await b.sync.save();
    await b.sync.save();
    await b.sync.save();
    expect(b.saves()).toBe(1);
  });

  it("quick edits to two plans both save", async () => {
    const b = await signedIn();
    const first = store().activeId;
    store().newPlan("Second");
    await b.sync.save();
    store().setBudget(2);
    store().renamePlan(first, "First");
    await b.sync.save();
    expect((await saved(B)).map((r) => [r.name, r.data.budget]).sort()).toEqual([["First", null], ["Second", 2]]);
  });

  it("two overlapping saves don't create a plan twice", async () => {
    const b = await signedIn();
    store().newPlan("Second");
    await Promise.all([b.sync.save(), b.sync.save()]);
    expect(b.saves()).toBe(1);
  });

  it("one refused plan doesn't block another", async () => {
    const b = await signedIn();
    const bad = store().newPlan("Bad");
    store().newPlan("Good");
    b.opts.refuse = bad;
    await b.sync.save();
    expect((await saved(B)).map((r) => r.name)).toContain("Good");
    expect(store().pendingSyncIds).toEqual([bad]);
  });

  it("a lost reply is recognised as already saved, not duplicated", async () => {
    const b = await signedIn();
    const id = store().newPlan("Second");
    b.opts.loseReply = true;
    await b.sync.save();
    expect(store().pendingSyncIds).toEqual([id]);
    store().setBudget(3); // edited since
    await b.sync.save();
    expect(await saved(B)).toHaveLength(2);
    expect((await saved(B)).find((r) => r.id === id)!.data.budget).toBe(3);
    expect(store().pendingSyncIds).toEqual([]);
  });

  it("an id taken by someone else is swapped once and saved", async () => {
    const b = await signedIn();
    const id = store().newPlan("Second");
    await asUser(db, A, row(A, id, "Theirs"));
    await b.sync.save();
    expect(active()).toMatchObject({ name: "Second", ownerId: B });
    expect(active().id).not.toBe(id);
    expect((await saved(A))[0].name).toBe("Theirs");
  });

  it("an offline edit saves on reconnect", async () => {
    const b = await signedIn();
    b.opts.offline = true;
    store().setBudget(42);
    await b.sync.save();
    expect(store().pendingSyncIds).toEqual([store().activeId]);
    b.opts.offline = false;
    await b.sync.save();
    expect((await saved(B))[0].data.budget).toBe(42);
    expect(store().pendingSyncIds).toEqual([]);
  });

  it("opening offline, editing, then reconnecting saves the edit", async () => {
    await signedIn();
    usePlanStore.setState({ userId: null, savedUpdated: {} }); // a fresh page load
    const b = client(B);
    b.opts.offline = true;
    expect(await b.sync.load(B)).toBe(false);
    store().setBudget(42);
    b.opts.offline = false;
    expect(await b.sync.load(B)).toBe(true);
    expect((await saved(B))[0].data.budget).toBe(42);
  });

  it("live prices and default travelers reach another device", async () => {
    const b = await signedIn();
    store().setUseLivePrices(true);
    store().setDefaultTravelers(4);
    await b.sync.save();
    reset();
    await client(B).sync.load(B);
    expect(active()).toMatchObject({ useLivePrices: true, defaultTravelers: 4 });
  });

  it("deletes the server copy, and only when asked", async () => {
    const b = await signedIn();
    const id = store().newPlan("Second");
    await b.sync.save();
    store().deletePlan(id);
    b.sync.queueDelete(id);
    await b.sync.save();
    expect(await saved(B)).toHaveLength(1);
  });
});

describe("a shared computer", () => {
  it("keeps an unsaved plan for its owner instead of giving it to the next account", async () => {
    const a = client(A);
    await a.sync.load(A);
    setUp();
    a.opts.offline = true; // never reaches the account
    addTrip();
    await a.sync.save();
    store().setUserId(null);

    const b = client(B);
    await b.sync.load(B);
    expect(plans()).toHaveLength(1);
    expect(active()).toMatchObject({ home: "" });
    expect(store().defaultHome).toBe(""); // B gets asked their own setup questions
    expect(await saved()).toEqual([]);
    setUp();
    await b.sync.save();
    expect(await saved(B)).toHaveLength(1);
    store().setUserId(null);

    a.opts.offline = false;
    await a.sync.load(A);
    expect(trips(active())).toEqual(["vienna"]);
    expect((await saved(A)).map((r) => trips(r.data))).toEqual([["vienna"]]);
    expect(await saved(B)).toHaveLength(1);
  });

  it("recognises another account's plans left from before the fix", async () => {
    oldBrowser();
    const p = active();
    usePlanStore.setState({ plans: { p_default: p, p1: { ...p, id: "p1", ownerId: A } } });
    await client(B).sync.load(B);
    expect(await saved(B)).toEqual([]);
    expect(Object.keys(store().otherAccounts[A].plans).sort()).toEqual(["p1", "p_default"]);
  });

  it("a friend's plan picked for Compare while signed out goes to whoever signs in", async () => {
    await client(A).sync.load(A);
    store().setUserId(null);
    store().addSharedPlan({ ...initial.plans["p_default"], id: "p_friend", ownerId: "x" });
    await client(B).sync.load(B);
    expect(store().plans["p_friend"]?.readOnly).toBe(true);
    expect(store().otherAccounts[A].plans["p_friend"]).toBeUndefined();
  });

  it("deleting an account drops its plans here but not another account's", async () => {
    oldBrowser();
    usePlanStore.setState({ lastUserId: A });
    await client(B).sync.load(B);
    setUp();
    store().forgetAccount();
    expect(plans()).toHaveLength(1);
    expect(active().home).toBe("");
    expect(trips(store().otherAccounts[A].plans["p_default"])).toEqual(["vienna"]);
  });
});
