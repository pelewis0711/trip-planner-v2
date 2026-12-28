import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";
import { useAuthStore } from "@/lib/store/auth";
import { migratePersistedPlans, usePlanStore } from "@/lib/store/plan";
import { createPlanSync } from "../planSync";
import { getSharedPlan, joinPlanAsCollaborator } from "../sharing";

// Names on shared plans, run through the app's real code against the real
// migrations, as each kind of person who can open a plan.

const id = (n: number) => `00000000-0000-0000-0000-00000000000${n}`;
const OWNER = id(1);
const COLLAB = id(2);
const COLLAB2 = id(3);
const STRANGER = id(4);
const MIGRATION = "supabase/migrations/20261227150000_shared_plan_names.sql";
const all = [OWNER, COLLAB, COLLAB2, STRANGER];
const idList = `'{${all.join(",")}}'`;

let db: PGlite;
beforeAll(async () => void (db = await socialDatabase()), 30000);
afterAll(async () => void (await db?.close()));

const initial = usePlanStore.getInitialState();
const stored = () => usePlanStore.getState().plans.p1;
const admin = (sql: string) => db.exec(`reset role; ${sql}`);
async function asVisitor(sql: string) {
  await db.exec("reset role; select set_config('request.jwt.claim.sub','',false); set role anon");
  return db.query(sql);
}

beforeEach(async () => {
  usePlanStore.setState(initial, true);
  useAuthStore.setState({ user: null });
  await admin(`
    delete from auth.users;
    insert into auth.users(id,email) values
      ('${OWNER}','owner@illinois.edu'),('${COLLAB}','collab@illinois.edu'),
      ('${COLLAB2}','collab2@illinois.edu'),('${STRANGER}','stranger@illinois.edu');
    insert into public_profiles(id,username,display_name,adult_confirmed_at) values
      ('${OWNER}','owner1','Olive Owner',now()),('${COLLAB}','collab1','Cory Collab',now());
    insert into social_settings(id) values('${OWNER}'),('${COLLAB}');
    insert into plans(id,user_id,name,data,collaborator_ids,share_view_token,share_collab_token,last_edited_by,last_edited_at)
      values('p1','${OWNER}','Spring','{"placements":{},"slots":[],"updated":5,"created":1}','{${COLLAB},${COLLAB2}}','view1','collab1','${COLLAB}',now());
  `);
});

const befriend = (a: string, b: string) =>
  admin(`insert into friendships(user_low,user_high,requested_by,status,accepted_at) values('${a}','${b}','${a}','accepted',now())`);

/** The supabase-js calls the plan code makes, as `user` (null = signed out). */
function client(user: string | null): SupabaseClient {
  useAuthStore.setState({ user: user ? ({ id: user } as User) : null });
  const lit = (v: unknown) =>
    Array.isArray(v) ? `'{${v.join(",")}}'` : `'${(typeof v === "string" ? v : JSON.stringify(v)).replaceAll("'", "''")}'`;
  let turn: Promise<unknown> = Promise.resolve();
  const run = (sql: string) => {
    const job = turn.then(async () => {
      try {
        const { rows } = user ? await asUser(db, user, sql) : await asVisitor(sql);
        return { data: rows, error: null };
      } catch (e) {
        return { data: null, error: { code: (e as { code: string }).code, message: String(e) } };
      }
    });
    turn = job;
    return job;
  };
  return {
    from: (t: string) => ({
      select: () => ({
        eq: (c: string, v: string) => run(`select * from ${t} where ${c}=${lit(v)}`),
        in: (c: string, v: string[]) => run(`select * from ${t} where ${c}=any(${lit(v)})`),
        contains: (c: string, v: string[]) => run(`select * from ${t} where ${c} @> ${lit(v)}`),
      }),
    }),
    rpc: (fn: string, args: Record<string, unknown>) =>
      run(`select * from ${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(",")})`),
  } as unknown as SupabaseClient;
}
const load = (user: string) => createPlanSync(client(user)).load(user);

describe("what the database returns", () => {
  it.each([["owner", OWNER], ["collaborator", COLLAB], ["stranger", STRANGER]])("%s reads only their own profiles row", async (_, me) => {
    const { rows } = await asUser(db, me, `select id from profiles where id=any(${idList})`);
    expect(rows).toEqual([{ id: me }]);
  });

  it("a signed-out visitor reads no profiles rows and can't look up names", async () => {
    expect((await asVisitor("select id from profiles")).rows).toEqual([]);
    await expect(asVisitor(`select * from get_visible_names(${idList})`)).rejects.toThrow(/permission denied/);
    await expect(asVisitor("select get_shared_plan_owner_email('view1')")).rejects.toThrow(/permission denied/);
  });

  // An older copy of the app still calls this and shows no owner line for null.
  it.each([["owner", OWNER], ["collaborator", COLLAB], ["stranger", STRANGER]])("the earlier owner lookup answers %s with null", async (_, me) => {
    const { rows } = await asUser(db, me, "select get_shared_plan_owner_email('view1') as v");
    expect(rows).toEqual([{ v: null }]);
  });

  const names = async (me: string) =>
    (await asUser(db, me, `select * from get_visible_names(${idList}) order by id`)).rows;

  it("names follow the existing profile privacy rule", async () => {
    expect(await names(OWNER)).toEqual([{ id: OWNER, display_name: "Olive Owner" }]);
    expect(await names(STRANGER)).toEqual([]);

    await befriend(OWNER, COLLAB);
    expect(await names(COLLAB)).toEqual([
      { id: OWNER, display_name: "Olive Owner" },
      { id: COLLAB, display_name: "Cory Collab" },
    ]);

    await admin(`update social_settings set discoverable=true where id='${OWNER}'`);
    expect(await names(STRANGER)).toEqual([{ id: OWNER, display_name: "Olive Owner" }]);

    await admin(`insert into blocks(blocker,blocked) values('${OWNER}','${STRANGER}')`);
    expect(await names(STRANGER)).toEqual([]);
  });

  it("only returns names", async () => {
    await befriend(OWNER, COLLAB);
    await admin(`update public_profiles set display_name='owner@illinois.edu' where id='${OWNER}'`);
    expect(await names(COLLAB)).toEqual([{ id: COLLAB, display_name: "Cory Collab" }]);
  });

  it.each([["owner", OWNER], ["collaborator", COLLAB], ["stranger", STRANGER], ["signed-out visitor", null]])(
    "tables and lookups for the %s",
    async (_, me) => {
      await befriend(OWNER, COLLAB);
      await admin(`update social_settings set discoverable=true;
        insert into plan_comments(plan_id,slot_id,user_id,body) values('p1','s1','${COLLAB}','hi');
        insert into plan_votes(plan_id,slot_id,user_id,emoji) values('p1','s1','${COLLAB}','x')`);
      const tables = (await db.query<{ name: string }>("select quote_ident(table_name) as name from information_schema.tables where table_schema='public'")).rows;
      expect(tables.length).toBeGreaterThan(15);
      const own = all.indexOf(me ?? "");
      const others = ["owner@", "collab@", "collab2@", "stranger@"].filter((_, i) => i !== own);
      const queries = [
        ...tables.map((t) => `select * from ${t.name}`),
        "select * from get_shared_plan('view1')",
        "select * from get_shared_plan('collab1')",
        "select get_shared_plan_owner_email('view1')",
        "select get_shared_plan_editor_name('view1')",
        `select * from get_visible_names(${idList})`,
        "select search_people()",
        "select suggest_people()",
        "select list_friendships()",
        "select get_public_profile('owner1')",
        "select get_public_profile('collab1')",
      ];
      let answered = 0;
      for (const sql of queries) {
        const seen = await (me ? asUser(db, me, sql) : asVisitor(sql)).then((r) => JSON.stringify(r.rows), () => null);
        if (seen === null) continue; // refused
        answered++;
        for (const address of others) expect(seen, sql).not.toContain(address);
      }
      expect(answered).toBeGreaterThan(me ? 15 : 0);
    }
  );

  it("can be run twice, and plans still open for owner and collaborator", async () => {
    await admin(readFileSync(MIGRATION, "utf8"));
    for (const me of [OWNER, COLLAB]) {
      expect((await asUser(db, me, "select id from plans")).rows).toEqual([{ id: "p1" }]);
      expect((await asUser(db, me, "select id from profiles")).rows).toEqual([{ id: me }]);
    }
  });
});

function namesOnPlans() {
  it("collaborators see a neutral label for someone they can't see", async () => {
    expect(await load(COLLAB2)).toBe(true);
    expect(stored().lastEditedBy).toBe("a friend");
    expect(JSON.stringify(usePlanStore.getState())).not.toContain("@");
  });

  it("you are You, on load and right after saving", async () => {
    await load(COLLAB);
    expect(stored().lastEditedBy).toBe("You");
    usePlanStore.getState().renamePlan("p1", "Renamed");
    const sync = createPlanSync(client(COLLAB2));
    usePlanStore.setState({ userId: COLLAB2 });
    await sync.save();
    expect(stored().lastEditedBy).toBe("You");
    await load(COLLAB);
    expect(stored().name).toBe("Renamed");
    expect(stored().lastEditedBy).toBe("a friend");
  });

  it("a link opens for a signed-out visitor and for a stranger who then joins", async () => {
    const seen = await getSharedPlan(client(null), "view1");
    expect(seen).toMatchObject({ id: "p1", lastEditedBy: "a friend" });
    const joined = await joinPlanAsCollaborator(client(STRANGER), "collab1");
    expect(joined).toMatchObject({ id: "p1", ownerId: OWNER, lastEditedBy: "a friend" });
    expect(JSON.stringify([seen, joined])).not.toContain("@");
  });
}

describe("names on plans", () => {
  namesOnPlans();

  it("a friend's profile name is shown, even on a plan already saved in this browser", async () => {
    await load(COLLAB2);
    await befriend(COLLAB, COLLAB2);
    await load(COLLAB2);
    expect(stored().lastEditedBy).toBe("Cory Collab");
  });
});

describe("names on plans before the migration has been run", () => {
  beforeAll(async () => {
    await admin("drop function if exists get_visible_names(uuid[])");
    await db.exec(readFileSync("supabase/migrations/0009_lock_down_profiles.sql", "utf8"));
  });
  afterAll(async () => void (await admin(readFileSync(MIGRATION, "utf8"))));
  namesOnPlans();
});

describe("plans already saved in a browser", () => {
  const plan = (lastEditedBy: string | null) => ({
    id: "p1", name: "Spring", placements: {}, slots: [], updated: 5, created: 1, ownerId: OWNER, lastEditedBy, lastEditedAt: 7,
  });

  it("keep everything else when the last editor's name is refreshed, for every account in the browser", () => {
    const state = migratePersistedPlans(
      {
        plans: { p1: plan("owner@illinois.edu"), p2: plan("Olive Owner") },
        activeId: "p1",
        otherAccounts: { [COLLAB]: { plans: { p1: plan("collab@illinois.edu") }, activeId: "p1" } },
      },
      4
    );
    expect(state.plans.p1).toMatchObject({ ...plan(null) });
    expect(state.plans.p2.lastEditedBy).toBe("Olive Owner");
    expect(state.otherAccounts[COLLAB].plans.p1).toMatchObject({ ...plan(null) });
    expect(state.activeId).toBe("p1");
    expect(JSON.stringify(state)).not.toContain("@");
  });

  it("copes with a save from before otherAccounts existed", () => {
    expect(migratePersistedPlans({ plans: { p1: plan(null) }, activeId: "p1" }, 2).plans.p1.name).toBe("Spring");
  });

  it("runs for saves made by the previous version", () => {
    expect(readFileSync("src/lib/store/plan.ts", "utf8")).toMatch(/name: "activePlan",\s*version: 6,/);
  });
});
