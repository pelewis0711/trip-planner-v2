import { afterAll, beforeAll, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asUser, socialDatabase } from "./database";

// saveOwnProfile() writes only where `updated_at` still matches what the form
// loaded. This checks that rule on the real table, trigger and permissions.
const A = "00000000-0000-0000-0000-00000000000a";
let db: PGlite;
beforeAll(async () => {
  db = await socialDatabase();
  await db.exec(`insert into auth.users(id,email) values('${A}','a@illinois.edu');
    insert into public_profiles(id,username,display_name,adult_confirmed_at) values('${A}','sample','Sample',now());`);
}, 60000);
afterAll(async () => void (await db?.close()));

it("refuses a save based on an older version, and allows one based on the newest", async () => {
  // As the API sends it: text, to the microsecond.
  const savedAt = async () =>
    (await asUser(db, A, `select to_json(updated_at)#>>'{}' as t from public_profiles where id='${A}'`)).rows[0] as { t: string };
  const save = async (bio: string, at: string) =>
    (await asUser(db, A, `update public_profiles set bio='${bio}' where id='${A}' and updated_at='${at}' returning bio`)).rows;

  const { t: first } = await savedAt();
  await new Promise((r) => setTimeout(r, 5));
  expect(await save("phone", first)).toEqual([{ bio: "phone" }]);
  expect(await save("laptop, out of date", first)).toEqual([]);
  const { t: second } = await savedAt();
  expect(second).not.toBe(first);
  expect(await save("laptop", second)).toEqual([{ bio: "laptop" }]);
});
