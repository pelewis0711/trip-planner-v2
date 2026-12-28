// Shared rules for trip photos from Wikimedia Commons. Used by the import
// script, by fetch-photos.mjs (so it leaves those trips alone) and by tests.
import { copyFileSync, existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";

const PHOTO_WIDTH = 800;

const FREE = /^(CC0( 1\.0)?|Public domain)$/;
// Version, then an optional country such as "de". NC and ND never match.
const ATTRIBUTION = /^CC BY(-SA)? (1\.0|2\.0|2\.5|3\.0|4\.0)( (?!nc|nd|sa)[a-z]{2,3})?$/;
const UNNAMED = /^(unknown|anonymous|n\/?a|none|see (source|below|file))\b/i;

const isText = (v) => typeof v === "string" && v.trim() !== "";

function isHttps(v) {
  try {
    return isText(v) && new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

/** Everything wrong with one credit, in plain words. Empty means it's fine. */
export function creditProblems(id, credit) {
  if (!credit || typeof credit !== "object") return ["has no credit"];
  const problems = [];
  const { file, photographer, photographerUrl, sourceUrl, license, licenseUrl } = credit;

  if (!isText(file) || path.posix.basename(file) !== `${id}.jpg`) problems.push(`file should be ${id}.jpg`);
  if (photographer != null && !isText(photographer)) problems.push("photographer should be a name or null");
  if (photographerUrl != null && !isHttps(photographerUrl)) problems.push("photographerUrl isn't an https link");
  if (licenseUrl != null && !isHttps(licenseUrl)) problems.push("licenseUrl isn't an https link");
  if (!isHttps(sourceUrl) || !/^https:\/\/commons\.wikimedia\.org\/wiki\/File:./.test(sourceUrl)) {
    problems.push("sourceUrl isn't a https://commons.wikimedia.org/wiki/File: page");
  }

  const attribution = ATTRIBUTION.exec(license ?? "");
  if (attribution) {
    if (!isText(photographer) || UNNAMED.test(photographer.trim())) problems.push(`${license} needs a named author`);
    const kind = attribution[1] ? "by-sa" : "by";
    const deed = `https://creativecommons.org/licenses/${kind}/${attribution[2]}/`;
    if (!isText(licenseUrl) || !`${licenseUrl.replace(/\/$/, "")}/`.startsWith(deed)) {
      problems.push(`${license} needs a licenseUrl starting ${deed}`);
    }
  } else if (!FREE.test(license ?? "")) {
    problems.push(`license "${license}" isn't allowed (CC0, Public domain, CC BY or CC BY-SA with a version)`);
  }
  return problems;
}

/** The Commons photos already in the app, by trip id. */
export function loadCommonsPhotos(root) {
  return JSON.parse(readFileSync(path.join(root, "src/data/commonsPhotos.json"), "utf8"));
}

/** Whether fetch-photos.mjs should get a photo for this trip. */
export function needsUnsplashPhoto(id, { unsplash, commons, fileExists }) {
  return !Object.hasOwn(commons, id) && !(Object.hasOwn(unsplash, id) && fileExists);
}

/** credits.json may be { "<trip id>": {...} } or a list of credits. */
function creditEntries(raw) {
  if (Array.isArray(raw)) return raw.map((c) => [path.posix.basename(String(c?.file ?? ""), ".jpg"), c]);
  if (raw && typeof raw === "object") return Object.entries(raw);
  throw new Error("credits.json should be an object or a list");
}

/** Checks a folder of <trip id>.jpg plus credits.json, then adds it. Nothing
 * is copied unless every photo passes. Returns the ids added. */
export async function importCommonsPhotos({ folder, root, tripIds, unsplash, checkOnly = false }) {
  const commons = loadCommonsPhotos(root);
  const photosDir = path.join(root, "public/trips");
  const entries = creditEntries(JSON.parse(readFileSync(path.join(folder, "credits.json"), "utf8")));
  const known = new Set(tripIds);
  const seen = new Set();
  const problems = [];

  for (const [id, credit] of entries) {
    const add = (problem) => problems.push(`${id || "(no file name)"}: ${problem}`);
    if (seen.has(id)) add("is listed twice");
    seen.add(id);
    // Checked before the id is used in any path.
    if (!known.has(id)) {
      add("isn't a trip id");
      continue;
    }
    if (Object.hasOwn(unsplash, id) || Object.hasOwn(commons, id) || existsSync(path.join(photosDir, `${id}.jpg`))) {
      add("already has a photo");
    }
    creditProblems(id, credit).forEach(add);

    const source = path.join(folder, `${id}.jpg`);
    if (!existsSync(source) || !lstatSync(source).isFile()) {
      add(`${id}.jpg is missing`);
      continue;
    }
    try {
      const { format, width } = await sharp(source).metadata();
      if (format !== "jpeg") add(`is ${format}, not a JPEG`);
      if (width !== PHOTO_WIDTH) add(`is ${width} px wide, not ${PHOTO_WIDTH}`);
      await sharp(source, { failOn: "error" }).stats(); // decodes it all, so a cut-off download fails
    } catch {
      add("can't be opened as an image");
    }
  }
  for (const name of readdirSync(folder)) {
    if (/\.jpe?g$/i.test(name) && !seen.has(name.replace(/\.jpg$/, ""))) problems.push(`${name}: has no credit`);
  }
  if (entries.length === 0) problems.push("credits.json is empty");
  if (problems.length) throw new Error(problems.join("\n"));

  const added = [...seen].sort();
  if (checkOnly) return added;

  for (const [id, c] of entries) {
    copyFileSync(path.join(folder, `${id}.jpg`), path.join(photosDir, `${id}.jpg`));
    commons[id] = {
      file: `/trips/${id}.jpg`,
      photographer: c.photographer?.trim() ?? null,
      photographerUrl: c.photographerUrl ?? null,
      sourceUrl: c.sourceUrl,
      license: c.license,
      licenseUrl: c.licenseUrl ?? null,
    };
  }
  const sorted = Object.fromEntries(Object.keys(commons).sort().map((id) => [id, commons[id]]));
  writeFileSync(path.join(root, "src/data/commonsPhotos.json"), `${JSON.stringify(sorted, null, 2)}\n`);
  return added;
}
