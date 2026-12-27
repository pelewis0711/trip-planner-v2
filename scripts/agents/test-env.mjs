// Loads the TEST project's keys and refuses anything pointing at live data.
import { existsSync, readFileSync } from "node:fs";
const LIVE = "ngrwkofyvaspcweptbyp";
const NEED = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"];
export function testEnv() {
  const fail = (m) => { console.error("TEST COPY NOT STARTED: " + m); process.exit(1); };
  if (existsSync(".env.local")) fail("this folder has a .env.local, which may hold live keys. Move it out first.");
  if (!existsSync(".env.test.local")) fail("there's no .env.test.local yet. See the setup guide, 'Test copy'.");
  const raw = readFileSync(".env.test.local", "utf8");
  if (raw.includes(LIVE)) fail("those keys belong to the LIVE project.");
  const env = {};
  for (const line of raw.split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*?)"?\s*$/);
    if (m) env[m[1]] = m[2];
  }
  for (const k of NEED) if (!env[k]) fail(`${k} is empty.`);
  for (const k of NEED.slice(1)) {
    try { if (JSON.parse(Buffer.from(env[k].split(".")[1], "base64url")).ref === LIVE) fail("those keys belong to the LIVE project."); } catch { /* new-style key */ }
  }
  return env;
}
