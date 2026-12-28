// @vitest-environment jsdom
import { act, createElement, type ComponentType } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import AuthSync from "@/components/AuthSync";
import { useAuthStore } from "@/lib/store/auth";
import { EMPTY_DRAFT, draftToColumns, type PublicProfileRow } from "@/lib/social/profile";
import DeleteAccountPage from "@/app/settings/delete-account/page";
import EditProfilePage from "../page";

const mocks = vi.hoisted(() => ({
  fetchOwnProfile: vi.fn(),
  saveOwnProfile: vi.fn(),
  update: vi.fn(),
  authEvent: null as null | ((event: string, session: unknown) => void),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({
  default: ({ href, onClick, children }: { href: string; onClick?: () => void; children: React.ReactNode }) =>
    createElement("a", { href, onClick: (e: Event) => { e.preventDefault(); onClick?.(); } }, children),
}));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    auth: {
      getSession: () => new Promise(() => {}),
      onAuthStateChange: (fn: (event: string, session: unknown) => void) => {
        mocks.authEvent = fn;
        return { data: { subscription: { unsubscribe() {} } } };
      },
      signOut: async () => {},
    },
    // What the real saveOwnProfile() sends.
    from: () => ({
      update: (columns: object) => {
        mocks.update(columns);
        return { eq: () => ({ select: () => ({ single: async () => ({ data: saved(columns), error: null }) }) }) };
      },
      select: () => ({ eq: () => ({ single: async () => ({ data: saved(), error: null }) }) }),
    }),
  }),
}));
vi.mock("@/lib/supabase/settings", () => ({ fetchUserSettings: async () => null }));
vi.mock("@/lib/supabase/social", () => ({
  fetchOwnProfile: mocks.fetchOwnProfile,
  saveOwnProfile: mocks.saveOwnProfile,
  isUsernameAvailable: async () => true,
  removeAvatarFile: vi.fn(),
  uploadAvatar: vi.fn(),
}));

const account = (id: string) => ({ id }) as User;
const saved = (over: Partial<PublicProfileRow> = {}) =>
  ({
    ...draftToColumns({ ...EMPTY_DRAFT, username: "sample", display_name: "Sample" }),
    id: "a",
    avatar_path: null,
    username_changed_at: null,
    ...over,
  }) as PublicProfileRow;

let root: Root;
let container: HTMLDivElement;
async function open(page: ComponentType = EditProfilePage) {
  await act(async () => root.render(createElement(page)));
}
/** Another page, as when following a link or pressing Back; the form is gone. */
const leave = () => act(async () => root.render(null));
async function leaveAndReturn() {
  await leave();
  await open();
}
/** What the sign-in library does when you switch back to the tab. */
const returnToTab = () => act(async () => useAuthStore.setState({ user: account("a") }));
const field = (selector: string) => container.querySelector<HTMLInputElement>(selector)!;
async function type(selector: string, value: string) {
  const el = field(selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(label: string) {
  const all = [...container.querySelectorAll<HTMLElement>("button, a")];
  const el = all.find((b) => b.textContent === label) ?? all.find((b) => b.textContent!.includes(label));
  expect(el, label).toBeTruthy();
  await act(async () => el!.click());
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.fetchOwnProfile.mockResolvedValue(null);
  mocks.saveOwnProfile.mockResolvedValue({ ok: true, row: saved() });
  useAuthStore.setState({ user: account("a"), loading: false });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("typing on the profile form", () => {
  it("is still there after leaving, when creating a profile", async () => {
    await open();
    await type("#f-name", "Ada");
    await type("#f-user", "ada.l");
    await type("#f-bio", "Trains and museums");
    await type("[aria-label='Add a language']", "Cze");
    await click("Privacy & visibility");
    await leaveAndReturn();
    expect(field("#f-name").value).toBe("Ada");
    expect(field("#f-user").value).toBe("ada.l");
    expect(field("#f-bio").value).toBe("Trains and museums");
    expect(field("[aria-label='Add a language']").value).toBe("Cze");
  });

  it("is still there after leaving, when editing a profile", async () => {
    mocks.fetchOwnProfile.mockImplementation(async () => saved({ languages: ["English"] }));
    await open();
    await type("#f-bio", "New bio");
    await type("[aria-label='Add a language']", "Czech");
    await click("Add");
    await leaveAndReturn();
    expect(field("#f-bio").value).toBe("New bio");
    expect(container.textContent).toContain("Czech");
    expect(field("[aria-label='Add a language']").value).toBe("");
  });

  it("never ticks the 18+ box for you", async () => {
    await open();
    await type("#f-bio", "Hi");
    await act(async () => field("input[type=checkbox]").click());
    expect(field("input[type=checkbox]").checked).toBe(true);
    await leaveAndReturn();
    expect(field("#f-bio").value).toBe("Hi");
    expect(field("input[type=checkbox]").checked).toBe(false);
  });

  it("never shows for another account, even one that takes over the open page", async () => {
    await open();
    await type("#f-bio", "Private to a");
    await act(async () => field("input[type=checkbox]").click());
    await act(async () => useAuthStore.setState({ user: account("b") }));
    expect(field("#f-bio").value).toBe("");
    expect(field("input[type=checkbox]").checked).toBe(false);
    await leaveAndReturn();
    expect(field("#f-bio").value).toBe("");
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain("Private to a");
  });

  it("doesn't cover up something saved since on another device", async () => {
    mocks.fetchOwnProfile.mockResolvedValue(saved({ bio: "Old", program: "CIEE" }));
    await open();
    await type("#f-bio", "Typed here");
    await type("#f-prog", "CEA");
    await leave();
    mocks.fetchOwnProfile.mockResolvedValue(saved({ bio: "Saved on phone", program: "CIEE", host_city: "Prague" }));
    await open();
    expect(field("#f-bio").value).toBe("Saved on phone");
    expect(field("#f-city").value).toBe("Prague");
    expect(field("#f-prog").value).toBe("CEA");
  });

  it("doesn't blank a saved profile after the form opened without a connection", async () => {
    // A failed load looks like "no profile yet", so the form is empty.
    await open();
    await type("#f-prog", "CEA");
    await leave();
    mocks.fetchOwnProfile.mockResolvedValue(saved({ bio: "My saved bio" }));
    await open();
    expect(field("#f-bio").value).toBe("My saved bio");
    expect(field("#f-prog").value).toBe("CEA");
  });

  it("still works when the browser blocks storage", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    await open();
    await type("#f-bio", "Hi");
    expect(field("#f-bio").value).toBe("Hi");
  });
});

describe("a form left open while you switch to another tab or device", () => {
  it("keeps typing and picks up what was saved elsewhere", async () => {
    mocks.fetchOwnProfile.mockResolvedValue(saved({ bio: "Old", host_city: "Prague" }));
    await open();
    await type("#f-prog", "CEA");
    await type("[aria-label='Add a language']", "Cze");
    mocks.fetchOwnProfile.mockResolvedValue(saved({ bio: "Saved on phone", host_city: null }));
    await returnToTab();
    expect(field("#f-bio").value).toBe("Saved on phone");
    expect(field("#f-city").value).toBe("");
    expect(field("#f-prog").value).toBe("CEA");
    expect(field("[aria-label='Add a language']").value).toBe("Cze");
  });

  it("keeps typing when the browser blocks storage", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new Error("blocked");
    });
    mocks.fetchOwnProfile.mockImplementation(async () => saved());
    await open();
    await type("#f-bio", "Half a sentence");
    await returnToTab();
    expect(field("#f-bio").value).toBe("Half a sentence");
  });

  it("keeps typing on a profile that isn't created yet", async () => {
    await open();
    await type("#f-bio", "Half a sentence");
    await act(async () => field("input[type=checkbox]").click());
    await returnToTab();
    expect(field("#f-bio").value).toBe("Half a sentence");
    expect(field("input[type=checkbox]").checked).toBe(true);
  });

  it("keeps the form as it was when there's no connection on return", async () => {
    mocks.fetchOwnProfile.mockResolvedValueOnce(saved({ bio: "Mine" }));
    await open();
    await type("#f-prog", "CEA");
    await returnToTab(); // the load fails, which looks like "no profile"
    expect(field("h1").textContent).toBe("Edit profile");
    expect(field("#f-bio").value).toBe("Mine");
    expect(field("#f-prog").value).toBe("CEA");
  });

  it("shows the saved profile once the connection is back", async () => {
    await open();
    expect(field("h1").textContent).toBe("Create your profile");
    await type("#f-prog", "CEA");
    mocks.fetchOwnProfile.mockResolvedValue(saved({ bio: "My saved bio" }));
    await returnToTab();
    expect(field("h1").textContent).toBe("Edit profile");
    expect(field("#f-bio").value).toBe("My saved bio");
    expect(field("#f-prog").value).toBe("CEA");
  });

  it("puts typing back when the form reopened without a connection, then got one", async () => {
    mocks.fetchOwnProfile.mockResolvedValueOnce(saved({ bio: "Old" }));
    await open();
    await type("#f-bio", "New bio");
    await leaveAndReturn(); // the load fails
    expect(field("#f-bio").value).toBe("");
    mocks.fetchOwnProfile.mockResolvedValue(saved({ bio: "Old" }));
    await returnToTab();
    expect(field("#f-bio").value).toBe("New bio");
  });

  it("saves only what was changed here, even if the tab never noticed the other save", async () => {
    const real = await vi.importActual<typeof import("@/lib/supabase/social")>("@/lib/supabase/social");
    mocks.saveOwnProfile.mockImplementation(real.saveOwnProfile);
    mocks.fetchOwnProfile.mockImplementation(async () => saved({ bio: "Deleted on phone since", gender: "self_describe", gender_custom: "x" }));
    await open();
    await type("#f-prog", "CEA");
    await click("Save changes");
    expect(mocks.update.mock.calls).toEqual([[{ program: "CEA" }]]);
    // These two are checked together by the database, so they go together.
    await leaveAndReturn();
    await type("[aria-label='Describe your gender']", "y");
    await click("Save changes");
    expect(mocks.update).toHaveBeenLastCalledWith({ gender: "self_describe", gender_custom: "y" });
    // Nothing changed: nothing is written, and Save still works.
    await leaveAndReturn();
    await click("Save changes");
    expect(mocks.update).toHaveBeenCalledTimes(2);
    expect(container.textContent).not.toContain("Couldn't");
  });
});

describe("the kept typing is thrown away", () => {
  beforeEach(async () => {
    mocks.fetchOwnProfile.mockImplementation(async () => saved());
    await open();
    await type("#f-bio", "Unsaved");
    expect(JSON.stringify({ ...sessionStorage })).toContain("Unsaved");
  });
  const expectGone = async () => {
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain("Unsaved");
    await leaveAndReturn();
    expect(field("#f-bio").value).toBe("");
  };

  it("after saving", async () => {
    await click("Save changes");
    expect(mocks.saveOwnProfile).toHaveBeenCalledTimes(1);
    await expectGone();
  });

  it("on Cancel", async () => {
    await click("Cancel");
    await expectGone();
  });

  it("on sign-out, including one in another tab", async () => {
    await open(AuthSync);
    await act(async () => mocks.authEvent!("SIGNED_OUT", null));
    useAuthStore.setState({ user: account("a") });
    await expectGone();
  });

  it("when the account is deleted", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"));
    await open(DeleteAccountPage);
    await type("#confirm", "DELETE");
    await click("Delete my account");
    await expectGone();
  });

  it("but not when saving fails", async () => {
    mocks.saveOwnProfile.mockResolvedValue({ ok: false, error: { message: "Failed to fetch" } });
    await click("Save changes");
    await leaveAndReturn();
    expect(field("#f-bio").value).toBe("Unsaved");
  });
});
