// Asks the live site the questions that matter most: is it up, and is the
// sign-in gate still shut? Read-only, signed out.
const base = (process.argv[2] || "https://usewherenext.com").replace(/\/$/, "");
const checks = [
  ["Front door loads", "/welcome", async (r) => r.status === 200 && (await r.text()).includes("WhereNext")],
  ["Sign-in page loads", "/login", (r) => r.status === 200],
  ["Privacy page loads", "/privacy", (r) => r.status === 200],
  ["App pages are locked when signed out", "/calendar", (r) => [302, 303, 307, 308].includes(r.status) && (r.headers.get("location") || "").includes("/welcome")],
  ["Data routes are locked when signed out", "/api/flights/price", (r) => r.status === 401],
  ["Scheduled jobs refuse strangers", "/api/cron/proposals", (r) => [401, 403, 503].includes(r.status)],
];
let bad = 0;
for (const [name, path, test] of checks) {
  let ok = false, status = "no answer";
  for (let i = 0; i < 3 && !ok; i++) {
    if (i) await new Promise((r) => setTimeout(r, 4000));
    try {
      const r = await fetch(base + path, { redirect: "manual", signal: AbortSignal.timeout(20000) });
      status = r.status;
      ok = await test(r);
    } catch (e) { status = e.cause?.code || e.name; }
  }
  if (!ok) bad++;
  console.log(`${ok ? "OK  " : "FAIL"} ${name} (${path}: ${status})`);
}
console.log(bad ? "LIVE_BROKEN" : "LIVE_OK");
process.exit(bad ? 3 : 0);
