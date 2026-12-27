"use client";

import { useState } from "react";
import SetupWizardModal from "./SetupWizardModal";

/** What Catalog, Calendar and Itinerary show before a host city and semester
 * dates exist. One component so the three can't drift apart. */
export default function SetupPrompt({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="page">
      <div className="mx-auto max-w-md py-12 text-center sm:py-20">
        <h1 className="font-heading text-2xl font-semibold text-ink">Set your city and dates first</h1>
        <p className="mt-2 text-sm text-muted">{children}</p>
        <button type="button" onClick={() => setOpen(true)} className="btn btn-primary btn-lg mt-5">
          Set up my semester
        </button>
      </div>
      {open && <SetupWizardModal onClose={() => setOpen(false)} />}
    </div>
  );
}
