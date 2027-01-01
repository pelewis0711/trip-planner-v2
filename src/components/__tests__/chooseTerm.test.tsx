// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OnboardingFlow, { EMPTY_ONBOARDING_DEFAULTS, type OnboardingResult, type OnboardingValues } from "@/components/onboarding/OnboardingFlow";
import SemesterPanel from "@/components/plans/SemesterPanel";
import SlotCard from "@/components/calendar/SlotCard";
import { smartDefaultSemester, type Term } from "@/lib/calc/onboarding";
import { describeTerm, generateSlots, type SemesterConfig } from "@/lib/calc/semester";
import { makeCtx } from "@/lib/calc/context";
import { usePlanStore, type Plan } from "@/lib/store/plan";

let root: Root;
let container: HTMLDivElement;
let result: OnboardingResult | undefined;
const answer = vi.fn<(question: string) => boolean>();

const click = (label: string) =>
  act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent!.trim().toLowerCase() === label.toLowerCase())!.click());
const type = (field: Element, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const dates = () => [...container.querySelectorAll<HTMLInputElement>("input[type=date]")];
const shown = () => [dates()[0].value, dates()[1].value];
const today = (date: string) => vi.setSystemTime(new Date(`${date}T12:00:00`));
const open = (initial: Partial<OnboardingValues> = {}, layout: "wizard" | "single-page" = "single-page") =>
  act(async () =>
    root.render(
      createElement(OnboardingFlow, {
        initial: { ...EMPTY_ONBOARDING_DEFAULTS, host: { city: "Prague", country: "Czechia", lat: 50, lon: 14 }, semester: smartDefaultSemester("spring"), ...initial },
        layout,
        submitLabel: "Save",
        onComplete: (r: OnboardingResult) => void (result = r),
      })
    )
  );
const pressed = () => container.querySelector("[aria-label=Term] [aria-pressed=true]")!.textContent;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("confirm", answer);
  answer.mockReset().mockReturnValue(true);
  result = undefined;
  usePlanStore.setState(usePlanStore.getInitialState(), true);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const TERMS: [string, Term, string, string, string][] = [
  ["2026-12-28", "fall", "2027-08-25", "2027-12-12", "Fall 2027"],
  ["2026-12-28", "spring", "2027-01-24", "2027-05-24", "Spring 2027"],
  ["2026-12-28", "winter", "2027-01-08", "2027-01-31", "Winter 2027"],
  ["2027-01-10", "fall", "2027-08-25", "2027-12-12", "Fall 2027"],
  ["2027-01-10", "spring", "2027-01-24", "2027-05-24", "Spring 2027"],
  ["2027-01-10", "winter", "2027-01-08", "2027-01-31", "Winter 2027"],
  ["2027-02-10", "winter", "2028-01-08", "2028-01-31", "Winter 2028"], // this year's is over
  ["2027-07-15", "fall", "2027-08-25", "2027-12-12", "Fall 2027"],
  ["2027-07-15", "spring", "2028-01-24", "2028-05-24", "Spring 2028"],
  ["2027-07-15", "winter", "2028-01-08", "2028-01-31", "Winter 2028"],
  ["2027-09-05", "fall", "2027-08-25", "2027-12-12", "Fall 2027"], // it has just begun
  ["2027-11-05", "fall", "2028-08-25", "2028-12-12", "Fall 2028"],
];

describe("choosing a term", () => {
  it.each(TERMS)("on %s, %s sets %s to %s", async (now, term, start, end, header) => {
    today(now);
    for (const layout of ["single-page", "wizard"] as const) {
      usePlanStore.setState(usePlanStore.getInitialState(), true);
      await act(async () => root.render(null));
      await open({ semester: smartDefaultSemester(term === "spring" ? "fall" : "spring"), term: term === "spring" ? "fall" : "spring" }, layout);
      if (layout === "wizard") await click("Next");
      await click(term);
      if (layout === "wizard") await click("Next");
      expect(shown()).toEqual([start, end]);
      await click("Save");
      expect(answer).not.toHaveBeenCalled(); // nothing of theirs to lose
      expect([result!.term, result!.semester.start, result!.semester.end]).toEqual([term, start, end]);

      usePlanStore.getState().setOnboardingDefaults("Prague", result!.semester, true, "USD");
      const plan = usePlanStore.getState().plans[usePlanStore.getState().activeId];
      const t = describeTerm(plan.semester)!;
      expect(`${t.season} ${t.year}`).toBe(header);
      const months = [Number(start.slice(5, 7)), Number(end.slice(5, 7))];
      expect(plan.slots!.filter((s) => s.kind === "weekend").length).toBeGreaterThan(1);
      expect(plan.slots!.every((s) => s.s[0] >= months[0] && s.e[0] <= months[1])).toBe(true);
    }
  });

  it("back and forth leaves nothing from the other term", async () => {
    today("2026-12-28");
    await open();
    for (const t of ["fall", "winter", "spring", "fall", "spring", "winter", "fall"]) await click(t);
    await click("Save");
    expect(result!.semester).toEqual({ ...smartDefaultSemester("fall"), leaveDay: "fri" });
  });

  it("asks before replacing dates or breaks the student entered", async () => {
    today("2026-12-28");
    await open();
    await click("Spring break"); // adds one
    const before = dates().map((d) => d.value);
    answer.mockReturnValue(false);
    await click("fall");
    expect(answer).toHaveBeenCalledWith(expect.stringContaining("Aug 25 to Dec 12, 2027"));
    expect(dates().map((d) => d.value)).toEqual(before);
    expect(pressed()).toBe("spring");
    answer.mockReturnValue(true);
    await click("fall");
    expect(shown()).toEqual(["2027-08-25", "2027-12-12"]);
    expect(dates()).toHaveLength(4); // only the days after finals are left
  });

  it("keeps the student's own dates when they're in that term already", async () => {
    today("2026-08-01");
    const own: SemesterConfig = { start: "2026-09-02", end: "2026-12-19", breaks: [] };
    await open({ semester: own });
    await click("fall");
    expect(answer).not.toHaveBeenCalled();
    expect([shown(), pressed()]).toEqual([[own.start, own.end], "fall"]);
  });

  it("puts right settings saved as Fall with the usual spring dates", async () => {
    today("2026-12-28");
    await open({ term: "fall", semester: smartDefaultSemester("spring", new Date(2026, 1, 1)) });
    await click("fall");
    expect(answer).not.toHaveBeenCalled();
    expect(shown()).toEqual(["2027-08-25", "2027-12-12"]);
  });

  it("starting over in a plan's semester dates stays in the plan's own term", async () => {
    today("2026-08-01");
    const semester: SemesterConfig = { start: "2026-09-02", end: "2026-12-19", breaks: [] };
    const plan: Plan = { id: "p", name: "P", home: "Prague", bag: "cabin", budget: null, placements: {}, semester, slots: generateSlots(semester), created: 1, updated: 1 };
    await act(async () => root.render(createElement(SemesterPanel, { plan, onClose: () => {} })));
    const over = [...document.querySelectorAll("button")].find((b) => b.textContent!.trim() === "Start over")!;
    await act(async () => over.click());
    expect([...document.querySelectorAll<HTMLInputElement>("input[type=date]")].slice(0, 2).map((d) => d.value)).toEqual(["2026-08-25", "2026-12-12"]);
  });
});

describe("a weekend's own dates", () => {
  const edit = async (slot: { s: [number, number]; e: [number, number] }) => {
    const save = vi.fn();
    await act(async () =>
      root.render(
        createElement(SlotCard, {
          slot: { id: "w1", label: "Weekend 1", kind: "weekend", date: "", ...slot },
          placement: undefined, ctx: makeCtx("Prague", "cabin"), travelers: 1, armed: false, editMode: true, year: 2027,
          onActivate() {}, onDropTrip() {}, onEdit() {}, onRemoveStop() {}, onUpdateDates: save,
        })
      )
    );
    return save;
  };

  it("can't end before it starts", async () => {
    const save = await edit({ s: [2, 27], e: [2, 28] });
    await type(dates()[0], "2027-03-06");
    expect(save).not.toHaveBeenCalled();
    expect(container.querySelector("[role=alert]")!.textContent).toContain("last day");
    await type(dates()[1], "2027-03-07");
    expect(save.mock.calls).toEqual([[[3, 6], [3, 7]]]);
    expect(container.querySelector("[role=alert]")).toBeNull();
  });

  it("can still go over New Year", async () => {
    const save = await edit({ s: [12, 28], e: [1, 3] });
    expect(container.querySelector("[role=alert]")).toBeNull();
    await type(dates()[1], "2027-01-04");
    expect(save.mock.calls).toEqual([[[12, 28], [1, 4]]]);
  });
});
