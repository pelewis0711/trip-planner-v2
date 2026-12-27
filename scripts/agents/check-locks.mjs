// Runs on GitHub for every pull request (and locally before one). Fails if the
// change edits or removes a shipped migration, touches the frozen v1 app, or
// contains something that looks like a real key.
import { execFileSync } from "node:child_process";

const base = process.argv[2] || "origin/main";
const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28 });
const problems = [];

for (const line of git("diff", "--name-status", "--no-renames", `${base}...HEAD`).split("\n").filter(Boolean)) {
  const [status, file] = line.split("\t");
  if (file === "reference-v1-app.html") problems.push("reference-v1-app.html is frozen and can't change.");
  if (file.startsWith("supabase/migrations/") && status !== "A") problems.push(`${file} already shipped. Add a new migration instead.`);
  if (/(^|\/)\.env/.test(file) && !file.endsWith(".env.example") && status !== "D") problems.push(`${file} is a secret file.`);
}

const KEYS = [
  [/\bsb_secret_[A-Za-z0-9_-]{10,}/, "a Supabase secret key"],
  [/\bsbp_[a-f0-9]{30,}/, "a Supabase access token"],
  [/\bre_[A-Za-z0-9]{8,}_[A-Za-z0-9]{10,}/, "a Resend key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "a GitHub token"],
  [/\bsk-[A-Za-z0-9_-]{20,}/, "an API key"],
  [/postgres(ql)?:\/\/[^\s:@/]+:[^\s@/]{6,}@[^\s]+supabase/, "a database password"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "a private key"],
];
let file = "";
for (const line of git("diff", "--unified=0", `${base}...HEAD`).split("\n")) {
  if (line.startsWith("+++ ")) { file = line.slice(6); continue; }
  if (!line.startsWith("+")) continue;
  for (const [re, what] of KEYS) if (re.test(line)) problems.push(`${file} contains what looks like ${what}.`);
  for (const [jwt] of line.matchAll(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g)) {
    try {
      if (JSON.parse(Buffer.from(jwt.split(".")[1], "base64url")).role === "service_role")
        problems.push(`${file} contains a Supabase service-role key.`);
    } catch { /* not a real token */ }
  }
}

if (problems.length) {
  console.error([...new Set(problems)].map((p) => "BLOCKED: " + p).join("\n"));
  process.exit(1);
}
console.log("Locks OK.");
