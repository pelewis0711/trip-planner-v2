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
