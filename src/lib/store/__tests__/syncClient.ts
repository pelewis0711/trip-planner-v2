import type { PGlite } from "@electric-sql/pglite";
import type { SupabaseClient } from "@supabase/supabase-js";
import { asUser } from "@/lib/social/__tests__/database";
import { createPlanSync } from "@/lib/supabase/planSync";

export const q = (v: unknown) => `'${(typeof v === "string" ? v : JSON.stringify(v)).replaceAll("'", "''")}'`;

const SAVES = ["insert", "update_plan_data", "save_plan_if_unchanged"];
const iso = (v: string) => v.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00");

/** The few supabase-js calls the sync code makes, run as `user` on the local
 * database. Times come back as full-precision text, as they do from Supabase. */
export function syncClient(db: PGlite, user: string) {
  const calls: string[] = [];
  const opts = {
    offline: false,
    refuse: "",
    loseReply: false,
    /** Runs once, right before the next save reaches the database. */
    beforeSave: null as null | (() => unknown),
  };
  // one shared connection: a statement must finish before the next sets its user
  let turn: Promise<unknown> = Promise.resolve();
  const run = (kind: string, sql: string, id = "") => {
    calls.push(kind);
    const job = turn.then(async () => {
      if (opts.offline || (opts.refuse && id === opts.refuse)) return { data: null, error: { code: "", message: "Failed to fetch" } };
      const saving = SAVES.includes(kind);
      try {
        if (saving && opts.beforeSave) {
          const first = opts.beforeSave;
          opts.beforeSave = null;
          await first();
        }
        await asUser(db, user, "select 1");
        const { rows } = await db.query(sql, [], { parsers: { 1184: iso } });
        if (saving && opts.loseReply) {
          opts.loseReply = false;
          return { data: null, error: { code: "", message: "Failed to fetch" } };
        }
        return { data: rows, error: null };
      } catch (e) {
        const { code } = e as { code: string };
        // Supabase's own code for "no such function"
        return { data: null, error: { code: code === "42883" ? "PGRST202" : code, message: String(e) } };
      }
    });
    turn = job;
    return job;
  };
  const supabase = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "t", expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: user } } },
        error: null,
      }),
    },
    from: (table: string) => ({
      select: () => ({
        eq: (col: string, v: string) => run("select", `select * from ${table} where ${col}=${q(v)}`),
        in: (col: string, v: string[]) => run("emails", `select * from ${table} where ${col} in (${v.map(q).join(",") || "null"})`),
        contains: (col: string, v: string[]) => run("select", `select * from ${table} where ${col} @> '{${v.join(",")}}'`),
      }),
      insert: (r: { id: string; user_id: string; name: string; data: unknown; updated_at: string }) => ({
        select: () =>
          run(
            "insert",
            `insert into plans(id,user_id,name,data,updated_at) values(${q(r.id)},${q(r.user_id)},${q(r.name)},${q(r.data)},${q(r.updated_at)}) returning *`,
            r.id
          ),
      }),
      delete: () => ({ in: (_: string, ids: string[]) => run("delete", `delete from plans where id in (${ids.map(q).join(",")})`) }),
    }),
    rpc: (fn: string, args: Record<string, unknown>) =>
      run(
        fn,
        `select * from ${fn}(${Object.entries(args).map(([k, v]) => `${k} => ${Array.isArray(v) ? `'{${v.join(",")}}'` : q(v)}${k === "p_data" ? "::jsonb" : ""}`).join(",")})`,
        String(args.p_id)
      ),
  } as unknown as SupabaseClient;
  const sync = createPlanSync(supabase);
  return { opts, sync, calls, saves: () => calls.filter((c) => SAVES.includes(c)).length };
}
