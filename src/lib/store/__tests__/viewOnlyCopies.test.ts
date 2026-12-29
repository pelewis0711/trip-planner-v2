import { afterAll, expect, it, vi } from "vitest";

// Compare copies an earlier version left in this browser, loaded by the real
// store from real (stubbed) browser storage.

const OTHER = "00000000-0000-0000-0000-000000000009";
const stop = { tripId: "rome", nights: 3, act: [], sig: [true], l: 1, fd: 1 };
const paid = { w1: { stops: [stop], travelers: 2, actual: { tr: 543, lo: null } }, w2: { stops: [stop] } };
const estimates = { w1: { stops: [stop], travelers: 2 }, w2: { stops: [stop] } };
const plan = (id: string, extra = {}) => ({
  id, name: "Spring", home: "Prague", bag: "cabin", budget: 876, placements: paid, slots: [], created: 1, updated: 5, ...extra,
});
const plans = () => ({
  mine: plan("mine"),
  theirs: plan("theirs", { readOnly: true }),
  empty: plan("empty", { readOnly: true, placements: {} }),
});

afterAll(() => vi.unstubAllGlobals());

async function open(version: number) {
  const saved = new Map([
    ["activePlan", JSON.stringify({ version, state: { plans: plans(), activeId: "mine", otherAccounts: { [OTHER]: { plans: plans(), activeId: "mine" } } } })],
  ]);
  const localStorage = {
    getItem: (k: string) => saved.get(k) ?? null,
    setItem: (k: string, v: string) => void saved.set(k, v),
    removeItem: (k: string) => void saved.delete(k),
  };
  vi.stubGlobal("window", { localStorage });
  vi.resetModules();
  const { usePlanStore } = await import("../plan");
  await Promise.resolve();
  return { state: usePlanStore.getState(), stored: JSON.parse(saved.get("activePlan")!).state };
}

it.each([5, 6])("removes budget and paid amounts from view-only copies, in memory and in storage (saved by version %i)", async (version) => {
  const { state, stored } = await open(version);
  for (const at of [state, stored]) {
    for (const saved of [at.plans, at.otherAccounts[OTHER].plans]) {
      expect(saved.mine).toMatchObject({ budget: 876, placements: paid });
      expect(saved.theirs).toMatchObject({ budget: null, readOnly: true, name: "Spring" });
      expect(saved.theirs.placements).toEqual(estimates);
      expect(saved.empty).toMatchObject({ budget: null, placements: {} });
    }
  }
});
