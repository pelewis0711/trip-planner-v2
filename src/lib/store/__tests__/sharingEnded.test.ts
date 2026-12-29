import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";
import { usePlanStore } from "@/lib/store/plan";
import { createPlanSync } from "@/lib/supabase/planSync";
import { joinPlanAsCollaborator } from "@/lib/supabase/sharing";

// A friend's plan that stops being shared, run through the real saving code on
// the real migrations.

const OWNER = "00000000-0000-0000-0000-000000000001";
const FRIEND = "00000000-0000-0000-0000-000000000002";
const q = (v: unknown) => `'${(typeof v === "string" ? v : JSON.stringify(v)).replaceAll("'", "''")}'`;
const content = (budget: number, updated: number) => ({ home: "Prague", bag: "cabin", budget, placements: {}, slots: [], created: 1, updated });

let db: PGlite;
beforeAll(async () => void (db = await socialDatabase()), 60000);
afterAll(async () => void (await db?.close()));

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const spring = () => store().plans.p1;
const admin = (sql: string) => db.exec(`reset role; ${sql}`);
const rows = async () => {
  await db.exec("reset role");
  return (await db.query<{ id: string; user_id: string; name: string; data: { budget: number } }>("select * from plans order by created_at, id")).rows;
};

type Reply = { data: unknown; error: unknown };
/** The supabase-js calls the saving code makes, as the friend. `reply` can
 * replace what comes back; `session` is what this browser is signed in with. */
function app(user = FRIEND) {
  const hour = () => Math.floor(Date.now() / 1000) + 3600;
  const state = {
    reply: null as null | ((kind: string) => Reply | undefined),
    session: () => ({ access_token: "t1", expires_at: hour(), user: { id: user } }) as object | null,
    calls: [] as string[],
  };
  let turn: Promise<unknown> = Promise.resolve();
  const run = (kind: string, sql: string) => {
    state.calls.push(kind);
    const job = turn.then(async (): Promise<Reply> => {
      const instead = state.reply?.(kind);
      if (instead) return instead;
      try {
        return { data: (await asUser(db, user, sql)).rows, error: null };
      } catch (e) {
        return { data: null, error: { code: (e as { code: string }).code, message: String(e) } };
      }
    });
    turn = job;
    return job;
  };
  const supabase = {
    auth: { getSession: async () => ({ data: { session: state.session() }, error: null }) },
    from: (t: string) => ({
      select: () => ({
        eq: (c: string, v: string) => run(c === "id" ? "read" : "list", `select * from ${t} where ${c}=${q(v)}`),
        contains: (c: string, v: string[]) => run("list", `select * from ${t} where ${c} @> '{${v.join(",")}}'`),
      }),
      insert: (r: Record<string, unknown>) => ({
        select: () => run("insert", `insert into plans(${Object.keys(r).join(",")}) values(${Object.values(r).map(q).join(",")}) returning *`),
      }),
      delete: () => ({ in: (_: string, ids: string[]) => run("delete", `delete from plans where id in (${ids.map(q).join(",")})`) }),
    }),
    rpc: (fn: string, args: Record<string, unknown>) =>
      run(fn, `select * from ${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${Array.isArray(v) ? `'{${v.join(",")}}'` : q(v)}`).join(",")})`),
  } as unknown as SupabaseClient;
  return { state, supabase, sync: createPlanSync(supabase) };
}

const stopSharing = async () => void (await asUser(db, OWNER, "select id from disable_collab_share('p1')"));
const shareAgain = async () =>
  ((await asUser(db, OWNER, "select share_collab_token as t from enable_collab_share('p1')")).rows as { t: string }[])[0].t;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  usePlanStore.setState(initial, true);
  await admin(`
    delete from auth.users;
    insert into auth.users(id,email) values('${OWNER}','owner@illinois.edu'),('${FRIEND}','friend@illinois.edu');
    insert into plans(id,user_id,name,data,collaborator_ids,share_view_token,share_collab_token) values
      ('p1','${OWNER}','Spring',${q(content(100, 5))},'{${FRIEND}}','view1','edit1'),
      ('mine','${FRIEND}','Mine',${q(content(1, 9))},'{}',null,null);`);
});

/** The friend has the plan open and it's up to date. */
async function opened() {
  const a = app();
  await a.sync.load(FRIEND);
  store().switchPlan("p1");
  expect(spring()).toMatchObject({ budget: 100, collaboratorIds: [FRIEND] });
  return a;
}
function expectEnded(budget: number) {
  expect(spring()).toMatchObject({ name: "Spring", budget });
  expect(spring().sharingEnded).toBeDefined();
  for (const k of ["shareViewToken", "shareCollabToken", "collaboratorIds"] as const) expect(spring()[k]).toBeUndefined();
  expect(store().pendingSyncIds).toEqual([]);
}

describe("noticing that a plan is no longer shared", () => {
  it("on the next edit: keeps the edit here, stops saving, and other plans still save", async () => {
    const a = await opened();
    await stopSharing();
    store().setBudget(200);
    await a.sync.save();
    expectEnded(200);
    a.state.calls.length = 0;
    await a.sync.save();
    expect(a.state.calls).toEqual([]);
    store().switchPlan("mine");
    store().setBudget(77);
    await a.sync.save();
    expect((await rows()).map((r) => [r.id, r.data.budget])).toEqual(expect.arrayContaining([["mine", 77], ["p1", 100]]));
    expectEnded(200);
  });

  it.each([
    ["the owner turned the link off", stopSharing],
    ["the owner deleted the plan", () => admin("delete from plans where id='p1'")],
    ["the owner deleted their account", () => admin(`delete from auth.users where id='${OWNER}'`)],
  ])("when the app opens again, with nothing unsaved: %s", async (_, change) => {
    await opened();
    await change();
    await app().sync.load(FRIEND);
    expectEnded(100);
  });

  it("when it happened while offline with an edit waiting", async () => {
    const a = await opened();
    a.state.reply = () => ({ data: null, error: { message: "Failed to fetch" } });
    store().setBudget(300);
    await a.sync.save();
    expect(store().pendingSyncIds).toEqual(["p1"]);
    await stopSharing();
    await app().sync.load(FRIEND);
    expectEnded(300);
    expect((await rows()).find((r) => r.id === "p1")!.data.budget).toBe(100);
  });
});

describe("anything short of a clear answer changes nothing", () => {
  const failed = (message: string) => ({ data: null, error: { message } });
  const soon = () => Math.floor(Date.now() / 1000) + 30;
  let n = 0;
  it.each<[string, (a: ReturnType<typeof app>) => void]>([
    ["offline", (a) => (a.state.reply = () => failed("Failed to fetch"))],
    ["a server error", (a) => (a.state.reply = (k) => (k === "list" ? undefined : failed("500")))],
    ["an unreadable reply", (a) => (a.state.reply = (k) => (k === "list" ? undefined : { data: null, error: null }))],
    ["a reply that isn't a list", (a) => (a.state.reply = (k) => (k === "list" ? undefined : { data: "<html>", error: null }))],
    ["signed out", (a) => (a.state.session = () => null)],
    ["a sign-in about to run out", (a) => (a.state.session = () => ({ access_token: "t1", expires_at: soon(), user: { id: FRIEND } }))],
    ["a sign-in that changed meanwhile", (a) => (a.state.session = () => ({ access_token: `t${n++}`, expires_at: soon() + 9999, user: { id: FRIEND } }))],
    ["someone else signed in", (a) => (a.state.session = () => ({ access_token: "t1", expires_at: soon() + 9999, user: { id: OWNER } }))],
  ])("%s", async (_, trouble) => {
    const a = await opened();
    // the lists come back empty, as they do for a request without a sign-in
    await stopSharing();
    trouble(a);
    store().setBudget(200);
    await a.sync.save();
    await a.sync.load(FRIEND);
    expect(spring()).toMatchObject({ budget: 200, collaboratorIds: [FRIEND] });
    expect(spring().sharingEnded).toBeUndefined();
    expect(store().pendingSyncIds).toContain("p1");
    // and once things work again, the answer is clear
    const b = app();
    await b.sync.save();
    expectEnded(200);
  });

  it("a plan that's still shared stays shared after a failed save", async () => {
    const a = await opened();
    a.state.reply = (k) => (["update_plan_data", "save_plan_if_unchanged"].includes(k) ? failed("500") : undefined);
    store().setBudget(200);
    await a.sync.save();
    expect(spring().sharingEnded).toBeUndefined();
    expect(store().pendingSyncIds).toEqual(["p1"]); // it did fail
    a.state.reply = null;
    await a.sync.save();
    expect((await rows()).find((r) => r.id === "p1")!.data.budget).toBe(200);
    expect(store().pendingSyncIds).toEqual([]);
  });
});

describe("what the student can do next", () => {
  async function ended() {
    const a = await opened();
    usePlanStore.setState({ compareIds: ["p1"] });
    await stopSharing();
    store().setBudget(200);
    await a.sync.save();
    expectEnded(200);
    return a;
  }

  it("keep it: a separate plan of their own, saved to their account", async () => {
    const a = await ended();
    store().keepEndedPlan("p1");
    const own = store().plans[store().activeId];
    expect(own).toMatchObject({ name: "Spring", budget: 200 });
    expect(own.id).not.toBe("p1");
    expect(own.sharingEnded).toBeUndefined();
    expect(spring()).toBeUndefined();
    expect(store().compareIds).toEqual([own.id]);
    await a.sync.save();
    expect((await rows()).map((r) => [r.id, r.user_id, r.data.budget])).toEqual(
      expect.arrayContaining([["p1", OWNER, 100], ["mine", FRIEND, 1], [own.id, FRIEND, 200]])
    );
    await app().sync.load(FRIEND);
    expect(Object.keys(store().plans).sort()).toEqual(["mine", own.id].sort());
  });

  it("remove it: gone from this list only, and never opens a view-only plan instead", async () => {
    const a = await ended();
    store().addSharedPlan({ ...store().plans.mine, id: "view", ownerId: OWNER, updated: Date.now() + 9999 });
    store().deletePlan("p1");
    expect(spring()).toBeUndefined();
    expect(store().activeId).toBe("mine");
    await a.sync.save();
    expect(a.state.calls).not.toContain("delete");
    expect((await rows()).map((r) => r.id).sort()).toEqual(["mine", "p1"]);
  });

  it("join again with nothing unsaved: just the owner's current plan", async () => {
    await opened();
    await stopSharing();
    const a = app();
    await a.sync.load(FRIEND);
    expectEnded(100);
    await admin(`update plans set data=${q(content(500, 6))} where id='p1'`);
    store().mergeRemote([(await joinPlanAsCollaborator(a.supabase, await shareAgain()))!]);
    expect(spring()).toMatchObject({ budget: 500, collaboratorIds: [FRIEND] });
    expect(spring().sharingEnded).toBeUndefined();
    expect(Object.keys(store().plans).sort()).toEqual(["mine", "p1"]);
    await a.sync.save();
    expect((await rows()).find((r) => r.id === "p1")!.data.budget).toBe(500);
  });

  it("join again with something unsaved: the owner's plan, and theirs beside it", async () => {
    const a = await ended();
    store().mergeRemote([(await joinPlanAsCollaborator(a.supabase, await shareAgain()))!]);
    expect(spring()).toMatchObject({ budget: 100, collaboratorIds: [FRIEND] });
    const copy = Object.values(store().plans).find((p) => p.name === "Spring (my copy)")!;
    expect(copy).toMatchObject({ budget: 200 });
    expect(copy.ownerId).toBeUndefined();
    await a.sync.save();
    expect((await rows()).map((r) => [r.name, r.data.budget])).toEqual(
      expect.arrayContaining([["Spring", 100], ["Spring (my copy)", 200], ["Mine", 1]])
    );
    expect(store().pendingSyncIds).toEqual([]);
  });

  it("join again before opening the app: nothing to tell", async () => {
    await opened();
    await stopSharing();
    const a = app();
    await joinPlanAsCollaborator(a.supabase, await shareAgain());
    await a.sync.load(FRIEND);
    expect(spring().sharingEnded).toBeUndefined();
    expect(spring().collaboratorIds).toEqual([FRIEND]);
  });

  it("joining while the app is still checking isn't undone by the older answer", async () => {
    const a = await opened();
    await stopSharing();
    const token = await shareAgain();
    store().setBudget(200);
    a.state.reply = (k) => {
      if (k !== "read") return undefined;
      const p = spring();
      store().patchPlan("p1", { collaboratorIds: [...p.collaboratorIds!] }); // the join's reply landing first
      return { data: [], error: null };
    };
    await a.sync.save();
    expect(token).toBeTruthy();
    expect(spring().sharingEnded).toBeUndefined();
  });
});
