// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePlanStore, type Plan } from "@/lib/store/plan";
import SharingEnded from "@/components/SharingEnded";

let root: Root;
let container: HTMLDivElement;
const plan = (id: string, extra: Partial<Plan>): Plan => ({
  id, name: id, home: "Prague", bag: "cabin", budget: null, placements: {}, slots: [], created: 1, updated: 5, ...extra,
});
const click = (label: string) =>
  act(async () => [...container.querySelectorAll("button")].find((b) => b.textContent === label)!.click());

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  usePlanStore.setState({ plans: { mine: plan("mine", {}), Spring: plan("Spring", { ownerId: "o", sharingEnded: 5 }) }, activeId: "Spring" });
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(createElement(SharingEnded)));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it("tells the student once per plan, and keeping it makes it theirs", async () => {
  expect(container.querySelectorAll("[role=status]")).toHaveLength(1);
  expect(container.textContent).toContain("Spring is no longer shared with you");
  await click("Keep as my own plan");
  expect(container.textContent).toBe("");
  const kept = Object.values(usePlanStore.getState().plans).find((p) => p.name === "Spring")!;
  expect(kept.ownerId).toBeUndefined();
  expect(usePlanStore.getState().activeId).toBe(kept.id);
});

it("removes it only after a yes", async () => {
  const answer = vi.fn(() => false);
  vi.stubGlobal("confirm", answer);
  await click("Remove");
  expect(usePlanStore.getState().plans.Spring).toBeDefined();
  answer.mockReturnValue(true);
  await click("Remove");
  expect(Object.keys(usePlanStore.getState().plans)).toEqual(["mine"]);
});
