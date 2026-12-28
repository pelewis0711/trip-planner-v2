import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchVisibleNames, personLabel } from "../profiles";

// The client side of names on shared plans, plus source-level guards. The
// database side runs against the real migrations in sharedNames.test.ts.

type Result = { data?: { id: string; display_name: string }[]; error?: { message: string } };

function fakeClient(result: Result | Error) {
  const calls: unknown[][] = [];
  const client = {
    rpc: (...args: unknown[]) => {
      calls.push(args);
      return result instanceof Error ? Promise.reject(result) : Promise.resolve(result);
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe("fetchVisibleNames", () => {
  it("never asks when there's nobody else to look up", async () => {
    const { client, calls } = fakeClient({ data: [] });
    expect((await fetchVisibleNames(client, [], null)).size).toBe(0);
    expect([...(await fetchVisibleNames(client, ["me", null], "me"))]).toEqual([["me", "You"]]);
    expect(calls).toEqual([]);
  });

  it("de-duplicates ids and drops empty ones", async () => {
    const { client, calls } = fakeClient({ data: [] });
    await fetchVisibleNames(client, ["a", "a", "", null, "me", "b"], "me");
    expect(calls).toEqual([["get_visible_names", { p_ids: ["a", "b"] }]]);
  });

  it("maps ids to names and leaves out anyone withheld", async () => {
    const { client } = fakeClient({ data: [{ id: "a", display_name: "Ana" }] });
    const names = await fetchVisibleNames(client, ["a", "b"], null);
    expect([...names]).toEqual([["a", "Ana"]]);
  });

  it("leaves out a profile name that is an email address", async () => {
    const { client } = fakeClient({ data: [{ id: "a", display_name: "a@x.edu" }] });
    expect((await fetchVisibleNames(client, ["a"], null)).size).toBe(0);
  });

  it.each([
    ["refused or not there yet", { error: { message: "denied" } }],
    ["offline", new Error("Failed to fetch")],
  ])("is empty instead of throwing when the lookup is %s", async (_, result) => {
    expect((await fetchVisibleNames(fakeClient(result).client, ["a"], null)).size).toBe(0);
  });
});

describe("personLabel", () => {
  const plan = { ownerId: "o", collaboratorIds: ["a", "b"] };
  const names = new Map([["b", "Bea"]]);
  it.each([
    ["b", "Bea"],
    ["o", "Plan owner"],
    ["a", "Collaborator 1"],
    ["left", "A collaborator"],
  ])("%s -> %s", (id, label) => expect(personLabel(id, names, plan)).toBe(label));
  it("doesn't number an only collaborator", () => {
    expect(personLabel("a", names, { ownerId: "o", collaboratorIds: ["a"] })).toBe("A collaborator");
  });
});

// ---------------------------------------------------------------------------
// Regression guards. These read the real files -- cheap insurance that the
// permissive policy doesn't come back and the share page doesn't quietly go
// back to reading the profiles table directly.
// ---------------------------------------------------------------------------

const root = process.cwd();
const migration = readFileSync(join(root, "supabase/migrations/0009_lock_down_profiles.sql"), "utf8");
const sharePage = readFileSync(join(root, "src/app/shared/[token]/page.tsx"), "utf8");

describe("pre-launch: profiles table is not world-readable", () => {
  it("0009 drops the permissive policy from 0002", () => {
    expect(migration).toContain('drop policy if exists "Authenticated users can view profiles" on profiles');
  });

  it("the replacement policy is scoped to self or shared-plan members, not using (true)", () => {
    const policy = migration.slice(migration.indexOf('create policy "Users can view own and shared-plan profiles"'));
    const body = policy.slice(0, policy.indexOf(";"));
    expect(body).toContain("id = auth.uid()");
    expect(body).toContain("shares_plan_with(id)");
    expect(body.replace(/\s+/g, " ")).not.toContain("using ( true )");
    expect(body).not.toMatch(/using\s*\(\s*true\s*\)/);
  });

  it("keeps the policy scoped to authenticated, so signed-out visitors still see nothing", () => {
    const policy = migration.slice(migration.indexOf('create policy "Users can view own and shared-plan profiles"'));
    expect(policy.slice(0, policy.indexOf(";"))).toContain("to authenticated");
  });

  // Postgres grants EXECUTE to PUBLIC by default and Supabase's anon role
  // inherits it, so the revoke is what actually keeps anon out -- not the grant.
  it("revokes the new functions from public/anon before granting to authenticated", () => {
    expect(migration).toContain("revoke execute on function public.shares_plan_with(uuid) from public, anon");
    expect(migration).toContain(
      "revoke execute on function public.get_shared_plan_owner_email(text) from public, anon"
    );
    expect(migration).toContain("grant execute on function public.get_shared_plan_owner_email(text) to authenticated");
  });

  it("the owner-email RPC returns a single email, not a set of rows", () => {
    const fn = migration.slice(migration.indexOf("create or replace function public.get_shared_plan_owner_email"));
    expect(fn).toContain("returns text");
    expect(fn).toContain("security definer");
    expect(fn).toContain("limit 1");
  });

  it("no page or component reads the profiles table; names come from fetchVisibleNames", () => {
    expect(sharePage).toContain("fetchVisibleNames");
    const files = (readdirSync(join(root, "src"), { recursive: true }) as string[]).filter(
      (f) => /\.tsx?$/.test(f) && !f.includes("__tests__") && !f.startsWith("app/api")
    );
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const text = readFileSync(join(root, "src", f), "utf8");
      expect(text, f).not.toMatch(/from\(\s*["'`]profiles["'`]\s*\)|get_shared_plan_owner_email/);
    }
  });
});
