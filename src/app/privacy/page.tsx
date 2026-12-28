import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy — WhereNext",
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6">
      <div className="rounded-card border border-border bg-surface p-6 sm:p-8">
        <h1 className="font-heading text-2xl font-semibold text-ink">Privacy</h1>

        <div className="mt-5 space-y-4 text-sm text-muted">
          <p>
            {/* Explicit {" "} after each </b>: the build drops a plain leading space
                when the text that follows contains an HTML entity (&apos; etc.). */}
            <b className="text-ink">You need an account to use WhereNext.</b>{" "}You sign in with an
            emailed code or Google, and new accounts need a university email address. We store that
            email address to identify your account.
          </p>
          <p>
            <b className="text-ink">Your plans live on your device and in your account.</b>{" "}Your setup
            answers (host city, universities, semester dates), trips, and budgets are saved in your
            browser (so the app works offline) and synced to a private database tied to your account,
            so you can pick up where you left off on another device. That&apos;s everything we keep, and
            nobody else can see it unless you share a plan. Signing
            out doesn&apos;t erase the copy saved in that browser, so be careful on a shared computer.
            Unsaved changes to your profile stay in that browser tab until you save, cancel, sign out,
            or close the tab.
          </p>
          <p>
            <b className="text-ink">If you share a plan</b>{" "}with a view link, anyone who has that link
            can see that plan — no account needed. A &ldquo;collaborate&rdquo; link lets people edit it
            and leave votes/comments once they sign in. You can turn sharing off anytime from a
            plan&apos;s card in Plans.
          </p>
          <p>
            <b className="text-ink">Your profile is private until you change that.</b>{" "}If you create
            a profile (you must be 18 or older), your friends see your name and username. Every other
            detail &mdash; photo, bio, universities, interests and the rest &mdash; stays hidden until
            you turn it on in Privacy settings, where you also choose who sees it. Your email
            address is never shown to anyone.
          </p>
          <p>
            <b className="text-ink">We don&apos;t sell or share your data</b>{" "}with third parties.
            Booking links (flights, hotels, activities) take you to those sites directly — they have
            their own separate privacy policies.
          </p>
        </div>
      </div>
    </div>
  );
}
