"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuthStore } from "@/lib/store/auth";
import { createClient } from "@/lib/supabase/client";
import {
  dismissTutorial,
  fetchTutorialPreference,
} from "@/lib/supabase/tutorial";
import {
  TUTORIAL_SECTIONS,
  REPLAY_TUTORIAL_EVENT,
  isTutorialPage,
  nextTutorialPosition,
  previousTutorialPosition,
  readTutorialReceipt,
  writeTutorialReceipt,
  tutorialStorageKey,
  type TutorialPosition,
  type TutorialReceipt,
} from "@/lib/tutorial";

// Access storage inside the helpers' try/catch, including browsers that deny
// the localStorage getter itself (private mode / restricted storage).
const browserStorage = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) =>
    window.localStorage.setItem(key, value),
};

export default function WelcomeTutorial() {
  const userId = useAuthStore((s) => s.user?.id);
  // Remount on account changes so pending reads and tour state cannot leak.
  return userId ? <AccountTutorial key={userId} userId={userId} /> : null;
}

function AccountTutorial({ userId }: { userId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [view, setView] = useState<"closed" | "welcome" | TutorialPosition>(
    "closed",
  );
  const handled = useRef(false);
  const replaying = useRef(false);
  const receipt = useRef<TutorialReceipt | null>(null);
  const syncing = useRef(false);
  const panel = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const eligible = isTutorialPage(pathname);
  const visible = view !== "closed" && eligible;
  const position = typeof view === "object" ? view : null;
  const section = position ? TUTORIAL_SECTIONS[position.section] : null;
  const onPage = section?.href === pathname;

  useEffect(() => {
    let live = true;
    async function syncReceipt() {
      const current = receipt.current;
      if (
        !current ||
        current.synced ||
        syncing.current ||
        useAuthStore.getState().user?.id !== userId
      )
        return;
      syncing.current = true;
      try {
        const ok = await dismissTutorial(
          createClient(),
          userId,
          current.dismissedAt,
        );
        if (live && ok && receipt.current === current) {
          receipt.current = { ...current, synced: true };
          writeTutorialReceipt(browserStorage, userId, receipt.current);
        }
      } catch {
        /* Retry after reconnect or on the next visit. */
      } finally {
        syncing.current = false;
      }
    }
    async function check() {
      if (!live) return;
      receipt.current ??= readTutorialReceipt(browserStorage, userId);
      if (receipt.current) {
        handled.current = true;
        await syncReceipt();
        return;
      }
      if (!eligible || handled.current) return;
      try {
        const preference = await fetchTutorialPreference(
          createClient(),
          userId,
        );
        if (!live || handled.current) return;
        if (preference?.tutorial_dismissed_at) {
          handled.current = true;
          receipt.current = {
            dismissedAt: preference.tutorial_dismissed_at,
            synced: true,
          };
          writeTutorialReceipt(browserStorage, userId, receipt.current);
        } else if (preference?.onboarded_at) {
          handled.current = true;
          opener.current =
            document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null;
          setView("welcome");
        }
      } catch {
        /* Do not interrupt setup or mistake an offline read for a new user. */
      }
    }
    function replay(event: Event) {
      if ((event as CustomEvent<string>).detail !== userId) return;
      handled.current = true;
      replaying.current = true;
      opener.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setView("welcome");
    }
    function storage(event: StorageEvent) {
      if (event.key !== tutorialStorageKey(userId)) return;
      const saved = readTutorialReceipt(browserStorage, userId);
      if (!saved) return;
      receipt.current = saved;
      handled.current = true;
      if (!replaying.current) setView("closed");
    }
    void check();
    window.addEventListener(REPLAY_TUTORIAL_EVENT, replay);
    window.addEventListener("online", check);
    window.addEventListener("focus", check);
    window.addEventListener("wherenext-tutorial-dismissed", syncReceipt);
    window.addEventListener("wherenext-setup-saved", check);
    window.addEventListener("storage", storage);
    return () => {
      live = false;
      window.removeEventListener(REPLAY_TUTORIAL_EVENT, replay);
      window.removeEventListener("online", check);
      window.removeEventListener("focus", check);
      window.removeEventListener("wherenext-tutorial-dismissed", syncReceipt);
      window.removeEventListener("wherenext-setup-saved", check);
      window.removeEventListener("storage", storage);
    };
  }, [userId, eligible, pathname]);

  useEffect(() => {
    if (!visible || !panel.current) return;
    const previous = document.body.style.paddingBottom;
    const element = panel.current;
    const resize = new ResizeObserver(() => {
      document.body.style.paddingBottom = `${element.offsetHeight + 100}px`;
    });
    resize.observe(element);
    return () => {
      resize.disconnect();
      document.body.style.paddingBottom = previous;
    };
  }, [visible]);

  useEffect(() => {
    if (visible) title.current?.focus({ preventScroll: true });
  }, [view, visible, onPage]);

  function finish() {
    handled.current = true;
    replaying.current = false;
    setView("closed");
    receipt.current ??= {
      dismissedAt: new Date().toISOString(),
      synced: false,
    };
    writeTutorialReceipt(browserStorage, userId, receipt.current);
    window.dispatchEvent(new Event("wherenext-tutorial-dismissed"));
    if (opener.current?.isConnected && opener.current !== document.body)
      opener.current.focus();
    else {
      const heading = document.querySelector<HTMLElement>("main h1, main h2");
      if (heading) {
        heading.setAttribute("tabindex", "-1");
        heading.focus({ preventScroll: true });
      }
    }
  }

  function go(next: TutorialPosition | null) {
    if (!next) {
      finish();
      return;
    }
    setView(next);
    const href = TUTORIAL_SECTIONS[next.section].href;
    if (pathname !== href) router.replace(href);
  }

  if (!visible) return null;
  const last =
    position &&
    position.section === TUTORIAL_SECTIONS.length - 1 &&
    position.tip === 1;
  return (
    <aside
      ref={panel}
      role="dialog"
      aria-modal="false"
      aria-labelledby="tutorial-title"
      aria-describedby="tutorial-copy"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          finish();
        }
      }}
      className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[60] max-h-[60dvh] overflow-y-auto rounded-2xl border border-primary/25 bg-surface p-4 shadow-2xl sm:inset-x-auto sm:right-5 sm:w-[390px] sm:p-5 xl:bottom-5 print:hidden"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-primary">
          {position
            ? `Page ${position.section + 1} of ${TUTORIAL_SECTIONS.length} · Tip ${position.tip + 1} of 2`
            : "A quick look around"}
        </span>
        <button
          type="button"
          onClick={finish}
          className="min-h-11 shrink-0 px-2 text-sm font-semibold text-muted hover:text-ink"
        >
          Skip tutorial
        </button>
      </div>
      <h2
        ref={title}
        id="tutorial-title"
        tabIndex={-1}
        className="font-heading text-2xl text-ink focus:outline-none"
      >
        {section ? section.title : "Welcome to WhereNext"}
      </h2>
      <p id="tutorial-copy" className="mt-2 text-sm leading-relaxed text-muted">
        {section && position
          ? onPage
            ? section.tips[position.tip]
            : "Exploring another page? Return to this section when you’re ready, or skip ahead."
          : "A brief tour of each main page, with two quick tips per page. You can explore as you go, skip any section, or leave anytime. Replay it later in Settings."}
      </p>
      {position ? (
        <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              className="btn btn-secondary btn-md min-h-11"
              onClick={() => {
                const prev = previousTutorialPosition(position);
                if (prev) go(prev);
                else setView("welcome");
              }}
            >
              Back
            </button>
            {!onPage ? (
              <button
                type="button"
                className="btn btn-primary btn-md min-h-11"
                onClick={() => router.replace(section!.href)}
              >
                Return to section
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary btn-md min-h-11"
                onClick={() => go(nextTutorialPosition(position))}
              >
                {last
                  ? "Finish tutorial"
                  : position.tip === 0
                    ? "Show me how"
                    : "Next page"}
              </button>
            )}
          </div>
          <button
            type="button"
            className="mt-1 min-h-11 w-full text-sm font-semibold text-primary"
            onClick={() => go(nextTutorialPosition(position, true))}
          >
            Skip this section
          </button>
        </>
      ) : (
        <button
          type="button"
          className="btn btn-primary btn-md mt-4 min-h-11 w-full"
          onClick={() => go({ section: 0, tip: 0 })}
        >
          Start tutorial
        </button>
      )}
    </aside>
  );
}
