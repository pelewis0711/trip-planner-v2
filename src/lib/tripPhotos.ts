import { TRIP_PHOTOS, type TripPhoto } from "@/data/tripPhotos";
import COMMONS from "@/data/commonsPhotos.json";

/** A Wikimedia Commons photo. `commonsPhotos.json` is written only by
 * scripts/import-commons-photos.mjs. */
export interface CommonsPhoto {
  file: string;
  /** Null only when the license doesn't require a name (CC0, public domain). */
  photographer: string | null;
  photographerUrl: string | null;
  sourceUrl: string;
  license: string;
  licenseUrl: string | null;
}

export type AnyTripPhoto = TripPhoto | CommonsPhoto;

export const COMMONS_PHOTOS: Record<string, CommonsPhoto> = COMMONS;

/** The one place the app looks up a trip's photo, whichever source it came from. */
export function getTripPhoto(tripId: string): AnyTripPhoto | undefined {
  return TRIP_PHOTOS[tripId] ?? COMMONS_PHOTOS[tripId];
}
