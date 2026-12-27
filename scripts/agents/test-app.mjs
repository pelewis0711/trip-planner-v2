// Starts the test copy of WhereNext at http://localhost:3100.
import { spawn } from "node:child_process";
import { testEnv } from "./test-env.mjs";
const child = spawn("npx", ["next", "dev", "-p", "3100"], { stdio: "inherit", env: { ...process.env, ...testEnv() } });
child.on("exit", (c) => process.exit(c ?? 0));
