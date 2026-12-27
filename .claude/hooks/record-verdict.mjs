// When a guard finishes, save its verdict where release.mjs looks for it. The
// verdict comes from the guard's own final message, tied to one exact commit,
// so changing the code afterwards makes it worthless.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const input = JSON.parse(readFileSync(0, "utf8"));
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

const found = [...String(input.last_assistant_message ?? "").matchAll(/^\W*VERDICT: (PASS|BLOCK) ([0-9a-f]{40})\W*$/gm)];
let ok = found.length === 1;
if (ok) {
  try { git("cat-file", "-e", `${found[0][2]}^{commit}`); } catch { ok = false; }
}
if (!ok) {
  if (!input.stop_hook_active)
    process.stdout.write(JSON.stringify({
      decision: "block",
      reason: "End with exactly one line: VERDICT: PASS <full 40-character commit> or VERDICT: BLOCK <full 40-character commit>.",
    }));
  process.exit(0); // no verdict saved, so nothing can merge on it
}
const [, verdict, sha] = found[0];
const dir = join(git("rev-parse", "--path-format=absolute", "--git-common-dir"), "guard-verdicts", sha);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, `${input.agent_type}.json`), JSON.stringify({ verdict, sha, at: new Date().toISOString() }));
