import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { DEFAULT_SEMESTER } from "@/lib/calc/semester";
import { TRIPS } from "@/data/trips";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";

// The browser gives each site about 5 million characters. When that's used up,
// writing throws, and that must never stop an edit from reaching the account.

const A = "00000000-0000-0000-0000-00000000000a";
const disk = new Map<string, string>();
let room = Infinity;
const browser = {
  localStorage: {
    getItem: (k: string) => disk.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (v.length > room) throw new DOMException("full", "QuotaExceededError");
      disk.set(k, v);
    },
    removeItem: (k: string) => void disk.delete(k),
  },
};

let db: PGlite;
let syncClient: typeof import("./syncClient").syncClient;
let usePlanStore: typeof import("@/lib/store/plan").usePlanStore;
beforeAll(async () => {
  db = await socialDatabase();
  vi.stubGlobal("window", browser);
  ({ usePlanStore } = await import("@/lib/store/plan")); // after the storage exists
  ({ syncClient } = await import("./syncClient"));
}, 30000);
afterAll(async () => {
  vi.unstubAllGlobals();
  await db?.close();
});

const store = () => usePlanStore.getState();
const active = () => store().plans[store().activeId];
const onDisk = () => JSON.parse(disk.get("activePlan")!).state;
const budgetSaved = async () =>
  (await asUser(db, A, "select data->'budget' as b from plans")).rows.map((r) => (r as { b: number }).b);

let c: ReturnType<typeof import("./syncClient").syncClient>;
beforeEach(async () => {
  room = Infinity;
  await db.exec(`reset role; delete from auth.users; insert into auth.users(id,email) values('${A}','a@illinois.edu')`);
  usePlanStore.setState(usePlanStore.getInitialState(), true);
  c = syncClient(db, A);
  await c.sync.load(A);
  store().setOnboardingDefaults("Prague", DEFAULT_SEMESTER, true, "USD");
  active().slots!.forEach((s, i) => store().addStop(s.id, TRIPS[i].id));
  await c.sync.save();
});

it("remembers the account's copy of each plan, which costs about one more copy of it", () => {
  const { plans, knownCopies } = onDisk();
  const [plan, known] = [plans, knownCopies].map((x) => JSON.stringify(x).length);
  expect(known).toBeGreaterThan(0);
  expect(known).toBeLessThan(plan * 1.1);
});

it("gives up the remembered copy before anything the student made", async () => {
  room = disk.get("activePlan")!.length - 1000;
  store().setBudget(700);
  expect(onDisk().plans[store().activeId].budget).toBe(700);
  expect(onDisk().knownCopies).toEqual({});
  await c.sync.save();
  expect(await budgetSaved()).toEqual([700]);
});

it("still saves to the account when nothing fits any more", async () => {
  room = 0;
  store().setBudget(900);
  await c.sync.save();
  expect(await budgetSaved()).toEqual([900]);
  expect(store().pendingSyncIds).toEqual([]);
});
