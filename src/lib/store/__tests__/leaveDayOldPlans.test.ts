import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_SEMESTER, generateSlots, type LeaveDay } from "@/lib/calc/semester";
import { SEARCH_CITY } from "@/lib/calc/searchCity";
import { TRIPS } from "@/data/trips";
import { rowToOnboardingValues, type UserSettingsRow } from "@/lib/supabase/settings";
import { usePlanStore, type Plan } from "@/lib/store/plan";

const initial = usePlanStore.getInitialState();
const store = () => usePlanStore.getState();
const plan = () => store().plans[store().activeId];
const stop = (tripId: string, nights: number) => ({ tripId, nights, act: [], sig: [], l: 1, fd: 1 });

beforeEach(() => usePlanStore.setState(initial, true));

describe("choosing a leave day on an older plan with trips saved in breaks", () => {
  const saved = (): Plan => ({
    id: "old",
    name: "My spring",
    home: "Prague",
    bag: "cabin",
    budget: 3000,
    semester: DEFAULT_SEMESTER,
    slots: generateSlots(DEFAULT_SEMESTER),
    deletedAutoSlots: [],
    created: 1,
    updated: 1,
    placements: {
      cb_brk: { stops: [stop("barcelona", 4), stop("rome", 3)], travelers: 2 },
      cb_post: { stops: [stop("athens", 3)] },
    },
  });

  // A break takes over the free days before it, so its first day can move earlier.
  it.each<[LeaveDay, string, string]>([
    ["thu", "Mar 25–Apr 4", "May 13–24"],
    ["fri", "Mar 26–Apr 4", "May 14–24"],
    ["sat", "Mar 26–Apr 4", "May 15–24"],
  ])("keeps every trip, night and traveler in its break (%s)", (leaveDay, spring, post) => {
    usePlanStore.setState({ plans: { old: saved() }, activeId: "old" });
    store().regenerateSlotsFor("old", { ...DEFAULT_SEMESTER, leaveDay });
    const dates = (id: string) => plan().slots!.find((s) => s.id === id)?.date;
    expect(plan().placements).toEqual(saved().placements);
    expect([dates("cb_brk"), dates("cb_post")]).toEqual([spring, post]);
  });
});

describe("account settings saved before there was a leave day", () => {
  const row = (leaveDay?: LeaveDay): UserSettingsRow => ({
    id: "u",
    home_city: "Prague",
    home_country: "Czechia",
    home_lat: 50.08,
    home_lon: 14.44,
    host_university: null,
    home_university: null,
    term: "spring",
    default_semester: leaveDay ? { ...DEFAULT_SEMESTER, leaveDay } : DEFAULT_SEMESTER,
    studying_in_europe: true,
    currency: "USD",
    onboarded_at: null,
    updated_at: "",
  });

  // what signing in does with the saved settings
  const signIn = (r: UserSettingsRow) => {
    const v = rowToOnboardingValues(r);
    store().setOnboardingDefaults(v.host.city, v.semester, v.studyingInEurope, v.currency);
    return plan().slots!.find((s) => s.id === "w1")!.date;
  };

  it("fills a blank plan with the same Friday weekends as a new plan", () => {
    expect(signIn(row())).toBe("Jan 29–31");
    const filled = plan().slots;
    store().newPlan();
    expect(plan().slots).toEqual(filled);
  });

  it("keeps a leave day that was chosen", () => {
    expect(signIn(row("thu"))).toBe("Jan 28–31");
  });

  it("does not move the weekends of a plan that already has dates", () => {
    store().setOnboardingDefaults("Prague", DEFAULT_SEMESTER, true, "USD");
    expect(signIn(row())).toBe("Jan 30–31");
  });
});

it("every booking-site spelling belongs to a trip in the catalog", () => {
  const names = new Set(TRIPS.map((t) => t.n));
  expect(Object.keys(SEARCH_CITY).filter((k) => !names.has(k))).toEqual([]);
});
