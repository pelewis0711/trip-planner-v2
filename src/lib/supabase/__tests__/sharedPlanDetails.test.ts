import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";
import { mergeServerCopy, planContent } from "@/lib/planMerge";
import { blendedTotals } from "@/lib/calc/costs";
import { makeCtx } from "@/lib/calc/context";
import { planGrandTotals } from "@/lib/planTotals";
import { useAuthStore } from "@/lib/store/auth";
import { usePlanStore, type Plan } from "@/lib/store/plan";
import { createPlanSync } from "../planSync";
import { getSharedPlan, joinPlanAsCollaborator } from "../sharing";

// The plan details each kind of person gets, through the app's real code on the
// real migrations.

const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const [OWNER, COLLAB, STRANGER] = [id(1), id(2), id(3)];
const MIGRATION = "supabase/migrations/20261228200000_shared_plan_details.sql";
const EARLIER = "supabase/migrations/20261228070000_shared_plan_contents.sql";

const stop = { tripId: "rome", nights: 3, act: [], sig: [true], l: 1, fd: 1 };
const estimates = { w1: { stops: [stop], travelers: 2 }, w2: { stops: [{ ...stop, nights: 2 }] }, w3: { stops: [] } };
const FULL = {
  home: "Prague", bag: "cabin", budget: 876, created: 1, updated: 5, slots: [], defaultTravelers: 1, useLivePrices: true,
  placements: { ...estimates, w1: { ...estimates.w1, actual: { tr: 543, lo: null, fo: 0 } }, w3: { stops: [], actual: {} } },
};
const VIEW = { ...FULL, budget: null, placements: estimates };

let db: PGlite;
beforeAll(async () => void (db = await socialDatabase()), 60000);
afterAll(async () => void (await db?.close()));
const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const admin = (sql: string) => db.exec(`reset role; ${sql}`);
const q = (v: unknown) => `'${(typeof v === "string" ? v : JSON.stringify(v)).replaceAll("'", "''")}'`;

async function as(user: string | null, sql: string) {
  if (user) return (await asUser(db, user, sql)).rows as Record<string, unknown>[];
  await db.exec("reset role; select set_config('request.jwt.claim.sub','',false); set role anon");
  return (await db.query(sql)).rows as Record<string, unknown>[];
}
function client(user: string | null): SupabaseClient {
  useAuthStore.setState({ user: user ? ({ id: user } as User) : null });
  let turn: Promise<unknown> = Promise.resolve();
  const run = (sql: string, scalar?: string) => {
    const job = turn.then(() =>
      as(user, sql).then(
        (rows) => ({ data: scalar && rows.length === 1 && scalar in rows[0] ? rows[0][scalar] : rows, error: null }),
        (e) => ({ data: null, error: { code: e.code, message: String(e) } })
      )
    );
    turn = job;
    return job;
  };
  return {
    from: (t: string) => ({
      select: () => ({
        eq: (c: string, v: string) => run(`select * from ${t} where ${c}=${q(v)}`),
        contains: (c: string, v: string[]) => run(`select * from ${t} where ${c} @> '{${v.join(",")}}'`),
      }),
    }),
    rpc: (fn: string, args: Record<string, unknown>) =>
      run(`select * from ${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${Array.isArray(v) ? `'{${v.join(",")}}'` : q(v)}`).join(",")})`, fn),
  } as unknown as SupabaseClient;
}
const row = async () => {
  await db.exec("reset role");
  return (await db.query<{ data: unknown }>("select data from plans where id='p1'")).rows[0].data;
};
const reply = async (me: string | null, link: string) => (await as(me, `select data from get_shared_plan('${link}')`))[0].data;

beforeEach(async () => {
  usePlanStore.setState(initial, true);
  await admin(`
    delete from auth.users;
    insert into auth.users(id,email) values
      ('${OWNER}','owner@illinois.edu'),('${COLLAB}','collab@illinois.edu'),('${STRANGER}','stranger@illinois.edu');
    insert into plans(id,user_id,name,data,collaborator_ids,share_view_token,share_collab_token)
      values('p1','${OWNER}','Spring',${q(FULL)},'{${COLLAB}}','view1','edit1');
  `);
});

describe("what a link opens", () => {
  it.each(["view1", "edit1"])("%s: visitors get the trips and estimates", async (link) => {
    for (const me of [STRANGER, null]) expect(await reply(me, link)).toEqual(VIEW);
  });
  it.each(["view1", "edit1"])("%s: the owner and collaborators get the plan as it is", async (link) => {
    for (const me of [OWNER, COLLAB]) expect(await reply(me, link)).toEqual(FULL);
  });

  it("copes with unusual plans", async () => {
    for (const [data, seen] of [
      [{}, {}],
      [{ budget: 5, placements: null }, { budget: null, placements: null }],
      [{ placements: {} }, { placements: {} }],
      [{ placements: { w1: null, w2: { actual: { tr: 1 } } } }, { placements: { w1: null, w2: {} } }],
      [[1], {}],
    ]) {
      await admin(`update plans set data=${q(data)}`);
      expect(await reply(null, "view1")).toEqual(seen);
    }
  });

  it("can be run twice, keeps the columns, and is_edit_link and the editor's name still answer", async () => {
    await admin(readFileSync(MIGRATION, "utf8"));
    const [r] = await as(null, "select * from get_shared_plan('view1')");
    await db.exec("reset role");
    expect(Object.keys(r)).toEqual((await db.query("select * from plans limit 1")).fields.map((f) => f.name));
    expect(r).toMatchObject({ id: "p1", user_id: null, share_view_token: null, share_collab_token: null, collaborator_ids: [] });
    expect(await as(null, "select is_edit_link('edit1') as v")).toEqual([{ v: true }]);
    expect(await as(STRANGER, "select get_shared_plan_editor_name('view1') as v")).toEqual([{ v: null }]);
  });
});

function inTheApp() {
  const content = (p: Plan) => ({ budget: p.budget, placements: p.placements });
  const full = { budget: FULL.budget, placements: FULL.placements };
  const view = { budget: null, placements: estimates };

  it("Compare holds trips and estimates, whoever adds the plan", async () => {
    for (const me of [STRANGER, null, OWNER, COLLAB]) {
      usePlanStore.setState(initial, true);
      store().addSharedPlan((await getSharedPlan(client(me), "view1"))!);
      const p = store().plans.p1;
      expect(content(p)).toEqual(view);
      expect(p.readOnly).toBe(true);
      const { est, blend, booked } = blendedTotals(p.placements, makeCtx(p.home, p.bag), 1);
      expect(booked).toBe(0);
      expect(blend).toBe(est);
      expect(planGrandTotals(p).total).toBeCloseTo(est);
      expect(est).toBeGreaterThan(0);
    }
  });

  it.each([["the owner", OWNER], ["a collaborator", COLLAB]])("%s: opening a link and pressing Compare leaves the real plan whole", async (_, me) => {
    const c = client(me);
    // before their plans have loaded, signed out or in, and after
    store().addSharedPlan((await getSharedPlan(client(null), "view1"))!);
    store().addSharedPlan((await getSharedPlan(client(me), "view1"))!);
    await createPlanSync(c).load(me);
    expect(content(store().plans.p1)).toEqual(full);
    expect(store().plans.p1.readOnly).toBeUndefined();
    store().addSharedPlan((await getSharedPlan(client(null), "view1"))!);
    expect(content(store().plans.p1)).toEqual(full);
    await createPlanSync(client(me)).save();
    expect(await row()).toEqual(FULL);
  });

  it("joining after Compare brings the whole plan, and saving keeps it", async () => {
    const c = client(STRANGER);
    await createPlanSync(c).load(STRANGER);
    store().addSharedPlan((await getSharedPlan(c, "edit1"))!);
    expect(content(store().plans.p1)).toEqual(view);
    await createPlanSync(c).save();
    expect(await row()).toEqual(FULL);
    store().mergeRemote([(await joinPlanAsCollaborator(c, "edit1"))!]);
    expect(content(store().plans.p1)).toEqual(full);
    store().renamePlan("p1", "Renamed");
    await createPlanSync(c).save();
    expect(await row()).toMatchObject(full);
    await createPlanSync(client(OWNER)).load(OWNER);
    expect(content(store().plans.p1)).toEqual(full);
  });
}

describe("in the app", inTheApp);

describe("in the app before the migration has been run", () => {
  beforeAll(async () => void (await admin(readFileSync(EARLIER, "utf8"))));
  afterAll(async () => void (await admin(readFileSync(MIGRATION, "utf8"))));
  inTheApp();
});

it("a missing budget or paid amount never reads as one that was deleted", async () => {
  // the collaborator has the whole plan, then opens the link signed out
  await createPlanSync(client(COLLAB)).load(COLLAB);
  const whole = planContent(store().plans.p1);
  store().addSharedPlan((await getSharedPlan(client(null), "view1"))!);
  expect(planContent(store().plans.p1)).toEqual(whole);
  // someone else saves; the two-person merge keeps both amounts
  await admin(`update plans set name='Theirs', last_edited_at=now() where id='p1'`);
  const theirs = (await getSharedPlan(client(OWNER), "view1"))!;
  const { plan, notices } = mergeServerCopy(store().plans.p1, theirs, store().knownCopies.p1, false);
  expect(plan).toMatchObject({ name: "Theirs", budget: 876, placements: FULL.placements });
  expect(notices).toEqual([]);
});
