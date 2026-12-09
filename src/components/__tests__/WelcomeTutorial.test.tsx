// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import { useAuthStore } from "@/lib/store/auth";
import {
  REPLAY_TUTORIAL_EVENT,
  TUTORIAL_SECTIONS,
  tutorialStorageKey,
} from "@/lib/tutorial";
import WelcomeTutorial from "@/components/WelcomeTutorial";

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  dismiss: vi.fn(),
  replace: vi.fn(),
  pathname: "/",
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ replace: mocks.replace }),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));
vi.mock("@/lib/supabase/tutorial", () => ({
  fetchTutorialPreference: mocks.fetch,
  dismissTutorial: mocks.dismiss,
}));
let root: Root;
let container: HTMLDivElement;
const user = (id: string) => ({ id }) as User;
const show = () =>
  act(async () => {
    root.render(createElement(WelcomeTutorial));
  });
const text = () => container.textContent ?? "";
async function click(label: string) {
  const button = Array.from(container.querySelectorAll("button")).find(
    (b) => b.textContent === label,
  );
  expect(button, label).toBeTruthy();
  await act(async () => {
    button!.click();
  });
}
async function navigate(path: string) {
  mocks.pathname = path;
  await show();
}
async function replay(id = "account-a") {
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent(REPLAY_TUTORIAL_EVENT, { detail: id }),
    );
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  mocks.pathname = "/";
  mocks.fetch.mockResolvedValue({
    onboarded_at: "2026-12-01",
    tutorial_dismissed_at: null,
  });
  mocks.dismiss.mockResolvedValue(true);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  useAuthStore.setState({ user: user("account-a"), loading: false });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  mocks.replace.mockImplementation((href: string) => {
    mocks.pathname = href;
    root.render(createElement(WelcomeTutorial));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("welcome tutorial", () => {
  it("restores an offline dismissal after a reload and syncs it", async () => {
    localStorage.setItem(
      tutorialStorageKey("account-a"),
      JSON.stringify({ dismissedAt: "2026-12-02", synced: false }),
    );
    await show();
    expect(text()).toBe("");
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.dismiss).toHaveBeenCalledWith({}, "account-a", "2026-12-02");
  });
  it("can skip every section, including the final one", async () => {
    await show();
    await click("Start tutorial");
    for (const section of TUTORIAL_SECTIONS) {
      expect(mocks.pathname).toBe(section.href);
      await click("Skip this section");
    }
    expect(text()).toBe("");
    expect(mocks.dismiss).toHaveBeenCalledTimes(1);
  });
  it("closes and drops tour state on sign-out", async () => {
    await show();
    await click("Start tutorial");
    await act(async () => {
      useAuthStore.setState({ user: null });
    });
    expect(text()).toBe("");
    expect(mocks.dismiss).not.toHaveBeenCalled();
  });
  it("waits for sign-in and completed setup, and does not navigate until Start", async () => {
    useAuthStore.setState({ user: null });
    await show();
    expect(mocks.fetch).not.toHaveBeenCalled();
    useAuthStore.setState({ user: user("account-a") });
    mocks.fetch.mockResolvedValue({
      onboarded_at: null,
      tutorial_dismissed_at: null,
    });
    await show();
    expect(text()).toBe("");
    mocks.fetch.mockResolvedValue({
      onboarded_at: "2026-12-01",
      tutorial_dismissed_at: null,
    });
    await act(async () => {
      window.dispatchEvent(new Event("wherenext-setup-saved"));
    });
    expect(text()).toContain("Welcome to WhereNext");
    expect(mocks.replace).not.toHaveBeenCalled();
  });
  it("does not interrupt onboarding, shared links, invitations, or public pages", async () => {
    for (const path of [
      "/onboarding",
      "/login",
      "/welcome",
      "/privacy",
      "/shared/abc",
      "/groups/join/abc",
    ]) {
      await navigate(path);
      expect(text()).toBe("");
    }
    expect(mocks.fetch).not.toHaveBeenCalled();
    await navigate("/");
    expect(text()).toContain("Welcome to WhereNext");
  });
  it("keeps Next and Skip section distinct and supports Back", async () => {
    await show();
    await click("Start tutorial");
    expect(text()).toContain("Page 1 of 12 · Tip 1 of 2");
    await click("Show me how");
    expect(text()).toContain("Tip 2 of 2");
    await click("Back");
    await click("Skip this section");
    expect(mocks.pathname).toBe("/catalog");
    expect(text()).toContain("Page 2 of 12 · Tip 1 of 2");
    expect(mocks.dismiss).not.toHaveBeenCalled();
    await click("Back");
    expect(mocks.pathname).toBe("/");
    expect(text()).toContain("Tip 2 of 2");
  });
  it("finishes all main pages and remembers completion", async () => {
    await show();
    await click("Start tutorial");
    for (const [i, section] of TUTORIAL_SECTIONS.entries()) {
      expect(mocks.pathname).toBe(section.href);
      await click("Show me how");
      await click(
        i === TUTORIAL_SECTIONS.length - 1 ? "Finish tutorial" : "Next page",
      );
    }
    expect(text()).toBe("");
    expect(mocks.dismiss).toHaveBeenCalledWith(
      {},
      "account-a",
      expect.any(String),
    );
    await navigate("/calendar");
    expect(text()).toBe("");
  });
  it("closes immediately when skipped, even if saving fails; retries on reconnect", async () => {
    mocks.dismiss.mockRejectedValueOnce(new Error("offline"));
    await show();
    await click("Skip tutorial");
    expect(text()).toBe("");
    expect(
      JSON.parse(localStorage.getItem(tutorialStorageKey("account-a"))!).synced,
    ).toBe(false);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(
      JSON.parse(localStorage.getItem(tutorialStorageKey("account-a"))!).synced,
    ).toBe(true);
  });
  it("replays from Settings after skipping, and Escape closes it", async () => {
    await show();
    await click("Skip tutorial");
    await navigate("/settings");
    await replay();
    expect(text()).toContain("Welcome to WhereNext");
    await click("Start tutorial");
    await act(async () => {
      container
        .querySelector('[role="dialog"]')!
        .dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
        );
    });
    expect(text()).toBe("");
  });
  it("respects account completion on another device", async () => {
    mocks.fetch.mockResolvedValue({
      onboarded_at: "2026-12-01",
      tutorial_dismissed_at: "2026-12-02",
    });
    await show();
    expect(text()).toBe("");
    await replay();
    expect(text()).toContain("Welcome to WhereNext");
  });
  it("does not mistake a failed preference read for a new account", async () => {
    mocks.fetch.mockRejectedValue(new Error("offline"));
    await show();
    expect(text()).toBe("");
    await replay();
    expect(text()).toContain("Welcome to WhereNext");
  });
  it("isolates accounts and ignores late reads from the previous user", async () => {
    let resolveA!: (value: unknown) => void;
    mocks.fetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveA = resolve;
        }),
    );
    await show();
    await act(async () => {
      useAuthStore.setState({ user: user("account-b") });
    });
    await click("Skip tutorial");
    await act(async () => {
      resolveA({ onboarded_at: "2026-12-01", tutorial_dismissed_at: null });
    });
    expect(text()).toBe("");
    expect(localStorage.getItem(tutorialStorageKey("account-a"))).toBeNull();
    expect(mocks.dismiss).toHaveBeenCalledWith(
      {},
      "account-b",
      expect.any(String),
    );
    await replay("account-a");
    expect(text()).toBe("");
  });
  it("keeps working when browser storage is blocked", async () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    await show();
    await click("Skip tutorial");
    expect(text()).toBe("");
    expect(mocks.dismiss).toHaveBeenCalledTimes(1);
  });
  it("lets people explore without showing instructions for the wrong page", async () => {
    await show();
    await click("Start tutorial");
    await navigate("/plans");
    expect(text()).toContain("Exploring another page?");
    await click("Return to section");
    expect(mocks.pathname).toBe("/");
    expect(text()).toContain("Your semester at a glance");
  });
  it("dismisses an automatic tour across tabs, but keeps an explicit replay open", async () => {
    await show();
    localStorage.setItem(
      tutorialStorageKey("account-a"),
      JSON.stringify({ dismissedAt: "2026-12-02", synced: true }),
    );
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: tutorialStorageKey("account-a") }),
      );
    });
    expect(text()).toBe("");
    await replay();
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: tutorialStorageKey("account-a") }),
      );
    });
    expect(text()).toContain("Welcome to WhereNext");
  });
});
