// Runs before EVERY tool call by the lead and all subagents, and blocks the
// ones that could do lasting harm. It is a safety net, not a jail: text
// matching can't catch every disguise, so GitHub's required checks and the
// absence of live database keys on this machine are the locks behind it.
//
// Any crash here blocks the call (exit 2), so a broken guard fails safe.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync, existsSync } from "node:fs";
import { resolve, relative, dirname, basename, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const LIVE_DB = "ngrwkofyvaspcweptbyp";

const LOCKED = [
  /^\.claude\/(agents|hooks)(\/|$)/,
  /^\.claude\/(settings(\.local)?\.json|wherenext-rules\.md)$/,
  /^\.github(\/|$)/,
  /^scripts\/agents(\/|$)/,
  /^reference-v1-app\.html$/,
  /^\.git(\/|$)/,
];
// The same places, as they appear inside a shell command.
const LOCKED_IN_SHELL =
  /(\.claude\/(agents|hooks|settings|wherenext-rules)|\.github\/|scripts\/agents\/|reference-v1-app\.html|guard-verdicts|\.git\/)/;
const SHELL_WRITES =
  /(>|\btee\b|\bsed\b[^|;&]*\s-[a-zA-Z]*i|\bperl\b[^|;&]*\s-[a-zA-Z]*i|\b(mv|cp|rm|rmdir|unlink|truncate|chmod|ln|touch|install|dd|patch|rsync)\b|\bgit\s+(checkout|restore|apply|rm|mv)\b|\b(node|python3?|ruby|perl|deno|bun)\b[^|;&]*\s-(e|c|p)\b)/;

const isSecretFile = (p) => {
  const b = basename(p);
  return /^\.env(\..+)?$/.test(b) && b !== ".env.example";
};

const deny = (reason) => ({ decision: "deny", reason });
const ask = (reason) => ({ decision: "ask", reason });

/** Pure decision, so it can be tested. ctx: { root, branch, inMain(path), unlocked } */
export function decide(input, ctx) {
  const tool = input.tool_name ?? "";
  const ti = input.tool_input ?? {};
  const who = input.agent_type ?? "";

  if (tool.startsWith("mcp__")) return decideMcp(tool, ti, who);
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(tool)) {
    const p = ti.file_path ?? ti.notebook_path ?? "";
    if (isSecretFile(p)) return deny("Secret files (.env*) are Parker's to edit, never an agent's.");
    const rel = relPath(p, input.cwd, ctx.root);
    if (!ctx.unlocked && LOCKED.some((r) => r.test(rel)))
      return deny(`${rel} is locked: it belongs to the safety system or is the frozen v1 reference.`);
    if (/^supabase\/migrations\//.test(rel) && ctx.inMain(rel))
      return deny("That migration has already shipped. Never edit an old migration; add a new numbered one.");
    return null;
  }
  if (/^(Read|Grep|Glob)$/.test(tool)) {
    if ([ti.file_path, ti.path, ti.glob, ti.pattern].some((v) => tool !== "Grep" || v !== ti.pattern ? v && isSecretFile(String(v)) : false))
      return deny("Secret files (.env*) are off limits. Use .env.example to see the names.");
    return null;
  }
  if (/^(Bash|PowerShell|Monitor)$/.test(tool)) return decideShell(String(ti.command ?? ""), who, ctx);
  return null;
}

function relPath(p, cwd, root) {
  let abs = resolve(cwd || root, p);
  // Follow symlinks in the part of the path that exists.
  let base = abs, tail = "";
  while (!existsSync(base) && dirname(base) !== base) {
    tail = basename(base) + (tail ? "/" + tail : "");
    base = dirname(base);
  }
  try { abs = tail ? resolve(realpathSync(base), tail) : realpathSync(base); } catch { /* keep abs */ }
  let r = root;
  try { r = realpathSync(root); } catch { /* keep root */ }
  return relative(r, abs).split(sep).join("/");
}

function decideMcp(tool, ti, who) {
  const name = tool.split("__").pop();
  if (/supabase/i.test(tool)) {
    if (/^(search_docs|get_advisors|get_issues|list_tables|list_migrations|list_extensions)$/.test(name)) return null;
    return deny("Agents may not touch the live database. Write a migration file and a plain-English summary for Parker instead.");
  }
  if (/vercel/i.test(tool)) {
    if (name === "request_rollback")
      return who === "release-guard" ? null : deny("Only the release-guard may roll the live site back.");
    if (/^(list_(deployments|deployment_events|projects|teams)|get_(deployment|project|runtime_errors|runtime_logs)|search_vercel_documentation)$/.test(name)) return null;
    return deny("That Vercel action could change the live site or expose its settings.");
  }
  if (/playwright/i.test(tool)) {
    if (who !== "click-through-tester") return deny("Only the click-through-tester uses the browser.");
    if (/run_code|file_upload/.test(name)) return deny("Not needed for click-through testing.");
    if (ti.url && !/^http:\/\/(localhost|127\.0\.0\.1):3100(\/|$)/.test(ti.url))
      return deny("The tester only opens the test copy at http://localhost:3100, never the live site.");
    return null;
  }
  return deny("The dev team has no reason to use this connector.");
}

function decideShell(cmd, who, ctx) {
  const c = cmd.replace(/\\\n/g, " ");
  const has = (r) => r.test(c);

  if (has(/WN_UNLOCK/)) return deny("Only Parker can unlock the safety files, from his own terminal.");
  if (has(/\bsudo\b/)) return deny("No admin commands.");
  if (has(/\b(curl|wget)\b[^;&]*\|\s*(ba|z)?sh\b/)) return deny("Never run a script straight from the internet.");
  if (has(/(^|[\s'"=\/<])\.env(?!\.example)(\.[\w.-]+)?(?=$|[\s'";|&)*])/) || has(/\.wherenext\b/) || has(/(^|[;&|]\s*)(printenv|env)\s*($|[;&|>])/))
    return deny("Secret files and keys are off limits.");
  if (has(new RegExp(LIVE_DB)) || has(/\b(psql|pg_dump|pg_restore)\b/) || has(/backup\.sh/))
    return deny("Agents may not connect to the live database.");
  if (has(/\bsupabase\s+(db|migration|link|login|projects|secrets|functions|storage|branches|orgs)\b/))
    return deny("Agents may not run Supabase commands against a real project. Parker applies database changes.");
  if (has(/\bvercel\b(?!\.(com|json|app))/) && !has(/\.vercel/)) {
    const roll = has(/\bvercel\s+rollback\b/);
    if (roll && who !== "release-guard") return deny("Only the release-guard may roll the live site back.");
    if (!roll && has(/(^|[;&|]\s*|npx\s+(-y\s+)?)vercel(@\S+)?\s+(?!(ls|list|inspect|logs|whoami)\b)/))
      return deny("Deploying happens only by merging a checked pull request.");
  }

  // Git
  if (has(/\bgit\b/)) {
    if (has(/\bpush\b/)) {
      if (has(/\s(--force\S*|-[a-zA-Z]*f[a-zA-Z]*|--mirror|--delete|-d|--all|--prune)(\s|$)/) || has(/\bpush\b[^;&|]*\s\+/) || has(/\bpush\b[^;&|]*\s:/))
        return deny("No force-pushing or deleting branches on GitHub.");
      if (has(/\bpush\b[^;&|]*(\s|:|\/)main(\s|$)/) || ctx.branch === "main")
        return deny("Nothing goes straight to main. Push a branch and open a pull request.");
    }
    if (ctx.branch === "main" && has(/\bgit\b[^;&|]*\s(commit|merge|rebase|cherry-pick|revert)\b/) && !has(/\b(checkout\s+-b|switch\s+-c)\b/) && !has(/merge\s+--ff-only/))
      return deny("You're on main. Make a branch first: git switch -c <name>.");
    if (has(/\breset\b[^;&|]*--hard/) || has(/\bclean\b[^;&|]*\s-[a-zA-Z]*f/) || has(/\bstash\s+(drop|clear)\b/) || has(/\bbranch\b[^;&|]*\s-(D|[a-zA-Z]*f)/) || has(/\b(filter-branch|filter-repo|update-ref|reflog\s+(expire|delete)|gc\s+--prune)\b/) || has(/\b(checkout|restore)\b[^;&|]*\s(--\s+)?\.(\s|$)/))
      return deny("That can permanently erase work.");
    if (has(/--no-verify/) || has(/\bconfig\b[^;&|]*hooksPath/)) return deny("Don't skip safety checks.");
  }

  // GitHub
  if (has(/\bgh\b/)) {
    if (has(/\bgh\s+pr\s+merge\b/)) return deny("Merge only through: node scripts/agents/release.mjs <PR number>");
    if (has(/\bgh\s+pr\s+review\b[^;&|]*(--approve|-a\b)/)) return deny("Agents can't approve pull requests.");
    if (has(/\bgh\s+(repo|ruleset|secret|variable|workflow|auth|ssh-key|gpg-key|extension|alias|release|codespace)\b/) && !has(/\bgh\s+(auth\s+status|repo\s+view|ruleset\s+(list|view|check))\b/))
      return deny("Agents can't change the GitHub project's settings.");
    if (has(/\bgh\s+api\b/) && (has(/\s(-X|--method|-f|-F|--field|--raw-field|--input)/) || has(/graphql/)))
      return deny("Agents can only read from the GitHub API.");
  }

  // Deleting folders
  for (const m of c.matchAll(/\brm\s+([^;&|]*)/g)) {
    const words = m[1].trim().split(/\s+/);
    const recursive = words.some((w) => /^-[a-zA-Z]*[rR]/.test(w) || w === "--recursive");
    const targets = words.filter((w) => w && !w.startsWith("-"));
    if (recursive && !targets.every((t) => /^(\.\/)?(node_modules|\.next|coverage|test-results|\.playwright-mcp)\/?$/.test(t)))
      return deny("No deleting whole folders, except build leftovers like .next or node_modules.");
  }
  if (has(/\bfind\b[^;|]*\s-(delete|exec\s+rm)/)) return deny("No bulk deleting.");

  const quiet = c.replace(/\d?>+\s*(\/dev\/null|&\d)/g, " ").replace(/&>\s*\/dev\/null/g, " ");
  if (!ctx.unlocked && LOCKED_IN_SHELL.test(quiet) && SHELL_WRITES.test(quiet)) return deny("That would change a locked safety file.");

  // Releasing
  if (has(/release\.mjs/)) {
    if (who !== "release-guard") return deny("Only the release-guard may merge.");
    if (!/^\s*node scripts\/agents\/release\.mjs \d+( --(database|parker)-approved)*\s*$/.test(c))
      return deny("Run it alone, exactly as: node scripts/agents/release.mjs <PR number>");
    if (has(/--database-approved/))
      return ask("This release needs a DATABASE CHANGE. Say yes only if you have a fresh backup and have already run the SQL in Supabase.");
    if (has(/--parker-approved/))
      return ask("This release changes the safety system itself or skips the click-through test. Say yes only if you asked for that.");
  }
  return null;
}

function git(root, ...args) {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try {
    const input = JSON.parse(readFileSync(0, "utf8"));
    const root = process.env.CLAUDE_PROJECT_DIR || process.cwd();
    let branch = "";
    try { branch = git(input.cwd || root, "branch", "--show-current"); } catch { /* not a repo */ }
    const inMain = (rel) => {
      for (const ref of ["origin/main", "main"]) {
        try { git(root, "cat-file", "-e", `${ref}:${rel}`); return true; } catch { /* try next */ }
      }
      return false;
    };
    const d = decide(input, { root, branch, inMain, unlocked: process.env.WN_UNLOCK === "1" });
    if (d) {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: d.decision,
          permissionDecisionReason: "WhereNext safety lock: " + d.reason,
        },
      }));
    }
  } catch (e) {
    process.stderr.write("WhereNext safety lock failed, so this action was blocked: " + e.message);
    process.exit(2);
  }
}
