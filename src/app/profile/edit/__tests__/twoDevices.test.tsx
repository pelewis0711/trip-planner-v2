// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";
import { useAuthStore } from "@/lib/store/auth";
import { EMPTY_DRAFT, draftToColumns, type PublicProfileRow } from "@/lib/social/profile";
import EditProfilePage from "../page";

// One student, two devices. This form talks to a stand-in for the database
// table through the app's real load and save code; the "other device" writes
// straight to the table.
const db = vi.hoisted(() => ({
  row: null as null | Record<string, unknown>,
  offline: false,
  beforeWrite: null as null | (() => void),
  removed: [] as string[],
}));
const push = vi.hoisted(() => vi.fn());
let clock = 0;
const write = (columns: object) => {
  db.row = { ...db.row, ...columns, updated_at: `t${++clock}` };
};

vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({
  default: ({ children }: { children: React.ReactNode }) => createElement("a", {}, children),
}));
vi.mock("@/lib/social/avatar", () => ({ AvatarError: class extends Error {}, resizeAvatar: async () => new Blob(["x"], { type: "image/webp" }) }));
vi.mock("@/lib/supabase/settings", () => ({ fetchUserSettings: async () => null }));
vi.mock("@/lib/supabase/client", () => {
  const query = (kind: string, columns: object = {}) => {
    const where: [string, unknown][] = [];
    const run = async () => {
      if (db.offline) return { data: null, error: { message: "Failed to fetch" } };
      if (kind !== "select") {
        const first = db.beforeWrite;
        db.beforeWrite = null;
        first?.();
      }
      if (kind === "insert") {
        if (db.row) return { data: null, error: { code: "23505", message: "public_profiles_pkey" } };
        write(columns);
        return { data: db.row, error: null };
      }
      const hit = db.row && where.every(([k, v]) => db.row![k] === v);
      if (hit && kind === "update") write(columns);
      return { data: hit ? db.row : null, error: null };
    };
    const q = { eq: (k: string, v: unknown) => (where.push([k, v]), q), select: () => q, single: run, maybeSingle: run };
    return q;
  };
  return {
    createClient: () => ({
      rpc: async () => ({ data: true, error: null }),
      from: () => ({
        select: () => query("select"),
        update: (c: object) => query("update", c),
        insert: (c: object) => query("insert", c),
      }),
      storage: {
        from: () => ({
          upload: async () => ({ error: null }),
          remove: async (paths: string[]) => (db.removed.push(...paths), { error: null }),
          download: async () => ({ data: null, error: null }),
          createSignedUrl: async () => ({ data: null, error: null }),
        }),
      },
    }),
  };
});

const row = () => db.row as unknown as PublicProfileRow;
const base = { ...draftToColumns({ ...EMPTY_DRAFT, username: "sample", display_name: "Sample" }), id: "a", avatar_path: null, username_changed_at: null };
const account = () => ({ id: "a" }) as User;

let root: Root;
let container: HTMLDivElement;
const open = () => act(async () => root.render(createElement(EditProfilePage)));
const el = <T extends HTMLElement = HTMLInputElement>(s: string) => container.querySelector<T>(s)!;
const text = () => container.textContent!;
const notices = () => [...container.querySelectorAll("[data-conflict]")].map((n) => n.textContent!);
async function type(selector: string, value: string) {
  const input = el(selector);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function click(label: string) {
  const b = [...container.querySelectorAll("button")].find((x) => x.textContent === label || x.getAttribute("aria-label") === label);
  expect(b, label).toBeTruthy();
  await act(async () => b!.click());
}
/** The browser telling the page which notes are on screen, and time passing. */
const watching = new Set<{ el: Element; tell: (entries: object[]) => void }>();
const look = (visible = true, ms = 1000) =>
  act(async () => {
    const at = (height: number) => ({ height });
    for (const w of watching) w.tell([{ intersectionRect: at(visible ? 40 : 0), boundingClientRect: at(40), rootBounds: at(500) }]);
    await vi.advanceTimersByTimeAsync(ms);
  });
/** Save, having read whatever notes were already there. */
const save = async () => {
  await look();
  await click("Save changes");
};
/** Where the page moved to, checked as it happens. */
const scrolledTo: { text: string; usable: boolean }[] = [];
const pressed = (label: string) =>
  [...container.querySelectorAll("button")].find((x) => x.textContent === label)!.getAttribute("aria-pressed") === "true";

const returnToTab = () => act(async () => useAuthStore.setState({ user: account() }));
const reload = async () => {
  await act(async () => root.render(null));
  await open();
};
/** How this form finds out about the other device's save. */
const WAYS: [string, () => Promise<unknown>][] = [
  ["after a reload", reload],
  ["on returning to the tab", returnToTab],
  ["only when Save is pressed", save],
];

beforeEach(async () => {
  push.mockClear();
  sessionStorage.clear();
  db.row = null;
  db.offline = false;
  db.beforeWrite = null;
  db.removed = [];
  write(base);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  watching.clear();
  scrolledTo.length = 0;
  vi.stubGlobal("IntersectionObserver", class {
    mine = { el: null as unknown as Element, tell: this.tell };
    constructor(private tell: (entries: object[]) => void) { this.mine.tell = tell; }
    observe(target: Element) { this.mine.el = target; watching.add(this.mine); }
    disconnect() { watching.delete(this.mine); }
  });
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push({ text: this.textContent!, usable: this.isConnected && !this.closest("[inert]") });
  };
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.spyOn(console, "error").mockImplementation(() => {});
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
  useAuthStore.setState({ user: account(), loading: false });
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Single = {
  column: string;
  before: unknown;
  other: unknown;
  /** What the notice says the other device saved. */
  shown: string;
  mine: unknown;
  edit: () => Promise<unknown>;
  onScreen: () => boolean;
};
const box = (column: string, selector: string, [before, other, mine]: string[], shown = `“${other}”`): Single => ({
  column, before, other, shown, mine, edit: () => type(selector, mine), onScreen: () => el(selector).value === mine,
});
const FIELDS: Single[] = [
  box("bio", "#f-bio", ["Old", "Quick phone bio", "A long bio"]),
  box("display_name", "#f-name", ["Old", "Phone", "Laptop"]),
  box("username", "#f-user", ["sample", "phone.name", "laptop.name"], "“@phone.name”"),
  box("host_city", "#f-city", ["Rome", "Prague", "Vienna"]),
  box("host_university", "#f-host", ["Old U", "Phone U", "Laptop U"]),
  box("program", "#f-prog", ["CIEE", "CEA", "Direct"]),
  box("home_university", "#f-home", ["Old U", "Phone U", "Laptop U"]),
  { ...box("grad_year", "#f-grad", ["", "2028", "2029"]), before: null, other: 2028, mine: 2029 },
  box("abroad_start", "#f-start", ["2027-01-01", "2027-01-02", "2027-01-03"], "Abroad from"),
  box("abroad_end", "#f-end", ["2027-05-01", "2027-05-02", "2027-05-03"], "Until"),
  { column: "gender", before: null, other: "woman", shown: "“Woman”", mine: "man", edit: () => click("Man"), onScreen: () => pressed("Man") },
  { column: "budget_level", before: null, other: "moderate", shown: "“Moderate”", mine: "comfortable", edit: () => click("Comfortable"), onScreen: () => pressed("Comfortable") },
];

describe.each(WAYS)("the same field changed on both, found out %s", (_, findOut) => {
  it.each(FIELDS)("$column: keeps both in view, and saves mine only once I've seen that", async (f) => {
    write({ [f.column]: f.before });
    await open();
    await f.edit();
    write({ [f.column]: f.other });
    await findOut();
    expect(f.onScreen()).toBe(true);
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain(f.shown);
    expect(db.row![f.column]).toEqual(f.other);
    if (findOut !== save) {
      // The notice may be off screen, so the first Save points it out.
      await save();
      expect(db.row![f.column]).toEqual(f.other);
    }
    expect(text()).toContain("Some details were also changed on another device");
    expect(push).not.toHaveBeenCalled();
    await save();
    expect(db.row![f.column]).toEqual(f.mine);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it.each(FIELDS)("$column: one tap takes the saved version", async (f) => {
    write({ [f.column]: f.before });
    await open();
    await f.edit();
    write({ [f.column]: f.other });
    await findOut();
    await click("Use the saved version");
    expect(notices()).toEqual([]);
    expect(f.onScreen()).toBe(false);
    await save();
    expect(db.row![f.column]).toEqual(f.other);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("says so when it was deleted on the other device", async () => {
    write({ bio: "Private", host_city: "Rome" });
    await open();
    await type("#f-bio", "Private stuff");
    write({ bio: "", host_city: null });
    await findOut();
    expect(notices()).toEqual([expect.stringContaining("Removed on another device")]);
    expect(row().bio).toBe("");
    await click("Use the saved version");
    await save();
    expect(row()).toMatchObject({ bio: "", host_city: null });
  });

  it("treats gender and its description as one", async () => {
    write({ gender: "self_describe", gender_custom: "x" });
    await open();
    await type("[aria-label='Describe your gender']", "y");
    write({ gender: "woman", gender_custom: null });
    await findOut();
    expect(el("[aria-label='Describe your gender']").value).toBe("y");
    expect(notices()).toEqual([expect.stringContaining("“Woman”")]);
    await click("Use the saved version");
    expect(pressed("Woman")).toBe(true);
    await save();
    expect(row()).toMatchObject({ gender: "woman", gender_custom: null });
  });

  it("combines interests and languages, additions and removals", async () => {
    write({ travel_interests: ["museums", "nightlife"], languages: ["English", "French"] });
    await open();
    await click("Beaches");
    await click("Remove French");
    await type("[aria-label='Add a language']", "Czech");
    await click("Add");
    write({ travel_interests: ["museums", "hiking"], languages: ["English", "French", "Polish"] });
    await findOut();
    if (findOut !== save) await save();
    expect(notices()).toEqual([]);
    expect([...row().travel_interests].sort()).toEqual(["beaches", "hiking", "museums"]);
    expect(row().languages).toEqual(["English", "Czech", "Polish"]);
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("stops, dropping nothing, when the combined languages go over the limit", async () => {
    const nine = ["A", "B", "C", "D", "E", "F", "G", "H", "I"];
    write({ languages: nine });
    await open();
    await type("[aria-label='Add a language']", "Mine");
    await click("Add");
    write({ languages: [...nine, "Theirs"] });
    await findOut();
    if (findOut !== save) await save();
    expect(text()).toContain("10 languages at most.");
    expect(text()).toContain("Mine");
    expect(row().languages).toEqual([...nine, "Theirs"]);
    await click("Remove A");
    await save();
    expect(row().languages).toEqual([...nine.slice(1), "Mine", "Theirs"]);
  });

  it("combines own details when different ones changed", async () => {
    const [a, b] = [{ label: "Pet", value: "Cat" }, { label: "Food", value: "Rice" }];
    write({ custom_details: [a, b] });
    await open();
    await type("[aria-label='Detail 1 answer']", "Dog");
    const c = { label: "Song", value: "One" };
    write({ custom_details: [a, c] });
    await findOut();
    if (findOut !== save) await save();
    expect(row().custom_details).toEqual([{ label: "Pet", value: "Dog" }, c]);
  });

  it("asks when the same own detail was deleted there and edited here", async () => {
    write({ custom_details: [{ label: "Pet", value: "Cat" }] });
    await open();
    await type("[aria-label='Detail 1 answer']", "Dog");
    write({ custom_details: [] });
    await findOut();
    expect(el("[aria-label='Detail 1 answer']").value).toBe("Dog");
    expect(notices()).toHaveLength(1);
    // Typing on doesn't make the notice go away.
    await type("[aria-label='Detail 1 answer']", "Dogs");
    expect(notices()).toHaveLength(1);
    expect(row().custom_details).toEqual([]);
    await click("Use the saved version");
    await save();
    expect(row().custom_details).toEqual([]);
  });

  it("asks when the same own detail was edited on both", async () => {
    write({ custom_details: [{ label: "Pet", value: "Cat" }] });
    await open();
    await type("[aria-label='Detail 1 answer']", "Dog");
    write({ custom_details: [{ label: "Pet", value: "Fish" }] });
    await findOut();
    expect(notices()).toHaveLength(1);
    expect(el("[aria-label='Detail 1 answer']").value).toBe("Dog");
    expect(el("[aria-label='Detail 2 answer']").value).toBe("Fish");
    expect(row().custom_details).toEqual([{ label: "Pet", value: "Fish" }]);
  });

  it("says nothing when both made the same change", async () => {
    await open();
    await type("#f-bio", "Same");
    write({ bio: "Same" });
    await findOut();
    expect(notices()).toEqual([]);
  });
});

describe("changing things while your profile can't load", () => {
  const offlineReload = async () => {
    db.offline = true;
    await reload();
  };
  const backOnline = async () => {
    db.offline = false;
    await returnToTab();
    await save();
  };
  const addLanguage = async (l: string) => {
    await type("[aria-label='Add a language']", l);
    await click("Add");
  };
  const [a, b] = [{ label: "Pet", value: "Cat" }, { label: "Food", value: "Rice" }];
  const addDetail = async () => {
    const n = container.querySelectorAll("[aria-label$=' answer']").length + 1;
    await click("+ Add your own detail");
    await type(`[aria-label='Detail ${n} label']`, "Song");
    await type(`[aria-label='Detail ${n} answer']`, "One");
  };
  const song = { label: "Song", value: "One" };

  it.each([1, 2])("keeps a removed interest removed (%i failed loads)", async (loads) => {
    write({ travel_interests: ["museums", "nightlife"] });
    await open();
    await click("Nightlife");
    for (let i = 0; i < loads; i++) await offlineReload();
    expect(pressed("Museums")).toBe(true);
    await click("Beaches");
    await backOnline();
    expect(row().travel_interests).toEqual(["museums", "beaches"]);
  });

  it("keeps a removed language removed", async () => {
    write({ languages: ["English", "French"] });
    await open();
    await click("Remove French");
    await offlineReload();
    await addLanguage("Czech");
    await backOnline();
    expect(row().languages).toEqual(["English", "Czech"]);
  });

  it("keeps a removed own detail removed", async () => {
    write({ custom_details: [a, b] });
    await open();
    await click("Remove detail 2");
    await offlineReload();
    await addDetail();
    await backOnline();
    expect(row().custom_details).toEqual([a, song]);
  });

  it("doesn't bring back the old version of an edited own detail", async () => {
    write({ custom_details: [a] });
    await open();
    await type("[aria-label='Detail 1 answer']", "Dog");
    await offlineReload();
    await addDetail();
    await backOnline();
    expect(row().custom_details).toEqual([{ label: "Pet", value: "Dog" }, song]);
  });

  it("still asks about an own detail also changed on the other device", async () => {
    write({ custom_details: [a] });
    await open();
    await type("[aria-label='Detail 1 answer']", "Dog");
    await offlineReload();
    await addDetail();
    write({ custom_details: [{ label: "Pet", value: "Fish" }] });
    await backOnline();
    expect(notices()).toHaveLength(1);
    expect(row().custom_details).toEqual([{ label: "Pet", value: "Fish" }]);
  });

  it("keeps a removal after tapping something on and off again", async () => {
    write({ travel_interests: ["nightlife"] });
    await open();
    await click("Nightlife");
    await offlineReload();
    await click("Beaches");
    await click("Beaches");
    await backOnline();
    expect(row().travel_interests).toEqual([]);
  });

  it("keeps a cleared box cleared after typing in it and erasing", async () => {
    write({ program: "CIEE" });
    await open();
    await type("#f-prog", "");
    await offlineReload();
    await type("#f-prog", "x");
    await type("#f-prog", "");
    await backOnline();
    expect(row().program).toBeNull();
  });

  it("keeps a cleared choice cleared after tapping one on and off", async () => {
    write({ gender: "woman" });
    await open();
    await click("Woman");
    await offlineReload();
    await click("Man");
    await click("Man");
    await backOnline();
    expect(row().gender).toBeNull();
  });

  it("leaves a saved box alone when it was only typed in and erased", async () => {
    write({ program: "CIEE" });
    db.offline = true;
    await open();
    await type("#f-prog", "x");
    await type("#f-prog", "");
    await backOnline();
    expect(row().program).toBe("CIEE");
  });
});

describe("photos", () => {
  const pick = async () => {
    const input = el("input[type=file]");
    Object.defineProperty(input, "files", { value: [new File(["x"], "me.png")], configurable: true });
    await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  };
  it.each(WAYS.slice(1))("asks before replacing one saved on the other device, found out %s", async (_, findOut) => {
    await open();
    await pick();
    write({ avatar_path: "a/phone.webp" });
    await findOut();
    expect(notices()).toEqual([expect.stringContaining("photo")]);
    if (findOut !== save) await save();
    expect(row().avatar_path).toBe("a/phone.webp");
    expect(db.removed).not.toContain("a/phone.webp");
    await click("Use the saved version");
    await save();
    expect(row().avatar_path).toBe("a/phone.webp");
    expect(db.removed).not.toContain("a/phone.webp");
  });
});

describe("saving", () => {
  it("notices a save that lands at the very last moment", async () => {
    write({ bio: "Old" });
    await open();
    await type("#f-bio", "Mine");
    db.beforeWrite = () => write({ bio: "Theirs" });
    await save();
    expect(row().bio).toBe("Theirs");
    expect(notices()).toHaveLength(1);
  });

  it("asks again if the other device changes it again after I've seen it", async () => {
    write({ bio: "Old" });
    await open();
    await type("#f-bio", "Mine");
    write({ bio: "Theirs" });
    await save();
    write({ bio: "Theirs, again" });
    await save();
    expect(row().bio).toBe("Theirs, again");
    expect(notices()[0]).toContain("Theirs, again");
    await save();
    expect(row().bio).toBe("Mine");
  });

  it("doesn't undo a different field, and keeps typing when offline", async () => {
    write({ bio: "Old", program: "CIEE" });
    await open();
    await type("#f-prog", "CEA");
    write({ bio: "New" });
    db.offline = true;
    await save();
    expect(text()).toContain("Couldn't save");
    expect(el("#f-prog").value).toBe("CEA");
    db.offline = false;
    await save();
    expect(row()).toMatchObject({ bio: "New", program: "CEA" });
  });

  it("asks if the profile was created on the other device first", async () => {
    db.row = null;
    await open();
    await type("#f-name", "Ada");
    await type("#f-user", "ada.l");
    await type("#f-bio", "Mine");
    await act(async () => el("input[type=checkbox]").click());
    write({ ...base, display_name: "Ada", username: "ada.l", bio: "Theirs" });
    await click("Create profile");
    expect(row().bio).toBe("Theirs");
    expect(el("#f-bio").value).toBe("Mine");
    expect(notices()).toHaveLength(1);
    await save();
    expect(row().bio).toBe("Mine");
  });
});

describe("when Save stops", () => {
  const clash = async () => {
    write({ bio: "Old" });
    await open();
    await type("#f-bio", "Mine");
    write({ bio: "Theirs" });
  };
  /** The message right after the title row that holds the top Save button. */
  const besideTopSave = () => el("h1").parentElement!.nextElementSibling!;

  it.each(["Save", "Save changes"])("goes to the note, from the %s button", async (button) => {
    await clash();
    await click(button);
    expect(scrolledTo).toEqual([{ text: expect.stringContaining("“Theirs”"), usable: true }]);
    expect(document.activeElement!.textContent).toContain("“Theirs”");
    expect(besideTopSave().getAttribute("role")).toBe("alert");
    expect(besideTopSave().textContent).toContain("Not saved.");
    expect(el("button.w-full").previousElementSibling!.textContent).toContain("Not saved.");
  });

  it("never saves over the other device until the note has really been on screen", async () => {
    await clash();
    await click("Save");
    await click("Save");
    await look(false);
    await click("Save");
    await look(true, 300); // a double tap, or scrolling past
    await look(false);
    await click("Save");
    expect(row().bio).toBe("Theirs");
    expect(scrolledTo).toHaveLength(4);
    await look();
    await click("Save");
    expect(row().bio).toBe("Mine");
  });

  it("shows each note in turn when there are several", async () => {
    write({ bio: "Old", program: "CIEE" });
    await open();
    await type("#f-bio", "Mine");
    await type("#f-prog", "Mine too");
    write({ bio: "Theirs", program: "CEA" });
    await click("Save");
    expect(scrolledTo.at(-1)!.text).toContain("“CEA”");
    const bio = [...watching].filter((w) => w.el.textContent!.includes("“Theirs”"));
    bio.forEach((w) => watching.delete(w)); // still below the screen
    await look();
    await click("Save");
    expect(scrolledTo.at(-1)!.text).toContain("“Theirs”");
    expect(row()).toMatchObject({ bio: "Theirs", program: "CEA" });
    bio.forEach((w) => watching.add(w));
    await look();
    await click("Save");
    expect(row()).toMatchObject({ bio: "Mine", program: "Mine too" });
  });

  it("goes to the first ordinary error too, every time", async () => {
    await open();
    await type("#f-grad", "20");
    await type("#f-name", "");
    await click("Save");
    expect(scrolledTo).toEqual([{ text: "Add your name.", usable: true }]);
    expect(document.activeElement!.textContent).toBe("Add your name.");
    expect(besideTopSave().textContent).toContain("Not saved.");
    await type("#f-name", "Ada");
    await click("Save");
    expect(document.activeElement!.textContent).toBe("Use a 4-digit year.");
  });

  it("stays put when there's nothing on the form to fix", async () => {
    await open();
    await type("#f-bio", "Hi");
    db.offline = true;
    await click("Save");
    expect(scrolledTo).toEqual([]);
    expect(besideTopSave().textContent).toContain("Couldn't save");
  });
});
