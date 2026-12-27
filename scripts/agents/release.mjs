// The only way code reaches the live site. Refuses unless every lock is
// satisfied for this exact commit, then merges, waits for Vercel, and checks
// the live site.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const pr = args.find((a) => /^\d+$/.test(a));
const dbApproved = args.includes("--database-approved");
const parkerApproved = args.includes("--parker-approved");
const run = (cmd, ...a) => execFileSync(cmd, a, { encoding: "utf8", maxBuffer: 1 << 28 }).trim();
const stop = (msgs) => { console.error([].concat(msgs).map((m) => "NOT MERGED: " + m).join("\n")); process.exit(1); };
if (!pr) stop("Give the pull request number.");

const info = JSON.parse(run("gh", "pr", "view", pr, "--json", "state,isDraft,baseRefName,headRefOid,statusCheckRollup,isCrossRepository"));
const sha = info.headRefOid;
const why = [];
if (info.state !== "OPEN") why.push("the pull request isn't open.");
if (info.isDraft) why.push("it's still a draft.");
if (info.baseRefName !== "main") why.push("it doesn't target main.");
if (info.isCrossRepository) why.push("it comes from someone else's copy of the project.");
if (why.length) stop(why);

run("git", "fetch", "origin", "main", `pull/${pr}/head`);
const main = run("git", "ls-remote", "origin", "refs/heads/main").split(/\s/)[0];
if (spawnSync("git", ["merge-base", "--is-ancestor", main, sha]).status !== 0)
  why.push("main has moved on. Bring the branch up to date, then have the guards look again.");

// GitHub's own checks, and Vercel's trial build
const state = (c) => c.conclusion || c.state;
const rollup = info.statusCheckRollup ?? [];
const ours = rollup.filter((c) => c.name === "checks");
if (!ours.length || !ours.every((c) => state(c) === "SUCCESS")) why.push("the GitHub checks haven't all passed.");
const vercel = rollup.filter((c) => /vercel/i.test(c.context || c.name || "") && !/comments/i.test(c.context || c.name || ""));
if (!vercel.length || !vercel.every((c) => state(c) === "SUCCESS")) why.push("Vercel's preview build hasn't passed.");

// What changed
const changes = run("git", "diff", "--name-status", "--no-renames", `${main}...${sha}`).split("\n").filter(Boolean).map((l) => l.split("\t"));
const files = changes.map(([, f]) => f);
const migrations = changes.filter(([, f]) => f.startsWith("supabase/migrations/"));
if (migrations.some(([s]) => s !== "A")) why.push("it edits a database change that already shipped.");
if (files.includes("reference-v1-app.html")) why.push("it touches the frozen v1 app.");
if (migrations.length && !dbApproved)
  why.push(`it needs a database change (${migrations.map(([, f]) => f.split("/").pop()).join(", ")}). Parker has to back up, run the SQL, and approve.`);
if (files.some((f) => /^(\.claude|\.github|scripts\/agents)\//.test(f)) && !parkerApproved)
  why.push("it changes the safety system itself. Parker has to approve.");

// The guards, for this exact commit
const dir = join(run("git", "rev-parse", "--path-format=absolute", "--git-common-dir"), "guard-verdicts", sha);
const needed = ["code-guard", "data-guard"];
if (files.some((f) => /^(src\/(app|components|lib)|public)\//.test(f) && !f.includes("__tests__")) && !parkerApproved) needed.push("click-through-tester");
for (const g of needed) {
  const p = join(dir, `${g}.json`);
  const v = existsSync(p) ? JSON.parse(readFileSync(p, "utf8")).verdict : null;
  if (v !== "PASS") why.push(v ? `${g} said BLOCK.` : `${g} hasn't reviewed this exact version.`);
}
if (why.length) stop(why);

run("gh", "pr", "merge", pr, "--merge", "--match-head-commit", sha);
const merged = JSON.parse(run("gh", "pr", "view", pr, "--json", "mergeCommit")).mergeCommit.oid;
console.log(`MERGED ${merged}. Waiting for Vercel...`);

const repo = JSON.parse(run("gh", "repo", "view", "--json", "nameWithOwner")).nameWithOwner;
let deployed = "pending";
for (let i = 0; i < 32 && deployed === "pending"; i++) {
  await new Promise((r) => setTimeout(r, 15000));
  try {
    const s = JSON.parse(run("gh", "api", `repos/${repo}/commits/${merged}/status`));
    const v = s.statuses.find((x) => /vercel/i.test(x.context));
    if (v && v.state !== "pending") deployed = v.state;
  } catch { /* try again */ }
}
if (deployed === "failure" || deployed === "error") {
  console.log("DEPLOY_FAILED: the old version is still live. Open a revert pull request.");
  process.exit(4);
}
if (deployed === "pending") console.log("Vercel hasn't confirmed after 8 minutes. Checking the site anyway; confirm the deployment by hand.");
process.exit(spawnSync("node", ["scripts/agents/live-check.mjs"], { stdio: "inherit" }).status ?? 3);
