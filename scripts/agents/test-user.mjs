// Makes a fake student in the TEST project, or signs an existing one in again,
// without sending any email. example.edu is reserved, so it's nobody's address.
import { createClient } from "@supabase/supabase-js";
import { testEnv } from "./test-env.mjs";
const env = testEnv();
const name = process.argv[2] || Math.random().toString(36).slice(2, 8);
if (!/^[a-z0-9]{1,20}$/.test(name)) { console.error("Use a short name like: ana"); process.exit(1); }
const email = `wn-test-${name}@example.edu`;
const { auth } = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const made = await auth.admin.createUser({ email, email_confirm: true });
if (made.error && made.error.code !== "email_exists") { console.error(made.error.message); process.exit(1); }
const { data, error } = await auth.admin.generateLink({ type: "magiclink", email });
if (error) { console.error(error.message); process.exit(1); }
const now = Date.now();
console.log(`Student: ${email}
1. Open http://localhost:3100/login
2. In the page, run: localStorage.setItem("wherenext.emailCode.pending", ${JSON.stringify(JSON.stringify({ email, sentAt: now, resendAt: now + 60000 }))})
3. Reload, then type this code: ${data.properties.email_otp}`);
