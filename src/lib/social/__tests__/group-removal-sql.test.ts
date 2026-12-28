import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, socialDatabase } from "./database";

// Removing someone from a group ends the group's current invite link.

const ids = Array.from({ length: 4 }, (_, i) => `30000000-0000-0000-0000-00000000000${i + 1}`);
const [a, b, c, d] = ids;
let db: PGlite;
let gid: string;
const q = (user: string, sql: string) => asUser(db, user, sql);
const value = async <T = string>(user: string, sql: string) => Object.values((await q(user, sql)).rows[0] ?? {})[0] as T;
const join = (user: string, token: string) => q(user, `select join_group_by_token('${token}')`);
const act = (user: string, who: string, what: string) => q(user, `select group_member_action('${gid}','${who}','${what}')`);
const link = (user: string) => value(user, `select group_invite_link('${gid}')`);

beforeAll(async () => {
  db = await socialDatabase();
  for (const [i, id] of ids.entries())
    await db.exec(
      `insert into auth.users(id,email) values('${id}','removal${i}@illinois.edu');insert into public_profiles(id,username,display_name,adult_confirmed_at) values('${id}','removal${i}','Removal ${i}',now());insert into social_settings(id,discoverable) values('${id}',true);`,
    );
  for (const id of ids.slice(1)) {
    await q(a, `select request_friend('${id}')`);
    await q(id, `select respond_friend('${a}','accept')`);
  }
}, 60000);
afterAll(async () => void (await db?.close()));
beforeEach(async () => {
  gid = await value(a, "select create_group('Friends')");
});

describe("a new invite link after someone is removed", () => {
  it("ends the current link, whoever made it, and an admin's next one works", async () => {
    await join(b, await link(a));
    const old = await link(b); // the same link for every member
    await act(a, b, "remove");
    for (const user of [b, c]) await expect(join(user, old)).rejects.toThrow("WN_INVITE_EXPIRED");
    await expect(link(b)).rejects.toThrow("WN_GROUP_UNAVAILABLE");
    const next = await link(a);
    expect(next).not.toBe(old);
    await join(c, next);
    expect(await value(c, `select get_group('${gid}')->>'name'`)).toBe("Friends");
  });

  it("closes the group, its chats and weekends to them", async () => {
    await q(a, `select add_group_friend('${gid}','${b}')`);
    const tid = await value(a, `select create_group_trip('Rome','2027-03-05','2027-03-07','${gid}')`);
    const chats = await value<{ id: string }[]>(b, `select get_group('${gid}')->'chats'`);
    expect(chats).toHaveLength(2);
    await act(a, b, "remove");
    expect(await value(b, `select get_group('${gid}')`)).toBeNull();
    expect(await value(b, `select get_group_trip('${tid}')`)).toBeNull();
    for (const chat of chats) expect(await value(b, `select get_chat('${chat.id}')`)).toBeNull();
    await expect(q(b, `select set_trip_rsvp('${tid}','going')`)).rejects.toThrow("WN_TRIP_UNAVAILABLE");
    await expect(q(b, `select add_group_friend('${gid}','${b}')`)).rejects.toThrow("WN_FRIEND_REQUIRED");
  });

  it("keeps the link for anything else, including running the migration again", async () => {
    const token = await link(a);
    const same = async () => expect(await link(a)).toBe(token);
    for (const user of [b, c]) await join(user, token);
    await expect(act(b, c, "remove")).rejects.toThrow("WN_ADMIN_REQUIRED");
    await expect(act(a, a, "remove")).rejects.toThrow("WN_ADMIN_REQUIRED");
    await expect(act(d, c, "remove")).rejects.toThrow("WN_GROUP_UNAVAILABLE");
    await same();
    await act(a, c, "promote");
    await same();
    await act(b, b, "leave");
    await same();
    await act(a, b, "remove"); // already gone
    await same();
    await db.exec(`reset role; ${readFileSync("supabase/migrations/20261228200000_shared_plan_details.sql", "utf8")}`);
    await same();
  });
});
