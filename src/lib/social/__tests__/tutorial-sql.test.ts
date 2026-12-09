import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, expect, it } from "vitest";
let db: PGlite;
const a = "30000000-0000-0000-0000-000000000001";
const b = "30000000-0000-0000-0000-000000000002";
const migration = readFileSync(
  "supabase/migrations/20261209212500_welcome_tutorial.sql",
  "utf8",
);
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create schema auth; create role authenticated; create role anon;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema public,auth to authenticated,anon;`);
  await db.exec(
    readFileSync("supabase/migrations/0005_onboarding.sql", "utf8"),
  );
  await db.exec(migration);
  await db.exec(migration);
  await db.exec(`grant select,insert,update on user_settings to authenticated,anon;
    insert into auth.users values('${a}'),('${b}');
    insert into user_settings(id,home_city,home_country,home_lat,home_lon,term,default_semester,onboarded_at)
    select id,'Prague','CZ',50,14,'spring','{}',now() from auth.users;
    select set_config('request.jwt.claim.sub','${a}',false); set role authenticated;`);
}, 15000);
afterAll(async () => {
  await db?.close();
});
it("defaults to an unseen tutorial and only allows updating the caller's row", async () => {
  expect(
    (await db.query("select tutorial_dismissed_at from user_settings")).rows,
  ).toEqual([{ tutorial_dismissed_at: null }]);
  expect(
    (
      await db.query(
        `update user_settings set tutorial_dismissed_at=now() where id='${b}' returning id`,
      )
    ).rows,
  ).toEqual([]);
  expect(
    (
      await db.query(
        `update user_settings set tutorial_dismissed_at=now() where id='${a}' returning id`,
      )
    ).rows,
  ).toEqual([{ id: a }]);
  expect((await db.query("select home_city from user_settings")).rows).toEqual([
    { home_city: "Prague" },
  ]);
});
it("preserves dismissal when setup is saved again", async () => {
  await db.exec(`insert into user_settings(id,home_city,home_country,home_lat,home_lon,term,default_semester)
    values('${a}','Paris','FR',48,2,'spring','{}') on conflict(id) do update set home_city=excluded.home_city;`);
  const result = await db.query(
    "select tutorial_dismissed_at is not null as dismissed, home_city from user_settings",
  );
  expect(result.rows).toEqual([{ dismissed: true, home_city: "Paris" }]);
});
it("denies anonymous reads and writes", async () => {
  await db.exec(
    "reset role; select set_config('request.jwt.claim.sub','',false); set role anon;",
  );
  expect((await db.query("select id from user_settings")).rows).toEqual([]);
  expect(
    (
      await db.query(
        "update user_settings set tutorial_dismissed_at=now() returning id",
      )
    ).rows,
  ).toEqual([]);
});
