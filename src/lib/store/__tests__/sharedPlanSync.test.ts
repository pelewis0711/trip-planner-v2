import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, socialDatabase } from "@/lib/social/__tests__/database";
import { migratePersistedPlans, plansToSave, usePlanStore, type Plan } from "@/lib/store/plan";
import { DEFAULT_SEMESTER, generateSlots } from "@/lib/calc/semester";
import { semesterIsValid } from "@/components/SemesterDatesForm";
import { mergePlanContent, planContent, type PlanContent } from "@/lib/planMerge";
import { downloadPlanJson, parsePlanFile } from "@/lib/planIO";
import { fromInput } from "@/lib/calc/currency";
import { readPlanData } from "@/lib/readPlanData";
import { q, syncClient } from "./syncClient";

// Two people (or one person on two devices) with the same plan open. Saving
// used to replace the whole plan, so whoever saved last erased the other's
// trips. These run the app's real sync code against the real migrations.

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";
const ID = "p_shared";

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const plan = () => store().plans[ID];
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));

let db: PGlite;
beforeAll(async () => {
  db = await socialDatabase();
}, 30000);
afterAll(async () => void (await db?.close()));

/** One browser: its own store, swapped in while it's being used. */
function browser(user: string) {
  let state = initial;
  const c = syncClient(db, user);
  const at = async (fn: () => unknown) => {
    const outer = store();
    usePlanStore.setState(state, true);
    try {
      await fn();
    } finally {
      state = store();
      usePlanStore.setState(outer, true);
    }
  };
  return {
    ...c,
    at,
    /** Opens or reloads the app: only what's kept in the browser survives. */
    open: () =>
      at(async () => {
        usePlanStore.setState({ ...initial, ...copy(store()), userId: null, savedUpdated: {} }, true);
        await c.sync.load(user);
        store().switchPlan(ID);
      }),
    save: () => at(() => c.sync.save()),
    editAndSave: (fn: () => unknown) => at(async () => (fn(), await c.sync.save())),
    plan: () => state.plans[ID],
    state: () => state,
  };
}
type Browser = ReturnType<typeof browser>;

const trips = (p: Plan, slot: string) => p.placements[slot]?.stops.map((s) => s.tripId) ?? [];
async function saved(): Promise<Plan> {
  await db.exec("reset role");
  const { rows } = await db.query<{ name: string; data: Plan }>(`select name,data from plans where id='${ID}'`);
  return { ...rows[0].data, name: rows[0].name };
}

let a: Browser, b: Browser;
beforeEach(async () => {
  usePlanStore.setState(initial, true);
  await db.exec(
    `reset role; delete from auth.users; insert into auth.users(id,email) values('${A}','a@illinois.edu'),('${B}','b@illinois.edu'),('${C}','c@illinois.edu')`
  );
  a = browser(A);
  await a.at(async () => {
    await a.sync.load(A);
    store().setOnboardingDefaults("Prague", DEFAULT_SEMESTER, true, "USD");
    usePlanStore.setState({ plans: { [ID]: { ...store().plans[store().activeId], id: ID } }, activeId: ID });
    store().addStop("w1", "vienna");
    await a.sync.save();
  });
  await db.exec(`reset role; update plans set collaborator_ids='{${B}}' where id='${ID}'`);
  b = browser(B);
  await b.open();
});

const MIGRATION = "supabase/migrations/20261228050000_save_plan_if_unchanged.sql";
const add = (slot: string, trip: string) => () => store().addStop(slot, trip);
const slot = (p: Plan, id: string) => p.slots!.find((s) => s.id === id);
const notices = (x: Browser) => x.state().mergeNotices.map((n) => n.text);
/** Both end up with the same plan, everything is saved, and nothing loops. */
async function settles() {
  for (const x of [a, b, a, b]) await x.open();
  const before = [a.saves(), b.saves()];
  for (const x of [a, b]) {
    await x.save();
    await x.open();
    expect(x.state().pendingSyncIds).toEqual([]);
  }
  expect([a.saves(), b.saves()]).toEqual(before);
  expect(planContent(a.plan())).toEqual(planContent(b.plan()));
}

// Everything must hold before the new database function exists too: the app may
// go live before the SQL is run.
describe.each([["after the SQL has been run", true], ["before the SQL has been run", false]])("%s", (_, ran) => {
  beforeAll(async () => {
    await db.exec("reset role; drop function if exists save_plan_if_unchanged(text,text,jsonb,timestamptz)");
    if (ran) await db.exec(readFileSync(MIGRATION, "utf8"));
  });

  describe("different weekends", () => {
    it("both trips survive", async () => {
      await a.editAndSave(add("w3", "budapest"));
      await b.editAndSave(add("w5", "rome"));
      const s = await saved();
      expect([trips(s, "w1"), trips(s, "w3"), trips(s, "w5")]).toEqual([["vienna"], ["budapest"], ["rome"]]);
      expect(trips(b.plan(), "w3")).toEqual(["budapest"]); // and shows up without a reload
      expect(notices(b)).toEqual([]);
      await settles();
    });

    it("one person on two devices: same", async () => {
      const phone = browser(A);
      await phone.open();
      await a.editAndSave(add("w3", "budapest"));
      await phone.editAndSave(add("w5", "rome"));
      const s = await saved();
      expect([trips(s, "w3"), trips(s, "w5")]).toEqual([["budapest"], ["rome"]]);
    });

    it("edits made offline join the ones made meanwhile, even after closing the app", async () => {
      b.opts.offline = true;
      await b.editAndSave(add("w5", "rome"));
      await b.open(); // closed and reopened, still offline
      await b.at(() => store().setBudget(700));
      await a.editAndSave(add("w3", "budapest"));
      b.opts.offline = false;
      await b.open();
      const s = await saved();
      expect([trips(s, "w3"), trips(s, "w5"), s.budget]).toEqual([["budapest"], ["rome"], 700]);
      await settles();
    });

    it("a slow clock doesn't make an edit lose", async () => {
      await a.editAndSave(add("w3", "budapest"));
      await b.at(() => {
        store().addStop("w5", "rome");
        usePlanStore.setState({ plans: { ...store().plans, [ID]: { ...plan(), updated: 5 } } });
      });
      await b.open();
      const s = await saved();
      expect([trips(s, "w3"), trips(s, "w5")]).toEqual([["budapest"], ["rome"]]);
      expect(s.updated).toBeGreaterThan(5);
    });

    it("removing a trip removes it for good", async () => {
      await b.editAndSave(add("w5", "rome"));
      await a.editAndSave(() => store().removeStop("w1", 0));
      await b.editAndSave(() => store().setBudget(500));
      const s = await saved();
      expect([trips(s, "w1"), trips(s, "w5"), s.budget]).toEqual([[], ["rome"], 500]);
      await settles();
      expect(trips(await saved(), "w1")).toEqual([]);
    });

    it("every other part of the plan is kept too", async () => {
      await a.editAndSave(() => {
        store().setBudget(900);
        store().updateSlotNote("w2", "Exam");
        store().deleteSlot("w4");
        store().setUseLivePrices(true);
        store().setActual("w1", "tr", 120);
      });
      await b.editAndSave(() => {
        store().renamePlan(ID, "Spring!");
        store().setBag("checked");
        store().setHome("Rome");
        store().setDefaultTravelers(3);
        store().updateSlotNote("w3", "Mom visits");
        store().deleteSlot("w6");
        store().addSlot("Long weekend", [3, 1], [3, 4], "special");
        store().setTravelersFor("w1", 2);
        store().toggleAct("w1", 0, "vienna.test");
      });
      const s = await saved();
      expect(s).toMatchObject({ budget: 900, name: "Spring!", bag: "checked", home: "Rome", useLivePrices: true, defaultTravelers: 3 });
      expect([slot(s, "w2")!.note, slot(s, "w3")!.note, slot(s, "w4"), slot(s, "w6")]).toEqual(["Exam", "Mom visits", undefined, undefined]);
      expect(s.slots!.some((x) => x.label === "Long weekend")).toBe(true);
      expect(s.deletedAutoSlots).toHaveLength(2);
      expect(s.placements.w1).toMatchObject({ actual: { tr: 120 }, travelers: 2, stops: [{ act: ["vienna.test"] }] });
      expect(notices(b)).toEqual([]);
      await settles();
    });
  });

  describe("the same weekend", () => {
    it("two different trips are both kept, and you're told", async () => {
      await a.editAndSave(add("w3", "budapest"));
      await b.editAndSave(add("w3", "rome"));
      expect(trips(await saved(), "w3")).toEqual(["budapest", "rome"]);
      expect(notices(b)).toEqual([expect.stringMatching(/^You added Rome to Weekend 3 .*Budapest.*Both were kept\.$/)]);
      await settles();
      expect(notices(b)).toHaveLength(1); // still there after reloading
      await b.at(() => store().dismissMergeNotices());
      expect(notices(b)).toEqual([]);
    });

    it("one swaps the trip, the other changes something about it: told, not lost silently", async () => {
      await a.editAndSave(() => (store().removeStop("w1", 0), store().addStop("w1", "budapest")));
      await b.editAndSave(() => store().updateStop("w1", 0, { nights: 7 }));
      expect(trips(await saved(), "w1")).toEqual(["budapest"]);
      expect(notices(b)).toEqual([expect.stringContaining("Vienna was removed from Weekend 1")]);
      await settles();
    });

    it("the same number changed twice: the saved one stays and you see yours", async () => {
      await a.editAndSave(() => (store().setBudget(800), store().updateStop("w1", 0, { nights: 1 })));
      await b.editAndSave(() => (store().setBudget(900), store().updateStop("w1", 0, { nights: 7 })));
      const s = await saved();
      expect([s.budget, s.placements.w1.stops[0].nights]).toEqual([800, 1]);
      expect(b.state().mergeNotices).toEqual([
        expect.objectContaining({ text: expect.stringContaining("Yours was 7.") }),
        expect.objectContaining({ text: expect.stringContaining("budget"), usd: 900 }),
      ]);
      await settles();
    });

    it.each([["deleted first", true], ["trip first", false]])("a weekend one deletes and the other uses stays (%s)", async (_, deleteFirst) => {
      const remove = () => store().deleteSlot("w3");
      await a.editAndSave(deleteFirst ? remove : add("w3", "rome"));
      await b.editAndSave(deleteFirst ? add("w3", "rome") : remove);
      const s = await saved();
      expect(trips(s, "w3")).toEqual(["rome"]);
      expect(slot(s, "w3")).toBeTruthy();
      expect(s.deletedAutoSlots ?? []).toEqual([]);
      expect(notices(b)).toHaveLength(1);
      await settles();
    });

    const enterDetails = () => (store().setActual("w1", "tr", 120), store().setTravelersFor("w1", 3));

    it("amounts paid and travelers saved first keep the trip someone else removes", async () => {
      await a.editAndSave(enterDetails);
      await b.editAndSave(() => store().removeStop("w1", 0));
      expect((await saved()).placements.w1).toMatchObject({ stops: [{ tripId: "vienna" }], actual: { tr: 120 }, travelers: 3 });
      expect(notices(b)).toEqual([expect.stringContaining("You removed Vienna from Weekend 1")]);
      await settles();
    });

    it("entered for a trip that was already removed: you see what wasn't kept", async () => {
      await a.editAndSave(() => store().removeStop("w1", 0));
      await b.editAndSave(enterDetails);
      expect(trips(await saved(), "w1")).toEqual([]);
      expect(b.state().mergeNotices).toEqual([
        expect.objectContaining({ text: expect.stringMatching(/Weekend 1 .*removed somewhere else.*travel wasn't kept/), usd: 120 }),
        expect.objectContaining({ text: expect.stringContaining("Yours was 3.") }),
      ]);
      await settles();
    });

    it("an amount paid never ends up on the trip that replaced yours", async () => {
      await a.editAndSave(() => (store().clearSlot("w1"), store().addStop("w1", "rome")));
      await b.editAndSave(enterDetails);
      expect((await saved()).placements.w1).toEqual({ stops: [expect.objectContaining({ tripId: "rome" })] });
      expect(b.state().mergeNotices[0]).toMatchObject({ usd: 120 });
    });

    it("a deleted weekend that is kept stays kept when the dates are saved again", async () => {
      await a.editAndSave(() => store().updateSlotNote("w3", "Exam"));
      await b.editAndSave(() => store().deleteSlot("w3"));
      const s = await saved();
      expect([slot(s, "w3")?.note, s.deletedAutoSlots ?? []]).toEqual(["Exam", []]);
      expect(notices(b)).toEqual([expect.stringMatching(/^You deleted Weekend 3 .*it was kept\.$/)]);
      await b.editAndSave(() => store().regenerateSlotsFor(ID, plan().semester!));
      expect(slot(await saved(), "w3")).toBeTruthy();
    });

    it.each([["note first", true], ["semester first", false]])("a note on a weekend the new semester doesn't have is kept (%s)", async (_, noteFirst) => {
      const note = () => store().updateSlotNote("w2", "Mom visits");
      const later = () => store().regenerateSlotsFor(ID, { ...DEFAULT_SEMESTER, start: "2027-02-14" });
      const date = slot(a.plan(), "w2")!.date;
      await a.editAndSave(noteFirst ? note : later);
      await b.editAndSave(noteFirst ? later : note);
      expect((await saved()).slots!.filter((x) => x.note).map((x) => [x.date, x.note])).toEqual([[date, "Mom visits"]]);
      expect(notices(b)).toEqual([expect.stringContaining("isn't in the new semester dates, but something was changed on it")]);
      await settles();
    });

    it("both reordering a weekend's trips differently is mentioned", async () => {
      await a.editAndSave(() => (store().addStop("w1", "rome"), store().addStop("w1", "paris")));
      await b.open();
      await a.editAndSave(() => store().moveStop("w1", 0, 2));
      await b.editAndSave(() => store().moveStop("w1", 0, 1));
      expect(trips(await saved(), "w1")).toEqual(["rome", "paris", "vienna"]);
      expect(notices(b)).toEqual([expect.stringContaining("order of the trips")]);
    });

    it("both making the same change is no clash", async () => {
      for (const x of [a, b]) await x.editAndSave(() => (store().setBudget(800), store().removeStop("w1", 0)));
      expect(await saved()).toMatchObject({ budget: 800, placements: {} });
      expect(notices(b)).toEqual([]);
    });
  });

  it("a trip stays on its dates when the other person changes the semester", async () => {
    const [w2, w5] = ["w2", "w5"].map((id) => slot(a.plan(), id)!.date);
    await a.editAndSave(() => store().regenerateSlotsFor(ID, { ...DEFAULT_SEMESTER, start: "2027-02-14" }));
    await b.editAndSave(() => (store().addStop("w2", "rome"), store().addStop("w5", "budapest")));
    const s = await saved();
    const dateOf = (trip: string) => s.slots!.filter((x) => trips(s, x.id).includes(trip)).map((x) => x.date);
    expect([dateOf("rome"), dateOf("budapest")]).toEqual([[w2], [w5]]);
    expect(new Set(s.slots!.map((x) => x.id)).size).toBe(s.slots!.length);
    // the one weekend outside the new dates is there only because of its trip
    expect(s.slots!.filter((x) => x.s[0] === 1 || (x.s[0] === 2 && x.s[1] < 14)).map((x) => x.date)).toEqual([w2]);
    // and both keep the id that votes and comments are stored by
    expect([trips(s, "w2"), trips(s, "w5")]).toEqual([["rome"], ["budapest"]]);
    await settles();
  });

  it("a trip added to a break the other person is moving goes along, and you're told", async () => {
    const breaks = DEFAULT_SEMESTER.breaks.map((x) => (x.id === "brk" ? { ...x, start: "2027-03-20", end: "2027-03-29" } : x));
    await a.editAndSave(() => store().regenerateSlotsFor(ID, { ...DEFAULT_SEMESTER, breaks }));
    await b.editAndSave(add("cb_brk", "paris"));
    expect(trips(await saved(), "cb_brk")).toEqual(["paris"]);
    expect(notices(b)).toEqual([expect.stringContaining("from Mar 26–Apr 4 to Mar 20–29")]);
    await settles();
  });

  describe.each(["a friend", "my other device"])("new dates for a weekend, and its trip changed by %s", (who) => {
    let other: Browser;
    beforeEach(async () => {
      other = who === "a friend" ? b : browser(A);
      if (other !== b) await other.open();
    });
    // what editing a weekend's dates on the Calendar page does
    const redate = (id: string) => () => store().updateSlotDates(id, [4, 17], [4, 18]);
    // adding a trip, dragged onto the weekend or picked, changing one, paying for one
    const changes: [string, string, string, () => void][] = [
      ["adds a trip", "w3", "Rome", add("w3", "rome")],
      ["changes a trip", "w1", "Vienna", () => store().updateStop("w1", 0, { nights: 3 })],
      ["enters an amount paid", "w1", "Vienna", () => store().setActual("w1", "tr", 120)],
    ];
    const toldOf = (id: string, trip: string, was: string) => [`${trip} (${slot(a.plan(), id)!.label}) moved from ${was} to Apr 17–18. Check your bookings.`];

    it.each(changes)("%s, saved before the new dates: whoever saves the dates is told", async (_, id, trip, change) => {
      const was = slot(a.plan(), id)!.date;
      await other.editAndSave(change);
      await a.editAndSave(redate(id));
      expect(notices(a)).toEqual(toldOf(id, trip, was));
      const s = await saved();
      expect([slot(s, id)!.date, trips(s, id)]).toEqual(["Apr 17–18", [trip.toLowerCase()]]);
      await other.open();
      expect(notices(other)).toEqual([]);
    });

    it.each(changes)("%s, saved after the new dates: whoever saves the trip is told", async (_, id, trip, change) => {
      const was = slot(a.plan(), id)!.date;
      await a.editAndSave(redate(id));
      await other.editAndSave(change);
      expect(notices(other)).toEqual(toldOf(id, trip, was));
      expect(slot(await saved(), id)!.date).toBe("Apr 17–18");
      await a.open();
      expect(notices(a)).toEqual([]);
    });

    it("moving a weekend whose trip you could already see says nothing", async () => {
      await other.editAndSave(add("w3", "rome"));
      await a.open();
      await other.editAndSave(() => store().setBudget(900));
      await a.editAndSave(redate("w3"));
      await other.open();
      expect([notices(a), notices(other)]).toEqual([[], []]);
    });

    it("moving a weekend and changing its trip yourself says nothing", async () => {
      await other.editAndSave(() => store().setBudget(900));
      await a.editAndSave(() => (redate("w1")(), store().updateStop("w1", 0, { nights: 3 })));
      await other.open();
      expect([notices(a), notices(other)]).toEqual([[], []]);
    });
  });

  it("a trip isn't moved when a friend on the older version renumbers the weekends", async () => {
    const semester = { ...DEFAULT_SEMESTER, start: "2027-02-02" };
    const old = { ...(await saved()), name: undefined, semester, slots: generateSlots(semester), placements: {}, updated: Date.now() + 5 };
    const date = slot(b.plan(), "w5")!.date;
    await asUser(db, A, `select update_plan_data('${ID}','P',${q(old)}::jsonb)`);
    await b.editAndSave(add("w5", "rome"));
    const s = await saved();
    expect(s.slots!.filter((x) => trips(s, x.id).includes("rome")).map((x) => x.date)).toEqual([date]);
  });

  describe("interrupted saves", () => {
    it("edits made while a save is on its way aren't lost", async () => {
      await a.editAndSave(add("w3", "budapest"));
      b.opts.beforeSave = add("w6", "paris");
      await b.editAndSave(add("w5", "rome"));
      expect(trips(b.plan(), "w6")).toEqual(["paris"]);
      await b.save();
      const s = await saved();
      expect(["w3", "w5", "w6"].map((x) => trips(s, x))).toEqual([["budapest"], ["rome"], ["paris"]]);
      expect(notices(b)).toEqual([]);
    });

    it("an edit in the same millisecond as a save still counts as unsaved", async () => {
      const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60000);
      try {
        await b.editAndSave(add("w5", "rome"));
        for (const edit of [add("w6", "paris"), () => store().renamePlan(ID, "Spring"), () => store().regenerateSlotsFor(ID, { ...DEFAULT_SEMESTER, end: "2027-05-30" })]) {
          await b.at(edit);
          expect(plansToSave(b.state()).map((p) => p.id)).toEqual([ID]);
          await b.save();
          expect(plansToSave(b.state())).toEqual([]);
        }
      } finally {
        now.mockRestore();
      }
    });

    it("a save whose answer got lost isn't mistaken for someone else's change", async () => {
      b.opts.loseReply = true;
      await b.editAndSave(() => (store().setBudget(1), store().addStop("w5", "rome")));
      expect(b.state().pendingSyncIds).toEqual([ID]);
      await b.at(() => (store().setBudget(2), store().removeStop("w5", 0)));
      await b.open(); // reloaded before it was sorted out
      const s = await saved();
      expect([s.budget, trips(s, "w5")]).toEqual([2, []]);
      expect(notices(b)).toEqual([]);
      await settles();
    });
  });

  describe("a browser that last ran the older version", () => {
    const forget = () => usePlanStore.setState({ knownCopies: {}, mergeNotices: [] });

    it("saves an edit it still had, removals included", async () => {
      await b.at(() => (forget(), store().removeStop("w1", 0), store().addStop("w5", "rome")));
      await b.open();
      const s = await saved();
      expect([trips(s, "w1"), trips(s, "w5")]).toEqual([[], ["rome"]]);
    });

    it("takes newer changes without complaint when it had none of its own", async () => {
      await a.editAndSave(() => (store().removeStop("w1", 0), store().addStop("w3", "budapest")));
      await b.at(forget);
      await b.open();
      expect([trips(b.plan(), "w1"), trips(b.plan(), "w3")]).toEqual([[], ["budapest"]]);
      expect([notices(b), b.saves()]).toEqual([[], 0]);
    });

    it("keeps both sides' trips when it can't tell who changed what", async () => {
      await a.editAndSave(add("w3", "budapest"));
      await b.at(() => (forget(), store().addStop("w5", "rome")));
      await b.open();
      const s = await saved();
      expect([trips(s, "w3"), trips(s, "w5")]).toEqual([["budapest"], ["rome"]]);
      await settles();
    });
  });

  it("a friend still on the older version can save, and later edits build on it", async () => {
    const old = { ...(await saved()), name: undefined, budget: 300, updated: Date.now() + 5 };
    await asUser(db, A, `select update_plan_data('${ID}','Renamed',${q(old)}::jsonb)`);
    await b.editAndSave(add("w5", "rome"));
    const s = await saved();
    expect([s.name, s.budget, trips(s, "w5")]).toEqual(["Renamed", 300, ["rome"]]);
  });
});

it("another student on the same computer never sees the notices or the remembered copies", async () => {
  await a.editAndSave(add("w3", "budapest"));
  await b.editAndSave(add("w3", "rome"));
  await b.at(async () => {
    store().setUserId(null);
    await syncClient(db, C).sync.load(C);
    expect([store().mergeNotices, store().knownCopies]).toEqual([[], {}]);
    store().setUserId(null);
    await b.sync.load(B);
  });
  expect(notices(b)).toHaveLength(1);
  expect(trips(b.plan(), "w3")).toEqual(["budapest", "rome"]);
});

describe("other people's email addresses", () => {
  afterEach(() => void vi.unstubAllGlobals());

  it("are in nothing this browser stores, shows or exports", async () => {
    // a browser that last ran a version which kept addresses, with an unsaved edit
    await b.at(() => {
      store().addStop("w3", "rome");
      const old = copy(store());
      old.plans[ID].lastEditedBy = "a@illinois.edu";
      old.otherAccounts = { [C]: { ...copy(initial), plans: { x: { ...old.plans[ID], id: "x" } } } };
      usePlanStore.setState({ ...initial, ...migratePersistedPlans(old, 4) }, true);
    });
    // clashes, so there's a merge, a remembered copy and notices
    await a.editAndSave(() => (store().addStop("w3", "budapest"), store().setBudget(800)));
    b.opts.loseReply = true;
    await b.open(); // the remembered copy now also has a sent one
    expect(b.state().knownCopies[ID].sent).toBeTruthy();
    expect(notices(b)).toHaveLength(1);
    expect(JSON.stringify(b.state())).not.toContain("@");
    await b.save();
    await settles();
    for (const x of [a, b]) {
      expect(JSON.stringify(x.state())).not.toContain("@");
      expect(Object.keys(x.state().knownCopies[ID].base)).not.toContain("lastEditedBy");
    }

    const files: string[] = [];
    vi.stubGlobal("Blob", class { constructor(parts: string[]) { files.push(...parts); } });
    vi.stubGlobal("URL", { createObjectURL: () => "", revokeObjectURL: () => {} });
    vi.stubGlobal("document", { createElement: () => ({ click() {}, remove() {} }), body: { appendChild() {} } });
    downloadPlanJson(b.plan());
    expect(files).toHaveLength(1);
    expect(files[0]).not.toMatch(/@|lastEditedBy|knownCopies|mergeNotices/);
  });
});

describe("a plan whose saved data isn't what it should be", () => {
  const withW1 = (p: Plan, w1: unknown) => ({ ...p, placements: { ...p.placements, w1 } });
  const stop = (p: Plan, patch: object) => withW1(p, { stops: [{ ...p.placements.w1.stops[0], ...patch }] });
  const put = async (data: unknown) => asUser(db, A, `select update_plan_data('${ID}','P',${q(data)}::jsonb)`);
  const own = async () => {
    await db.exec("reset role");
    return (await db.query<{ b: number }>(`select data->'budget' b from plans where user_id='${B}'`)).rows[0]?.b;
  };
  const raw = async () => {
    await db.exec("reset role");
    return (await db.query<{ d: string }>(`select data::text d from plans where id='${ID}'`)).rows[0].d;
  };

  // parts an older version could have left out: nothing to lose, so filled in
  it.each<[string, (p: Plan) => unknown]>([
    ["no list of foods", (p) => stop(p, { sig: undefined, l: 1 })],
    ["no list of activities", (p) => stop(p, { act: undefined, l: 1 })],
    ["a weekend without trips", (p) => withW1(p, {})],
    ["an empty weekend", (p) => withW1(p, null)],
    ["no breaks", (p) => ({ ...p, semester: { ...p.semester, breaks: undefined } })],
    ["nothing at all", () => ({})],
    // odd, but nothing that can't be understood
    ["an endless semester", (p) => ({ ...p, slots: undefined, semester: { start: "2027-01-01", end: "9999-01-01", breaks: [] } })],
    ["dates that don't exist", (p) => ({ ...p, semester: { start: "1", end: "2", breaks: [{ id: "x", start: "soon" }] }, slots: [...p.slots!, { id: "custom_z", label: "z", s: [0, -2], e: [13, 99] }] })],
    ["settings of the wrong kind", (p) => ({ ...p, home: 5, bag: {}, budget: "lots", defaultTravelers: "x", useLivePrices: 3, created: "x", updated: [] })],
    ["numbers out of range", (p) => ({ ...stop(p, { nights: 1e300, l: 99, fd: -4 }), defaultTravelers: 1e300 })],
  ])("still syncs with %s", async (_, change) => {
    await b.at(() => (store().newPlan("Own"), store().switchPlan(ID), store().updateStop("w1", 0, { nights: 3 })));
    await put(change(await saved()));
    await b.at(() => b.sync.save());
    await b.open();
    expect(await own()).toBeNull(); // saved, with no budget yet
    expect(b.state().pendingSyncIds).toEqual([]);
  });

  it.each<[string, (p: Plan) => unknown]>([
    ["weekends stored as text", (p) => ({ ...p, slots: "x" })],
    ["a weekend without dates", (p) => ({ ...p, slots: [...p.slots!, { id: "custom_z", label: "z" }] })],
    ["trips that aren't a list", (p) => withW1(p, { stops: "vienna" })],
    ["foods that aren't a list", (p) => stop(p, { sig: 5 })],
    ["a list instead of a plan", () => []],
  ])("with %s, is left alone while everything else syncs", async (_, change) => {
    await b.at(() => (store().newPlan("Own"), store().switchPlan(ID), store().updateStop("w1", 0, { nights: 3 })));
    await put(change(await saved()));
    const before = await raw();
    for (const budget of [777, 888]) {
      await b.at(async () => {
        const id = Object.values(store().plans).find((p) => p.name === "Own")!.id;
        store().switchPlan(id);
        store().setBudget(budget);
        await b.sync.save();
      });
      expect(await own()).toBe(budget);
      await b.open();
    }
    expect(await raw()).toBe(before); // never saved over
    expect(b.plan().placements.w1.stops[0].nights).toBe(3); // and still here
    expect(b.state().pendingSyncIds).toEqual([ID]);
    expect(b.state().mergeNotices).toEqual([expect.objectContaining({ planId: ID, unreadable: true })]);

    // once it's fine again, the edit made here goes in
    await a.at(() => usePlanStore.setState({ savedUpdated: {} }));
    await put({ ...a.plan(), name: undefined });
    await b.open();
    expect((await saved()).placements.w1.stops[0].nights).toBe(3);
  });

  it("that hasn't been edited here isn't shown as waiting to be saved", async () => {
    await put({ ...(await saved()), slots: "x" });
    await b.open();
    expect(b.plan().slots?.length).toBeGreaterThan(0); // the copy here still works
    expect(b.state().pendingSyncIds).toEqual([]);
    // an edit made here afterwards does wait
    await b.editAndSave(() => store().setBudget(50));
    expect(b.state().pendingSyncIds).toEqual([ID]);
    await b.open();
    expect(b.state().pendingSyncIds).toEqual([ID]);
  });

  it("reading a normal plan changes nothing in it", async () => {
    await a.editAndSave(() => {
      store().setActual("w1", "tr", null);
      store().setTravelersFor("w1", 2);
      store().updateSlotNote("w2", "Exam");
      store().deleteSlot("w4");
      store().addSlot("Mine", [3, 1], [3, 4], "special");
      store().setUseLivePrices(true);
    });
    const { name, ...data } = await saved();
    expect(name).toBeTruthy();
    expect(copy(readPlanData(data))).toEqual(data);
  });
});

describe("what belongs to the account, not to the plan", () => {
  const share = () => db.exec(`reset role; update plans set share_view_token='view1', share_collab_token='edit1' where id='${ID}'`);
  const PRIVATE = ["view1", "edit1", A, B, "@"];

  it("remembered copies, messages and exported plans hold no links, ids or addresses", async () => {
    await share();
    // and none that somebody put inside the plan itself
    const extra = { shareCollabToken: "edit1", collaboratorIds: [B], ownerId: A, lastEditedBy: "a@illinois.edu" };
    await asUser(db, A, `select update_plan_data('${ID}','P',${q({ ...(await saved()), ...extra })}::jsonb)`);
    await b.open();
    await a.open();
    await a.editAndSave(() => store().setBudget(100));
    b.opts.loseReply = true; // leaves a "sent" copy behind as well
    await b.editAndSave(() => (store().setBudget(200), store().updateSlotNote("w2", "Mom visits")));
    expect(notices(b)).toHaveLength(1);
    expect(b.state().knownCopies[ID].sent).toBeTruthy();
    // still in the plan itself, where the app needs them
    expect(b.plan()).toMatchObject({ shareCollabToken: "edit1", ownerId: A, collaboratorIds: [B] });
    for (const x of [a, b]) {
      const text = JSON.stringify([x.state().knownCopies, x.state().mergeNotices]);
      for (const s of PRIVATE) expect(text).not.toContain(s);
    }
  });

  it("a merged plan keeps its own id, name, owner and access, whatever its contents say", async () => {
    const other = { id: "p_other", name: "Other", ownerId: C, readOnly: true };
    await asUser(db, A, `select update_plan_data('${ID}','Renamed',${q({ ...(await saved()), ...other, updated: Date.now() })}::jsonb)`);
    await b.editAndSave(add("w5", "rome"));
    await b.open();
    expect(b.plan()).toMatchObject({ id: ID, name: "Renamed", ownerId: A, collaboratorIds: [B] });
    expect(b.plan().readOnly).toBeUndefined();
    expect(b.state().plans.p_other).toBeUndefined();
    expect(trips(await saved(), "w5")).toEqual(["rome"]);
    expect(Object.keys(await saved())).not.toContain("ownerId");
  });

  it.each(["mergeRemote", "mergeAccount"] as const)("a copy opened signed out never replaces or uploads over a plan in the account (%s)", async (how) => {
    const visitor = { ...b.plan(), ownerId: undefined, collaboratorIds: [], name: "Visitor copy", budget: 5, updated: Date.now() + 1000 };
    const before = await saved();
    const saves = b.saves();
    await b.at(async () => {
      if (how === "mergeRemote") store().mergeRemote([visitor, { ...visitor, id: "p_visitor" }]);
      else store().mergeAccount(B, [b.plan(), visitor, { ...visitor, id: "p_visitor" }]);
      await b.sync.save();
    });
    expect(b.plan()).toMatchObject({ ownerId: A, name: before.name });
    expect(b.state().plans.p_visitor).toBeUndefined();
    expect(await saved()).toEqual(before);
    expect(b.saves()).toBe(saves);
  });

  it("a Compare copy opened signed out is neither uploaded nor remembered", async () => {
    const c = browser(C);
    await c.at(() => store().addSharedPlan({ ...a.plan(), ownerId: undefined }));
    const before = await saved();
    await c.at(async () => (await c.sync.load(C), await c.sync.save()));
    expect(c.plan()).toMatchObject({ readOnly: true });
    expect([c.saves(), c.state().pendingSyncIds, c.state().knownCopies[ID]]).toEqual([0, [], undefined]);
    expect(await saved()).toEqual(before);
  });

  it("moving to saved-data version 6 keeps edits still waiting to be merged", async () => {
    await b.at(() => store().updateStop("w1", 0, { nights: 3 }));
    const { knownCopies, mergeNotices, plans } = migratePersistedPlans(copy(b.state()), 5);
    expect(copy({ knownCopies, mergeNotices, plans })).toEqual(copy({ knownCopies: b.state().knownCopies, mergeNotices: b.state().mergeNotices, plans: b.state().plans }));
  });
});

describe("a friend's plan that stops being shared", () => {
  const people = (ids: string[]) => db.exec(`reset role; update plans set collaborator_ids='{${ids}}' where id='${ID}'`);
  const mine = (x: Browser) => Object.values(x.state().plans).filter((p) => p.name.endsWith("(my copy)"));
  const breakIt = () => db.exec(`reset role; update plans set data = jsonb_set(data, '{slots}', '"x"') where id='${ID}'`);
  const unreadable = (x: Browser) => x.state().mergeNotices.filter((n) => n.unreadable).length;

  it("isn't merged, saved, remembered or announced, and the friend's plan is untouched", async () => {
    await a.editAndSave(() => store().setBudget(100)); // would be a clash
    const before = await saved();
    await people([]);
    await b.editAndSave(() => store().setBudget(200));
    const saves = b.saves();
    for (let i = 0; i < 2; i++) await b.save().then(b.open);
    expect(b.plan()).toMatchObject({ budget: 200, sharingEnded: 0 });
    expect([b.state().knownCopies[ID], b.state().mergeNotices, b.state().pendingSyncIds]).toEqual([undefined, [], []]);
    expect(b.saves()).toBe(saves);
    expect(await saved()).toEqual(before);
  });

  it("kept as their own plan: saves on its own, and rejoining brings the friend's back beside it", async () => {
    await people([]);
    await b.editAndSave(add("w5", "rome"));
    await b.editAndSave(() => store().keepEndedPlan(ID));
    const own = b.state().activeId;
    expect(own).not.toBe(ID);
    expect(b.state().pendingSyncIds).toEqual([]);
    await b.editAndSave(add("w6", "paris"));
    expect(trips(await saved(), "w5")).toEqual([]);
    await people([B]);
    await b.open();
    expect([trips(b.plan(), "w1"), trips(b.plan(), "w5")]).toEqual([["vienna"], []]);
    expect(trips(b.state().plans[own], "w6")).toEqual(["paris"]);
    expect(notices(b)).toEqual([]);
    // and each merges as itself from here on
    await a.editAndSave(add("w3", "budapest"));
    await b.editAndSave(add("w8", "rome"));
    expect(["w3", "w5", "w8"].map((w) => trips(b.plan(), w))).toEqual([["budapest"], [], ["rome"]]);
  });

  it("shared again: an edit that never got there is kept as a copy, even if the app closed before trying to save it", async () => {
    await b.at(add("w5", "rome"));
    await people([]);
    await b.open();
    expect(b.plan().sharingEnded).toBe(0);
    await people([B]);
    await b.open();
    expect(trips(b.plan(), "w5")).toEqual([]);
    expect(mine(b).map((p) => trips(p, "w5"))).toEqual([["rome"]]);
    expect(trips(await saved(), "w5")).toEqual([]);
    expect([notices(b), b.state().pendingSyncIds]).toEqual([[], []]);
  });

  it("shared again with nothing unsaved: just the friend's current plan", async () => {
    await b.editAndSave(add("w5", "rome"));
    await people([]);
    await b.open();
    await a.editAndSave(add("w3", "budapest"));
    await people([B]);
    await b.open();
    expect([mine(b), trips(b.plan(), "w3"), trips(b.plan(), "w5"), notices(b)]).toEqual([[], ["budapest"], ["rome"], []]);
  });

  it("one that can't be read isn't taken for one that's no longer shared", async () => {
    await b.at(add("w5", "rome"));
    await breakIt();
    for (let i = 0; i < 2; i++) await b.open().then(b.save);
    expect(b.plan().sharingEnded).toBeUndefined();
    expect([b.plan().collaboratorIds, b.state().pendingSyncIds, unreadable(b)]).toEqual([[B], [ID], 1]);
  });

  it("nor the other way round, also when one becomes the other", async () => {
    await breakIt();
    await b.open();
    expect(unreadable(b)).toBe(1);
    await people([]);
    await b.open();
    expect(b.plan().sharingEnded).toBeDefined();
    expect(unreadable(b)).toBe(0); // one message about it, the right one
    // shared again but still unreadable: it isn't "no longer shared" any more
    await people([B]);
    await b.open();
    expect(Object.values(b.state().plans).filter((p) => p.sharingEnded !== undefined)).toEqual([]);
    expect([unreadable(b), mine(b).map((p) => trips(p, "w1"))]).toEqual([1, [["vienna"]]]);
    await b.open();
    expect(mine(b)).toHaveLength(1);
  });
});

describe("unusual dates and times", () => {
  const active = (x: Browser) => x.state().plans[x.state().activeId];
  const rows = async (user = A) => {
    await db.exec("reset role");
    return (await db.query<{ name: string; data: Plan }>(`select name,data from plans where user_id='${user}' order by id`)).rows;
  };

  it.each([
    ["2037-05-24", "a saved plan", false],
    ["2037-05-24", "a first plan", true],
    ["2030-05-24", "a saved plan", false],
    ["20270-05-24", "a saved plan", false],
    ["20270-05-24", "a first plan", true],
  ])("the last day typed as %s and then corrected: %s", async (end, _, first) => {
    const wrong = { ...DEFAULT_SEMESTER, end };
    expect(semesterIsValid(wrong)).toBe(true);
    const x = first ? browser(C) : a;
    const user = first ? C : A;
    if (first) await x.at(async () => (await x.sync.load(C), store().setOnboardingDefaults("Prague", wrong, true, "USD"), await x.sync.save()));
    else await x.editAndSave(() => store().regenerateSlotsFor(ID, wrong));
    expect([x.state().pendingSyncIds, (await rows(user))[0].data.semester!.end]).toEqual([[], end]);
    const other = browser(user);
    await other.open();
    expect(Object.values(other.state().plans).map((p) => p.semester?.end)).toEqual([end]);

    await x.editAndSave(() => (store().regenerateSlotsFor(store().activeId, DEFAULT_SEMESTER), store().addStop("w5", "rome")));
    const [row] = await rows(user);
    expect([row.data.semester!.end, trips(row.data, "w5"), x.state().pendingSyncIds]).toEqual([DEFAULT_SEMESTER.end, ["rome"], []]);
    for (const device of [other, browser(user)]) {
      await device.open();
      const p = Object.values(device.state().plans);
      expect(p.map((y) => [y.semester!.end, trips(y, "w5"), y.slots!.length])).toEqual([[DEFAULT_SEMESTER.end, ["rome"], active(x).slots!.length]]);
      expect([device.state().pendingSyncIds, notices(device)]).toEqual([[], []]);
    }
  });

  it.each([["9e15", 9e15], ["1e300", 1e300], ["-1e300", -1e300], ["next year", Date.now() + 4e10], ["2099", Date.UTC(2099, 0)]])(
    "a plan last edited at %s still saves every edit made after that",
    async (_, updated) => {
      await asUser(db, B, `select update_plan_data('${ID}','P',${q({ ...(await saved()), updated })}::jsonb)`);
      await a.open();
      for (const budget of [777, 778, 779]) {
        await a.at(() => store().setBudget(budget));
        expect(plansToSave(a.state()).map((p) => p.id)).toEqual([ID]);
        await a.save();
        expect((await saved()).budget).toBe(budget);
        if (budget === 778) await a.open();
      }
      const other = browser(A);
      await other.open();
      expect([other.plan().budget, a.state().pendingSyncIds, notices(a)]).toEqual([779, [], []]);
      // and keeping it as a separate plan works too
      await db.exec(`reset role; update plans set collaborator_ids='{}', data = jsonb_set(data, '{updated}', '${updated}') where id='${ID}'`);
      await b.at(() => usePlanStore.setState({ plans: { ...store().plans, [ID]: { ...plan(), updated } } }));
      await b.open();
      await b.editAndSave(() => store().keepEndedPlan(ID));
      expect(await rows(B)).toHaveLength(1);
      expect(b.state().pendingSyncIds).toEqual([]);
      await b.editAndSave(() => store().setBudget(5));
      expect((await rows(B))[0].data.budget).toBe(5);
    }
  );

  it("a plan that can't be read can be duplicated, which leaves the account's copy alone", async () => {
    await db.exec(`reset role; update plans set data = jsonb_set(data, '{slots}', '"x"'), last_edited_at = now() where id='${ID}'`);
    await a.open();
    expect(notices(a)).toEqual([expect.stringContaining("Duplicate")]);
    await a.editAndSave(() => (store().switchPlan(store().duplicatePlan(ID)), store().setBudget(42)));
    const all = await rows();
    expect(all).toHaveLength(2);
    expect(all.map((r) => [r.data.slots === ("x" as unknown), r.data.budget])).toEqual(expect.arrayContaining([[true, null], [false, 42]]));
    // a device that never had it is told something else
    const other = browser(A);
    await other.open();
    expect(notices(other)).toEqual([expect.not.stringContaining("Duplicate")]);
  });

  it("a mistyped year saved by an older version, with every weekend it made, can be corrected", async () => {
    const semester = { ...DEFAULT_SEMESTER, end: "2047-05-24" };
    const slots = Array.from({ length: 1060 }, (_, i) => {
      const [s, e] = [6, 7].map((d) => new Date(2027, 0, 24 + d + 7 * i)).map((d) => [d.getMonth() + 1, d.getDate()] as [number, number]);
      return { id: `w${i + 1}`, label: `Weekend ${i + 1}`, kind: "weekend", date: "", s, e };
    });
    const data = { ...(await saved()), semester, slots };
    await asUser(db, A, `select update_plan_data('${ID}','P',${q(data)}::jsonb)`);
    await b.open();
    await a.open();
    expect(a.plan().slots).toHaveLength(1060);
    const started = performance.now();
    await b.at(() => store().addStop("w3", "vienna")); // not saved yet
    await a.editAndSave(() => store().regenerateSlotsFor(ID, DEFAULT_SEMESTER));
    await b.save();
    await a.open();
    expect(performance.now() - started).toBeLessThan(3000);
    for (const x of [a, b]) {
      expect(x.plan().semester).toEqual(DEFAULT_SEMESTER);
      expect(x.plan().slots!.length).toBeLessThan(40);
      expect(Object.values(x.plan().placements).flatMap((p) => p.stops.map((s) => s.tripId))).toContain("vienna");
      expect(x.state().pendingSyncIds).toEqual([]);
    }
  });

  // Only the app's own actions, with the oddest values its screens let through.
  it("whatever the app accepts is saved, can be corrected, and opens on another device", async () => {
    let seed = 20261230;
    const n = (max: number) => (seed = (seed * 48271) % 2147483647) % max;
    const pick = <T,>(xs: T[]) => xs[n(xs.length)];
    const words = ["", " ", "0", "__proto__", "Weekend 5", "Weekend 99999", "名前 🧳 é", "\"'\\ </b>", "x".repeat(5000), "null"];
    const money = () => fromInput(pick(["", "0", "-5", "abc", "0.0000001", "1e308", "99999999999999999999", "12.345", "1e-320"]), pick(["USD", "EUR"]));
    const dates = ["0002-01-24", "0202-12-31", "1999-02-28", "2027-01-24", "2027-05-24", "2028-02-29", "2037-05-24", "9999-12-31", "20270-05-24", "275759-01-01"];
    const day = (): [number, number] => [1 + n(12), 1 + n(31)];
    const clocks = [0, 5, Date.UTC(2027, 0), Date.UTC(2038, 0), Date.UTC(2099, 11), Date.UTC(2100, 0), Date.UTC(2500, 0), 8.6e15];
    const semester = () => ({
      start: pick(dates), end: pick(dates),
      breaks: Array.from({ length: n(4) }, (_, i) => ({ id: `b${i}`, label: pick(words), start: pick(dates), end: pick(dates), kind: pick(["special", "break", "post"] as const) })),
    });
    const act = () => {
      const s = store();
      const p = s.plans[s.activeId];
      const id = pick([...Object.keys(p.placements), ...p.slots!.map((x) => x.id), "w1"]);
      const next = semester();
      pick<() => unknown>([
        () => semesterIsValid(next) && s.regenerateSlotsFor(p.id, next),
        () => semesterIsValid(next) && s.regenerateSlotsFor(p.id, next),
        () => s.addStop(id, pick(["rome", "paris", "vienna"])),
        () => s.addStop(id, pick(["rome", "paris", "vienna"])),
        () => s.updateStop(id, 0, { nights: n(15), l: n(4), fd: n(3) }),
        () => s.toggleSig(id, 0, n(6)),
        () => s.setActual(id, pick(["tr", "lo", "fo", "ac"]), money()),
        () => s.setBudget(money()),
        () => s.setTravelersFor(id, 1 + n(20)),
        () => s.setDefaultTravelers(1 + n(20)),
        () => s.renamePlan(p.id, pick(words)),
        () => s.renameSlot(id, pick(words)),
        () => s.updateSlotNote(id, pick(words)),
        () => s.updateSlotDates(id, day(), day()),
        () => s.addSlot(pick(words), day(), day(), "special"),
        () => s.deleteSlot(id),
        () => s.switchPlan(s.duplicatePlan(p.id)),
        () => s.importPlans(parsePlanFile(JSON.stringify({ kind: "study-abroad-plan", version: 2, plan: { ...p, budget: pick([-1, 1e300, "5"]), home: pick(words) } }))),
      ])();
    };
    const contents = (x: Browser) =>
      Object.fromEntries(Object.values(x.state().plans).filter((p) => p.ownerId).map((p) => [p.id, copy({ ...planContent(p), deletedAutoSlots: p.deletedAutoSlots ?? [] })]));

    const clock = vi.spyOn(Date, "now");
    try {
      for (let round = 0; round < 25; round++) {
        for (let step = 0; step < 3; step++) {
          clock.mockReturnValue(pick(clocks)); // this device's clock can be anything
          await a.editAndSave(() => { for (let i = 0; i < 5; i++) act(); });
          expect(a.state().pendingSyncIds, `round ${round}`).toEqual([]);
        }
        const here = contents(a);
        await a.open();
        expect(contents(a), `reload, round ${round}`).toEqual(here);
        // corrected with a normal clock again
        clock.mockReturnValue(Date.UTC(2027, 1, 1, 0, round));
        await a.editAndSave(() => (store().regenerateSlotsFor(store().activeId, DEFAULT_SEMESTER), store().setBudget(round)));
        const other = browser(A);
        await other.open();
        expect(contents(other), `second device, round ${round}`).toEqual(contents(a));
        expect(active(a)).toMatchObject({ semester: DEFAULT_SEMESTER, budget: round });
        for (const x of [a, other]) expect([x.state().pendingSyncIds, notices(x)]).toEqual([[], []]);
        // a few plans are enough
        await a.editAndSave(() => { for (const p of Object.values(store().plans).slice(3)) if (p.id !== store().activeId && p.id !== ID) { store().deletePlan(p.id); a.sync.queueDelete(p.id); } });
      }
    } finally {
      clock.mockRestore();
    }
  }, 120000);

  it("no semester takes long to lay out, however odd its dates", () => {
    const started = performance.now();
    for (const [start, end] of [["2027-01-24", "20270-05-24"], ["0002-01-24", "2027-05-24"], ["1", "2"], ["", ""], ["2027-01-24", "275760-12-31"], ["275760-12-30", "275760-12-31"]]) {
      expect(generateSlots({ start, end, breaks: [{ id: "x", label: "x", start, end, kind: "break" }] }).length).toBeLessThan(400);
      expect(generateSlots({ start, end, breaks: [] }).length).toBeLessThan(400);
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("the database function", () => {
  beforeAll(async () => {
    const sql = readFileSync(MIGRATION, "utf8");
    await db.exec(`reset role; ${sql}\n${sql}`); // safe to run twice
  });
  const seen = async () => {
    await db.exec("reset role");
    return (await db.query<{ t: string }>(`select updated_at::text t from plans where id='${ID}'`)).rows[0].t;
  };
  const save = (t: string, name = "X") => `select * from save_plan_if_unchanged('${ID}','${name}','{}'::jsonb,'${t}')`;

  it("a save that lands in between makes ours read and merge again", async () => {
    b.opts.beforeSave = () => a.editAndSave(add("w3", "budapest"));
    await b.editAndSave(add("w5", "rome"));
    const s = await saved();
    expect([trips(s, "w3"), trips(s, "w5")]).toEqual([["budapest"], ["rome"]]);
    expect(b.saves()).toBe(2);
    expect(b.state().pendingSyncIds).toEqual([]);
  });

  it("gives up for now, keeping the edit, if that never stops", async () => {
    let n = 0;
    const again = async () => {
      await db.exec(`reset role; update plans set updated_at = updated_at + interval '1 second' where id='${ID}'`);
      if (n++ < 20) b.opts.beforeSave = again;
    };
    b.opts.beforeSave = again;
    await b.editAndSave(add("w5", "rome"));
    expect(b.saves()).toBe(5);
    expect([trips(b.plan(), "w5"), b.state().pendingSyncIds]).toEqual([["rome"], [ID]]);
  });

  it("saves once per copy read, for the owner and a collaborator", async () => {
    const t = await seen();
    expect((await asUser(db, A, save(t, "First"))).rows).toHaveLength(1);
    expect((await asUser(db, B, save(t, "Second"))).rows).toEqual([]);
    expect((await asUser(db, B, save(await seen(), "Third"))).rows).toMatchObject([{ name: "Third", last_edited_by: B, user_id: A }]);
  });

  it("refuses strangers and signed-out callers", async () => {
    const t = await seen();
    await expect(asUser(db, C, save(t))).rejects.toThrow(/Only the plan owner or a collaborator/);
    await expect(asUser(db, "", save(t))).rejects.toThrow(/Sign in first/);
    await db.exec("reset role; set role anon");
    await expect(db.query(save(t))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, A, `update plans set name='x'`)).rejects.toThrow(/permission denied/);
  });
});

it("every saved field of a plan takes part in the merge", () => {
  const base = planContent({ ...a.plan(), budget: 1, useLivePrices: false, defaultTravelers: 1, deletedAutoSlots: [] });
  const changed: PlanContent = {
    name: "New", home: "Rome", bag: "checked", budget: 2, placements: {}, useLivePrices: true, defaultTravelers: 4,
    semester: { ...DEFAULT_SEMESTER, end: "2027-05-25" }, slots: base.slots!.slice(1), deletedAutoSlots: [{ s: [1, 1], e: [1, 2] }],
  };
  expect(Object.keys(changed).sort()).toEqual(Object.keys(base).sort());
  for (const key of Object.keys(changed) as (keyof PlanContent)[]) {
    // the other side changes something else, so neither copy can be taken whole
    const other = key === "budget" ? { ...base, name: "Theirs" } : { ...base, budget: 5 };
    const mine = { ...base, ...(key === "slots" && { placements: {} }), [key]: changed[key] };
    expect(mergePlanContent(mine, other, { base }, () => {})[key], key).toEqual(changed[key]);
  }
});
