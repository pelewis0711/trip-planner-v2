// Adds photos from Wikimedia Commons to the app. Needs no key.
//
//   node scripts/import-commons-photos.mjs <folder> [--check]
//
// The folder holds <trip id>.jpg files (800 px wide) and a credits.json with
// file, photographer, photographerUrl, sourceUrl, license and licenseUrl.
// If anything is wrong it lists every problem and adds nothing. --check only
// checks. It never replaces a photo a trip already has.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importCommonsPhotos } from "./commons-photos.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Reads a generated data file the way fetch-photos.mjs does. */
function load(file, marker) {
  const src = readFileSync(path.join(root, file), "utf8");
  const at = src.indexOf(marker);
  if (at === -1) throw new Error(`Couldn't read ${file}`);
  return new Function(`"use strict"; return (${src.slice(at + marker.length).trimEnd().replace(/;$/, "")});`)();
}

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const [folder, ...rest] = args.filter((a) => a !== "--check");
if (!folder || folder.startsWith("--") || rest.length) {
  console.error("Usage: node scripts/import-commons-photos.mjs <folder> [--check]");
  process.exit(1);
}

try {
  const trips = load("src/data/trips.ts", "export const TRIPS: Trip[] = ");
  const unsplash = load("src/data/tripPhotos.ts", "export const TRIP_PHOTOS: Record<string, TripPhoto> = ");
  const added = await importCommonsPhotos({ folder, root, tripIds: trips.map((t) => t.id), unsplash, checkOnly });
  console.log(`${checkOnly ? "OK to add" : "Added"} ${added.length}: ${added.join(", ")}`);
} catch (err) {
  console.error(`Import stopped.\n${err.message}`);
  process.exit(1);
}
