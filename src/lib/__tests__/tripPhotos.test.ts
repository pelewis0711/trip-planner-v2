import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TRIPS } from "@/data/trips";
import { TRIP_PHOTOS } from "@/data/tripPhotos";
import { COMMONS_PHOTOS, getTripPhoto, type AnyTripPhoto, type CommonsPhoto } from "@/lib/tripPhotos";
import Footer from "@/components/Footer";
import PhotoCredit from "@/components/PhotoCredit";
import { creditProblems, importCommonsPhotos, needsUnsplashPhoto } from "../../../scripts/commons-photos.mjs";

const credit: CommonsPhoto = {
  file: "/trips/pisa.jpg",
  photographer: "Ada Example",
  photographerUrl: "https://commons.wikimedia.org/wiki/User:Ada",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Pisa.jpg",
  license: "CC BY-SA 4.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0",
};

describe("the photos in the app", () => {
  const ids = [...Object.keys(TRIP_PHOTOS), ...Object.keys(COMMONS_PHOTOS)];
  const tripIds = new Set(TRIPS.map((t) => t.id));

  it("has one file for every entry and one entry for every file", () => {
    const files = readdirSync(path.join(process.cwd(), "public/trips")).sort();
    // Also fails if a trip is in both data files.
    expect(ids.map((id) => `${id}.jpg`).sort()).toEqual(files);
  });

  it("only has photos for real trips, each pointing at its own file", () => {
    for (const id of ids) {
      expect(tripIds.has(id), id).toBe(true);
      expect(getTripPhoto(id)?.file).toBe(`/trips/${id}.jpg`);
    }
  });

  it("has a full credit for every Unsplash photo", () => {
    for (const [id, p] of Object.entries(TRIP_PHOTOS)) {
      expect(p.photographer.trim(), id).not.toBe("");
      for (const url of [p.photographerUrl, p.unsplashUrl]) {
        expect(url, id).toMatch(/^https:\/\/unsplash\.com\/.+\?utm_source=semesterly&utm_medium=referral$/);
      }
    }
  });

  it("has a full credit for every Commons photo", () => {
    for (const [id, p] of Object.entries(COMMONS_PHOTOS)) expect(creditProblems(id, p), id).toEqual([]);
  });

  // The exact wording each photo's Commons page asks for.
  it.each([
    ["velikotarnovo", "© Plamen Agov • studiolemontree"],
    ["stavanger", "Svein-Magne Tunli - tunliweb.no"],
  ])("credits %s in the photographer's own words", (id, name) => {
    const html = renderToStaticMarkup(createElement(PhotoCredit, { photo: getTripPhoto(id)! }));
    const { photographerUrl } = COMMONS_PHOTOS[id];
    expect(html).toContain(`<a href="${photographerUrl}" target="_blank" rel="noopener noreferrer" class="link">${name}</a>`);
    expect(html).toContain('href="https://creativecommons.org/licenses/by-sa/3.0"');
    expect(html).toContain(" (resized)</p>");
  });

  it("finds nothing for a trip without a photo", () => {
    expect(getTripPhoto("not-a-trip")).toBeUndefined();
  });
});

describe("photo credits on screen", () => {
  const render = (photo: AnyTripPhoto) => renderToStaticMarkup(createElement(PhotoCredit, { photo }));
  const link = (href: string, text: string) =>
    `<a href="${href}" target="_blank" rel="noopener noreferrer" class="link">${text}</a>`;

  it("credits the Commons author, source page and license", () => {
    const html = render(credit);
    expect(html).toContain(
      `Photo: ${link(credit.photographerUrl!, "Ada Example")}, ${link(credit.sourceUrl, "Wikimedia Commons")}, ` +
        `${link(credit.licenseUrl!, "CC BY-SA 4.0")} (resized)</p>`
    );
    expect(html).not.toContain("Unsplash");
  });

  it("shows plain text where there's no link, and copes with no author", () => {
    const html = render({ ...credit, photographerUrl: null, license: "Public domain", licenseUrl: null });
    expect(html).toContain(`Photo: Ada Example, ${link(credit.sourceUrl, "Wikimedia Commons")}, Public domain</p>`);
    expect(render({ ...credit, photographer: null, photographerUrl: null })).toContain(
      `Photo: ${link(credit.sourceUrl, "Wikimedia Commons")}, `
    );
  });

  it("leaves the Unsplash credit exactly as it was", () => {
    const p = TRIP_PHOTOS.venice;
    const href = (url: string) => url.replaceAll("&", "&amp;");
    expect(render(p)).toBe(
      `<p class="mt-1 text-xs text-muted">Photo: ${link(href(p.photographerUrl), p.photographer)}, ` +
        `${link(href(p.unsplashUrl), "Unsplash")}</p>`
    );
  });

  it("credits both sources in the footer", () => {
    const html = renderToStaticMarkup(createElement(Footer));
    expect(html).toContain('href="https://unsplash.com?utm_source=semesterly&amp;utm_medium=referral"');
    expect(html).toContain('href="https://commons.wikimedia.org/"');
    expect(html.replace(/<[^>]+>/g, "")).toContain("Photos via Unsplash and Wikimedia Commons");
  });
});

describe("credit rules", () => {
  it.each<[string, Partial<CommonsPhoto>]>([
    ["CC BY", { license: "CC BY 2.0", licenseUrl: "https://creativecommons.org/licenses/by/2.0/" }],
    ["a country version", { license: "CC BY-SA 3.0 de", licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/de/deed.en" }],
    ["CC0 with no author", { license: "CC0", licenseUrl: null, photographer: null, photographerUrl: null }],
    ["public domain", { license: "Public domain", licenseUrl: null }],
  ])("allows %s", (_, change) => {
    expect(creditProblems("pisa", { ...credit, ...change })).toEqual([]);
  });

  it.each<[string, Partial<CommonsPhoto>, string]>([
    ["a non-commercial license", { license: "CC BY-NC 4.0" }, "isn't allowed"],
    ["a no-changes license", { license: "CC BY-ND 4.0" }, "isn't allowed"],
    ["another license", { license: "GFDL" }, "isn't allowed"],
    ["a missing author", { photographer: null }, "named author"],
    ["an unknown author", { photographer: "Unknown author" }, "named author"],
    ["a missing license link", { licenseUrl: null }, "needs a licenseUrl"],
    ["another license's link", { licenseUrl: "https://creativecommons.org/licenses/by/4.0/" }, "needs a licenseUrl"],
    ["an http link", { photographerUrl: "http://example.com" }, "https"],
    ["a source that isn't Commons", { sourceUrl: "https://example.com/File:Pisa.jpg" }, "sourceUrl"],
    ["another trip's file", { file: "rome.jpg" }, "pisa.jpg"],
  ])("rejects %s", (_, change, message) => {
    expect(creditProblems("pisa", { ...credit, ...change }).join()).toContain(message);
  });
});

it("fetch-photos leaves Commons trips alone, even if the file is missing", () => {
  const unsplash = { rome: {} };
  const commons = { pisa: {} };
  expect(needsUnsplashPhoto("pisa", { unsplash, commons, fileExists: true })).toBe(false);
  expect(needsUnsplashPhoto("pisa", { unsplash, commons, fileExists: false })).toBe(false);
  expect(needsUnsplashPhoto("rome", { unsplash, commons, fileExists: true })).toBe(false);
  expect(needsUnsplashPhoto("rome", { unsplash, commons, fileExists: false })).toBe(true);
  expect(needsUnsplashPhoto("oslo", { unsplash, commons, fileExists: false })).toBe(true);
});

describe("importing a folder", () => {
  let dir: string;
  let folder: string;
  let root: string;
  const photosDir = () => path.join(root, "public/trips");
  const saved = () => JSON.parse(readFileSync(path.join(root, "src/data/commonsPhotos.json"), "utf8"));
  const jpg = (name: string, width = 800) =>
    sharp({ create: { width, height: 500, channels: 3, background: "green" } }).jpeg().toFile(path.join(folder, name));
  const credits = (value: unknown) => writeFileSync(path.join(folder, "credits.json"), JSON.stringify(value));
  const run = (checkOnly = false) =>
    importCommonsPhotos({ folder, root, tripIds: ["pisa", "rome", "oslo"], unsplash: { rome: {} }, checkOnly });

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "commons-"));
    folder = path.join(dir, "in");
    root = path.join(dir, "app");
    mkdirSync(folder);
    mkdirSync(photosDir(), { recursive: true });
    mkdirSync(path.join(root, "src/data"), { recursive: true });
    writeFileSync(path.join(root, "src/data/commonsPhotos.json"), "{}");
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it("adds photos, from an object or a list, and keeps earlier ones", async () => {
    await jpg("pisa.jpg");
    credits({ pisa: { ...credit, file: "pisa.jpg", extra: "dropped" } });
    expect(await run()).toEqual(["pisa"]);
    expect(saved()).toEqual({ pisa: credit });

    rmSync(path.join(folder, "pisa.jpg"));
    await jpg("oslo.jpg");
    credits([{ ...credit, file: "oslo.jpg" }]);
    await run();
    expect(Object.keys(saved())).toEqual(["oslo", "pisa"]);
    expect(readdirSync(photosDir()).sort()).toEqual(["oslo.jpg", "pisa.jpg"]);
  });

  it("changes nothing with --check", async () => {
    await jpg("pisa.jpg");
    credits({ pisa: credit });
    expect(await run(true)).toEqual(["pisa"]);
    expect(saved()).toEqual({});
    expect(readdirSync(photosDir())).toEqual([]);
  });

  it("adds nothing if any photo has a problem, and lists them all", async () => {
    await jpg("pisa.jpg");
    await jpg("oslo.jpg", 640);
    await jpg("rome.jpg");
    await jpg("stray.jpg");
    credits({ pisa: credit, oslo: { ...credit, file: "oslo.jpg" }, rome: { ...credit, file: "rome.jpg" }, "../x": credit });
    const error = await run().then(() => "", (e: Error) => e.message);
    expect(error).toContain("oslo: is 640 px wide");
    expect(error).toContain("rome: already has a photo");
    expect(error).toContain("../x: isn't a trip id");
    expect(error).toContain("stray.jpg: has no credit");
    expect(saved()).toEqual({});
    expect(readdirSync(photosDir())).toEqual([]);
  });

  it("won't replace a Commons photo or accept a missing or broken file", async () => {
    await jpg("pisa.jpg");
    credits({ pisa: credit });
    await run();
    await expect(run()).rejects.toThrow("already has a photo");

    credits({ oslo: { ...credit, file: "oslo.jpg" } });
    await expect(run()).rejects.toThrow("oslo.jpg is missing");
    writeFileSync(path.join(folder, "oslo.jpg"), "not a photo");
    await expect(run()).rejects.toThrow("can't be opened");
  });
});
