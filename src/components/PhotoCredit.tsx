import type { ReactNode } from "react";
import type { AnyTripPhoto } from "@/lib/tripPhotos";

function CreditLink({ href, children }: { href: string | null; children: ReactNode }) {
  if (!href) return children;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="link">{children}</a>
  );
}

/** The credit line under a trip's photo. */
export default function PhotoCredit({ photo }: { photo: AnyTripPhoto }) {
  if ("unsplashUrl" in photo) {
    return (
      <p className="mt-1 text-xs text-muted">
        Photo:{" "}
        <CreditLink href={photo.photographerUrl}>{photo.photographer}</CreditLink>,{" "}
        <CreditLink href={photo.unsplashUrl}>Unsplash</CreditLink>
      </p>
    );
  }
  return (
    // Commons author names can be long and unbroken, so let them wrap.
    <p className="mt-1 text-xs text-muted wrap-anywhere">
      Photo:{" "}
      {photo.photographer && (
        <><CreditLink href={photo.photographerUrl}>{photo.photographer}</CreditLink>,{" "}</>
      )}
      <CreditLink href={photo.sourceUrl}>Wikimedia Commons</CreditLink>,{" "}
      <CreditLink href={photo.licenseUrl}>{photo.license}</CreditLink>
      {/* CC BY and CC BY-SA ask us to say the photo was changed. */}
      {photo.license.startsWith("CC BY") && " (resized)"}
    </p>
  );
}
