import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";
import { downloadPlanJson, parsePlanFile } from "@/lib/planIO";
import { useAuthStore } from "@/lib/store/auth";
import { migratePersistedPlans, usePlanStore, type Plan } from "@/lib/store/plan";
import { createPlanSync } from "../planSync";
import { enableCollabShare, enableViewShare, getSharedPlan, isEditLink, joinPlanAsCollaborator, rowToPlan, type PlanRow } from "../sharing";

// What a shared plan and an exported file include, run through the app's real
// code against the real migrations, as each kind of person who can open a plan.

const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const OWNER = id(1);
const COLLAB = id(2);
const STRANGER = id(3);
const CHAT = "00000000-0000-0000-0000-0000000000c1";
const MIGRATION = "supabase/migrations/20261228070000_shared_plan_contents.sql";
const DATA = '{"home":"Prague","placements":{},"slots":[],"updated":5,"created":1}';

let db: PGlite;
beforeAll(async () => void (db = await socialDatabase()), 60000);
afterAll(async () => void (await db?.close()));

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const admin = (sql: string) => db.exec(`reset role; ${sql}`);

/** Runs SQL as a signed-in user, or signed out for null. */
async function as(user: string | null, sql: string) {
  if (user) return (await asUser(db, user, sql)).rows as Record<string, unknown>[];
  await db.exec("reset role; select set_config('request.jwt.claim.sub','',false); set role anon");
  return (await db.query(sql)).rows as Record<string, unknown>[];
}

/** The supabase-js calls the plan code makes, as `user`. */
function client(user: string | null): SupabaseClient {
  useAuthStore.setState({ user: user ? ({ id: user } as User) : null });
  const lit = (v: unknown) =>
    Array.isArray(v) ? `'{${v.join(",")}}'` : `'${(typeof v === "string" ? v : JSON.stringify(v)).replaceAll("'", "''")}'`;
  let turn: Promise<unknown> = Promise.resolve();
  const run = (sql: string, scalar?: string) => {
    const job = turn.then(() =>
      as(user, sql).then(
        // a function answering a single value comes back as just that value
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
        eq: (c: string, v: string) => run(`select * from ${t} where ${c}=${lit(v)}`),
        contains: (c: string, v: string[]) => run(`select * from ${t} where ${c} @> ${lit(v)}`),
      }),
    }),
    rpc: (fn: string, args: Record<string, unknown>) =>
      run(`select * from ${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(",")})`, fn),
  } as unknown as SupabaseClient;
}

beforeEach(async () => {
  usePlanStore.setState(initial, true);
  useAuthStore.setState({ user: null });
  await admin(`
    delete from auth.users;
    insert into auth.users(id,email) values
      ('${OWNER}','owner@illinois.edu'),('${COLLAB}','collab@illinois.edu'),('${STRANGER}','stranger@illinois.edu');
    insert into plans(id,user_id,name,data,collaborator_ids,share_view_token,share_collab_token,last_edited_by,last_edited_at)
      values('p1','${OWNER}','Spring','${DATA}','{${COLLAB}}','view1','edit1','${COLLAB}',now()),
            ('p2','${OWNER}','Summer','${DATA}','{}',null,null,null,null);
  `);
});

/** The filled-in columns of a reply. */
const filled = (row: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null && !(Array.isArray(v) && !v.length)));

const showCory = `
  insert into public_profiles(id,username,display_name,adult_confirmed_at) values('${COLLAB}','collab1','Cory Collab',now());
  insert into social_settings(id,discoverable) values('${COLLAB}',true);`;

/** The page shows the editor's name when it may, and "a friend" when not. */
async function editorOnThePage() {
  const shown = async (me: string | null) => (await getSharedPlan(client(me), "view1"))?.lastEditedBy;
  for (const me of [STRANGER, OWNER, null]) expect(await shown(me)).toBe("a friend");
  expect(await shown(COLLAB)).toBe("You");
  await admin(showCory);
  for (const me of [STRANGER, OWNER]) expect(await shown(me)).toBe("Cory Collab");
  expect(await shown(null)).toBe("a friend");
}

const people: [string, string | null][] = [
  ["owner", OWNER],
  ["collaborator", COLLAB],
  ["stranger", STRANGER],
  ["signed-out visitor", null],
];

describe("opening a link", () => {
  it.each(people)("the reply holds what the page shows: %s", async (_, me) => {
    const base = { id: "p1", ...(me && { user_id: OWNER }), name: "Spring", data: JSON.parse(DATA) };
    const [view] = await as(me, "select * from get_shared_plan('view1')");
    const [edit] = await as(me, "select * from get_shared_plan('edit1')");
    // the date and, for the collaborator, their own id as last editor
    const edited = { last_edited_at: expect.any(Date), ...(me === COLLAB && { last_edited_by: COLLAB }) };
    expect(filled(view)).toEqual({ ...base, ...edited });
    expect(filled(edit)).toEqual({ ...base, ...edited });
  });

  it("keeps the same columns, so every version of the app can read the reply", async () => {
    const [reply] = await as(null, "select * from get_shared_plan('view1')");
    await db.exec("reset role");
    const table = (await db.query("select * from plans limit 1")).fields.map((f) => f.name);
    expect(Object.keys(reply)).toEqual(table);
    expect(reply.collaborator_ids).toEqual([]);
  });

  it("says who edited last by id only for the owner and the viewer", async () => {
    const editor = async (me: string | null) => (await as(me, "select last_edited_by from get_shared_plan('view1')"))[0].last_edited_by;
    await admin(showCory);
    expect(await editor(STRANGER)).toBeNull();
    expect(await editor(OWNER)).toBeNull();
    expect(await editor(COLLAB)).toBe(COLLAB);
    await admin(`update plans set last_edited_by=user_id where id='p1'`);
    for (const [, me] of people) expect(await editor(me)).toBe(me && OWNER);
  });

  it("looks up the last editor's name under the profile privacy rule", async () => {
    const name = async (me: string | null, link = "view1") => (await as(me, `select get_shared_plan_editor_name('${link}') as v`))[0].v;
    expect(await name(STRANGER)).toBeNull();
    await admin(showCory);
    for (const link of ["view1", "edit1"]) expect(await name(STRANGER, link)).toBe("Cory Collab");
    expect(await name(STRANGER, "nope")).toBeNull();
    await expect(name(null)).rejects.toThrow(/permission denied/);
    await admin("update social_settings set discoverable=false");
    expect(await name(STRANGER)).toBeNull();
  });

  it.each(people)("an unknown or empty link finds nothing: %s", async (_, me) => {
    for (const t of ["'nope'", "''", "null", "'p1'"]) expect(await as(me, `select * from get_shared_plan(${t})`)).toEqual([]);
  });

  it("can be run twice, and everyone can still open a link", async () => {
    await admin(readFileSync(MIGRATION, "utf8"));
    for (const [, me] of people) expect(await as(me, "select id from get_shared_plan('view1')")).toEqual([{ id: "p1" }]);
  });
});

it("shows who edited last", editorOnThePage);

describe("joining, Compare and the owner's own links", () => {
  it("a view link opens the plan; the edit link joins it", async () => {
    const c = client(STRANGER);
    const seen = await getSharedPlan(c, "view1");
    expect(seen).toMatchObject({ id: "p1", name: "Spring", home: "Prague", ownerId: OWNER, lastEditedBy: "a friend" });
    for (const t of ["view1", seen!.shareCollabToken ?? "", seen!.id]) expect(await joinPlanAsCollaborator(c, t)).toBeNull();
    expect(await as(STRANGER, "select id from plans")).toEqual([]);

    // what decides whether the page offers "Edit together"
    expect(await isEditLink(c, "view1", seen!)).toBe(false);
    expect(await isEditLink(c, "edit1", (await getSharedPlan(c, "edit1"))!)).toBe(true);
    expect(await joinPlanAsCollaborator(c, "edit1")).toMatchObject({ id: "p1", collaboratorIds: [COLLAB, STRANGER] });
    expect(await as(STRANGER, "select id from plans")).toEqual([{ id: "p1" }]);
  });

  it("a signed-out visitor can open an edit link but has to sign in to join", async () => {
    const c = client(null);
    expect(await isEditLink(c, "edit1", (await getSharedPlan(c, "edit1"))!)).toBe(true);
    await expect(as(null, "select * from join_plan_as_collaborator('edit1')")).rejects.toThrow(/Sign in first/);
  });

  it("the owner keeps their links after opening or joining through one", async () => {
    const c = client(OWNER);
    await createPlanSync(c).load(OWNER);
    const links = { shareViewToken: "view1", shareCollabToken: "edit1", collaboratorIds: [COLLAB] };
    expect(store().plans.p1).toMatchObject(links);
    store().addSharedPlan((await getSharedPlan(c, "view1"))!);
    expect(store().plans.p1).toMatchObject(links);
    store().mergeRemote([(await joinPlanAsCollaborator(c, "edit1"))!]);
    expect(store().plans.p1).toMatchObject(links);
    expect(await enableViewShare(c, "p1")).toMatchObject(links);
    expect(await enableCollabShare(c, "p1")).toMatchObject(links);
  });

  it("the owner's links show even if they opened one before their plans loaded", async () => {
    const c = client(OWNER);
    store().addSharedPlan((await getSharedPlan(c, "view1"))!);
    await createPlanSync(c).load(OWNER);
    expect(store().plans.p1).toMatchObject({ shareViewToken: "view1", shareCollabToken: "edit1" });
    expect(store().plans.p1.readOnly).toBeUndefined();
  });

  it("a collaborator can still send a trip card with the view link", async () => {
    await createPlanSync(client(COLLAB)).load(COLLAB);
    expect(store().plans.p1.shareViewToken).toBe("view1");
  });

  it("a plan added while signed out is still there, view only, after signing in", async () => {
    store().addSharedPlan((await getSharedPlan(client(null), "view1"))!);
    expect(store().plans.p1).toMatchObject({ name: "Spring", readOnly: true, lastEditedBy: "a friend" });
    await createPlanSync(client(STRANGER)).load(STRANGER);
    expect(store().plans.p1).toMatchObject({ name: "Spring", readOnly: true });
    expect(store().pendingSyncIds).toEqual([]);
    store().switchPlan("p1");
    expect(store().activeId).not.toBe("p1");
  });

  it("your own plan added while signed out becomes yours again after signing in", async () => {
    store().addSharedPlan((await getSharedPlan(client(null), "view1"))!);
    await createPlanSync(client(OWNER)).load(OWNER);
    expect(store().plans.p1).toMatchObject({ ownerId: OWNER, shareViewToken: "view1", shareCollabToken: "edit1" });
    expect(store().plans.p1.readOnly).toBeUndefined();
  });

  it.each(people.slice(2))("adding a plan to Compare again brings its latest version: %s", async (_, me) => {
    const c = client(me);
    store().addSharedPlan((await getSharedPlan(c, "view1"))!);
    await admin(`update plans set name='Spring v2' where id='p1'`);
    store().addSharedPlan((await getSharedPlan(c, "view1"))!);
    expect(store().plans.p1).toMatchObject({ name: "Spring v2", readOnly: true });
  });

  it("a trip card opens from the chat for the friend it was sent to", async () => {
    await admin(`
      insert into friendships(user_low,user_high,requested_by,status,accepted_at) values('${COLLAB}','${STRANGER}','${COLLAB}','accepted',now());
      insert into conversations(id,kind,dm_low,dm_high) values('${CHAT}','dm','${COLLAB}','${STRANGER}');
      insert into conversation_members(conversation_id,user_id,accepted) values('${CHAT}','${COLLAB}',true),('${CHAT}','${STRANGER}',true);`);
    const send = (link: string) =>
      as(COLLAB, `select send_message('${CHAT}','trip_card','','{"share_token":"${link}","slot_id":"s1","title":"Rome"}','${COLLAB}')`);
    await send("view1");
    await expect(send("edit1")).rejects.toThrow(/WN_INVALID_TRIP_CARD/);
    const [{ payload }] = await as(STRANGER, `select payload from messages where conversation_id='${CHAT}' and kind='trip_card'`);
    const link = (payload as { share_token: string }).share_token;
    expect(await getSharedPlan(client(STRANGER), link)).toMatchObject({ id: "p1", name: "Spring" });
  });

  it("a plan kept in Compare is just the plan", () => {
    store().addSharedPlan({ ...plan(), shareViewToken: "view1", shareCollabToken: "edit1", collaboratorIds: [COLLAB] });
    expect(store().plans.p1).toMatchObject({ name: "Spring", ownerId: OWNER, readOnly: true, lastEditedBy: "a friend" });
    expectJustThePlan(store().plans.p1);
  });
});

describe("before the migration has been run", () => {
  beforeAll(async () => {
    const [earlier] = readFileSync("supabase/migrations/0002_sharing.sql", "utf8").match(/create or replace function public\.get_shared_plan[\s\S]*?\$\$;/)!;
    await admin(`drop function is_edit_link(text); drop function get_shared_plan_editor_name(text); ${earlier}`);
  });
  afterAll(async () => void (await admin(readFileSync(MIGRATION, "utf8"))));

  it("shows who edited last", editorOnThePage);

  it.each(people)("links open, join and go to Compare: %s", async (_, me) => {
    const c = client(me);
    const view = (await getSharedPlan(c, "view1"))!;
    expect(view).toMatchObject({ id: "p1", name: "Spring", ownerId: OWNER });
    expect(await isEditLink(c, "view1", view)).toBe(false);
    expect(await isEditLink(c, "edit1", (await getSharedPlan(c, "edit1"))!)).toBe(true);
    store().addSharedPlan(view);
    expect(store().plans.p1).toMatchObject({ name: "Spring", readOnly: true });
    expectJustThePlan(store().plans.p1);
    if (me) expect(await joinPlanAsCollaborator(c, "edit1")).toMatchObject({ id: "p1" });
  });
});

const plan = (extra: Partial<Plan> = {}): Plan => ({
  id: "p1", name: "Spring", home: "Prague", bag: "cabin", budget: 900, placements: {}, slots: [], created: 1, updated: 5,
  ownerId: OWNER, lastEditedBy: "a friend", lastEditedAt: 7, ...extra,
});
const links = { shareViewToken: "view1", shareCollabToken: "edit1", collaboratorIds: [COLLAB] };
function expectJustThePlan(p: unknown) {
  const text = JSON.stringify(p);
  for (const s of ["view1", "edit1", COLLAB]) expect(text).not.toContain(s);
}

describe("a plan loaded from the account", () => {
  const row = (data: object) =>
    ({ id: "p1", user_id: OWNER, name: "Spring", data: { ...JSON.parse(DATA), ...data }, share_view_token: null,
      share_collab_token: null, collaborator_ids: [], last_edited_by: null, last_edited_at: null }) as unknown as PlanRow;

  it("keeps its own id and name", () => {
    const p = rowToPlan(row({ id: "p2", name: "Other", readOnly: true, ownerId: STRANGER }), new Map());
    expect(p).toMatchObject({ id: "p1", name: "Spring", ownerId: OWNER, home: "Prague" });
    expect(p.readOnly).toBeUndefined();
  });

  it("lands under its own id, next to the owner's other plans", async () => {
    await as(COLLAB, `select id from update_plan_data('p1','Spring','${JSON.stringify({ ...JSON.parse(DATA), id: "p2", updated: 99 })}')`);
    await createPlanSync(client(OWNER)).load(OWNER);
    expect(store().plans.p1).toMatchObject({ id: "p1", name: "Spring" });
    expect(store().plans.p2).toMatchObject({ id: "p2", name: "Summer" });
  });
});

describe("plan files", () => {
  async function exported(p: Plan): Promise<string> {
    let blob: Blob | undefined;
    const a = { click() {}, remove() {} };
    vi.stubGlobal("document", { createElement: () => a, body: { appendChild() {} } });
    const make = vi.spyOn(URL, "createObjectURL").mockImplementation((b) => ((blob = b as Blob), "blob:x"));
    const drop = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    try {
      downloadPlanJson(p);
      return await blob!.text();
    } finally {
      make.mockRestore();
      drop.mockRestore();
      vi.unstubAllGlobals();
    }
  }

  it("hold the plan", async () => {
    const text = await exported(plan(links));
    expectJustThePlan(text);
    expect(text).not.toContain(OWNER);
    const file = JSON.parse(text);
    expect(file).toMatchObject({ kind: "study-abroad-plan", version: 2 });
    expect(file.plan).toEqual({
      id: "p1", name: "Spring", home: "Prague", bag: "cabin", budget: 900, placements: {}, slots: [], created: 1, updated: 5,
    });
    expect(parsePlanFile(text)).toEqual([{ name: "Spring", home: "Prague", bag: "cabin", budget: 900, placements: {} }]);
  });

  it("from an earlier version import as a fresh plan of your own", () => {
    store().importPlans(parsePlanFile(JSON.stringify({ kind: "study-abroad-plan", version: 2, plan: plan({ ...links, readOnly: true }) })));
    const imported = Object.values(store().plans).find((p) => p.name === "Spring (imported)")!;
    expect(imported.id).not.toBe("p1");
    expect(imported.home).toBe("Prague");
    expect(imported.ownerId).toBeUndefined();
    expect(imported.readOnly).toBeUndefined();
    expectJustThePlan(imported);
  });
});

describe("plans already saved in a browser", () => {
  const plans = () => ({ mine: plan({ id: "mine", ...links }), theirs: plan({ id: "theirs", readOnly: true, ...links }) });

  it("tidies Compare copies for every account, and leaves editable plans alone", () => {
    const state = migratePersistedPlans({ plans: plans(), activeId: "mine", otherAccounts: { [STRANGER]: { plans: plans(), activeId: "mine" } } }, 5);
    for (const saved of [state.plans, state.otherAccounts[STRANGER].plans]) {
      expect(saved.mine).toEqual(plans().mine);
      expect(saved.theirs).toMatchObject({ name: "Spring", home: "Prague", budget: 900, ownerId: OWNER, readOnly: true });
      expectJustThePlan(saved.theirs);
    }
  });
});
