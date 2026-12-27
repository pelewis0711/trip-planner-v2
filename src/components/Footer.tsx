import Link from "next/link";

export default function Footer() {
  return (
    <footer className="print:hidden mt-auto flex flex-wrap items-center justify-center gap-x-5 gap-y-1 border-t border-border px-4 py-4 text-center text-xs text-muted sm:px-6">
      <Link href="/privacy" className="underline-offset-2 hover:text-primary hover:underline">
        Privacy
      </Link>
      <span>
        <a
          href="https://unsplash.com?utm_source=semesterly&utm_medium=referral"
          target="_blank"
          rel="noopener noreferrer"
          className="underline-offset-2 hover:text-primary hover:underline"
        >
          Photos via Unsplash
        </a>{" "}
        and{" "}
        <a
          href="https://commons.wikimedia.org/"
          target="_blank"
          rel="noopener noreferrer"
          className="underline-offset-2 hover:text-primary hover:underline"
        >
          Wikimedia Commons
        </a>
      </span>
    </footer>
  );
}
