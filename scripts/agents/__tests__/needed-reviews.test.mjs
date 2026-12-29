import { describe, expect, it } from "vitest";
import { neededReviews } from "../needed-reviews.mjs";

const LIGHT = ["code-guard"];
const GUARDS = ["code-guard", "data-guard"];
const ALL = ["code-guard", "data-guard", "click-through-tester"];

// [what, changed files, reviews needed, reviews needed with Parker's approval]
const cases = [
  ["CSS only", ["src/app/globals.css"], LIGHT, LIGHT],
  ["image only", ["public/trips/a.png", "public/b.jpg", "public/c.webp"], LIGHT, LIGHT],
  ["CSS and an image", ["src/app/globals.css", "public/b.jpg"], LIGHT, LIGHT],
  ["CSS plus code", ["src/app/globals.css", "src/app/page.tsx"], ALL, GUARDS],
  ["image plus code", ["public/b.jpg", "src/lib/a.ts"], ALL, GUARDS],
  ["migration", ["supabase/migrations/0099_x.sql"], GUARDS, GUARDS],
  ["CSS plus a migration", ["src/app/globals.css", "supabase/migrations/0099_x.sql"], ALL, GUARDS],
  [".claude file", [".claude/settings.json"], GUARDS, GUARDS],
  [".github file", [".github/workflows/x.yml"], GUARDS, GUARDS],
  ["agent script", ["scripts/agents/x.mjs"], GUARDS, GUARDS],
  ["CSS plus agent script", ["src/app/globals.css", "scripts/agents/x.mjs"], ALL, GUARDS],
  ["CSS outside src", ["styles/a.css"], GUARDS, GUARDS],
  ["CSS in public", ["public/a.css"], ALL, GUARDS],
  ["image outside public", ["docs/a.png"], GUARDS, GUARDS],
  ["image in src", ["src/app/icon.png"], ALL, GUARDS],
  ["other image type", ["public/a.svg"], ALL, GUARDS],
  ["src/x.css.ts", ["src/lib/x.css.ts"], ALL, GUARDS],
  ["public/x.png.js", ["public/x.png.js"], ALL, GUARDS],
  ["capital extension", ["src/app/a.CSS"], ALL, GUARDS],
  ["look-alike folder", ["xsrc/a.css", "publicity/a.png"], GUARDS, GUARDS],
  ["quoted odd file name", ['"src/app/\\303\\251.css"'], GUARDS, GUARDS],
  ["empty list", [], ALL, GUARDS],
];

describe("neededReviews", () => {
  it.each(cases)("%s", (_what, files, normal, approved) => {
    expect(neededReviews(files, false)).toEqual(normal);
    expect(neededReviews(files, true)).toEqual(approved);
  });
});
