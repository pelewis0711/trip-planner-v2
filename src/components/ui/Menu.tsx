"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

export interface MenuItem {
  label: string;
  href?: string;
  onSelect?: () => void;
  danger?: boolean;
  active?: boolean;
  disabled?: boolean;
}

/** Closes an open popover on an outside press or Escape. Shared by Menu and
 * the header's plan switcher. */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, root, trigger };
}

/** Button that opens a short list of links or actions. Arrow keys move,
 * Escape closes and returns focus to the button. */
export default function Menu({
  label,
  children,
  items,
  header,
  className = "btn btn-secondary btn-sm",
  align = "right",
  side = "bottom",
}: {
  /** Accessible name; required when the button is only an icon. */
  label?: string;
  children: React.ReactNode;
  items: MenuItem[];
  header?: React.ReactNode;
  className?: string;
  align?: "left" | "right";
  side?: "top" | "bottom";
}) {
  const { open, setOpen, root, trigger } = usePopover();
  const list = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent) {
    const all = [...(list.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const at = all.indexOf(document.activeElement as HTMLElement);
    const to =
      e.key === "ArrowDown" ? (at + 1) % all.length
      : e.key === "ArrowUp" ? (at - 1 + all.length) % all.length
      : e.key === "Home" ? 0
      : e.key === "End" ? all.length - 1
      : -1;
    if (e.key === "Tab") setOpen(false);
    if (to < 0) return;
    e.preventDefault();
    all[to]?.focus();
  }

  const itemClass = (i: MenuItem) =>
    `flex min-h-9 w-full items-center rounded-lg px-3 text-left text-sm font-medium outline-none focus-visible:bg-primary-soft hover:bg-primary-soft disabled:opacity-50 pointer-coarse:min-h-11 ${
      i.danger ? "text-danger" : i.active ? "bg-primary-soft text-primary" : "text-ink"
    }`;

  return (
    <div ref={root} className="relative">
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
        className={className}
      >
        {children}
      </button>
      {open && (
        <div className={`popover min-w-48 ${align === "right" ? "right-0" : "left-0"} ${side === "top" ? "top-auto! bottom-[calc(100%+0.4rem)]" : ""}`}>
          {header && <div className="mb-1 border-b border-border px-3 pt-1.5 pb-2.5">{header}</div>}
          <div ref={list} id={id} role="menu" onKeyDown={onKeyDown}>
            {items.map((i) =>
              i.href ? (
                <Link key={i.label} href={i.href} role="menuitem" tabIndex={-1} aria-current={i.active ? "page" : undefined} onClick={() => setOpen(false)} className={itemClass(i)}>
                  {i.label}
                </Link>
              ) : (
                <button
                  key={i.label}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  disabled={i.disabled}
                  onClick={() => {
                    setOpen(false);
                    trigger.current?.focus();
                    i.onSelect?.();
                  }}
                  className={itemClass(i)}
                >
                  {i.label}
                </button>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
