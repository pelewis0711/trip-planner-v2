import Image from "next/image";
import { getTripPhoto } from "@/lib/tripPhotos";
import ImagePlaceholder from "./ImagePlaceholder";

/** Renders a trip's photo (Unsplash or Wikimedia Commons, see
 * src/lib/tripPhotos.ts), or a tasteful placeholder with the trip name if it
 * has none -- never a broken image. */
export default function TripPhoto({
  tripId,
  name,
  country,
  ratio = "aspect-[4/3]",
  className = "",
  sizes,
  priority,
}: {
  tripId: string;
  name: string;
  country: string;
  ratio?: string;
  className?: string;
  sizes?: string;
  priority?: boolean;
}) {
  const photo = getTripPhoto(tripId);

  if (!photo) {
    return <ImagePlaceholder ratio={ratio} className={className} label={name} />;
  }

  return (
    <div className={`relative overflow-hidden rounded-[calc(var(--radius-card)-4px)] ${ratio} ${className}`}>
      <Image
        src={photo.file}
        alt={`${name}, ${country}`}
        fill
        sizes={sizes ?? "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 320px"}
        // York Minster's spires reach the top of the photo, so crop from the bottom.
        className={`object-cover ${tripId === "york" ? "object-top" : ""}`}
        priority={priority}
      />
    </div>
  );
}
