"use client";

import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { MORE_NAV, isActive, isMoreActive } from "./nav";
import { useDropdown } from "./useDropdown";

// "More" pill at the end of the desktop nav: holds the social screens
// (Friends, Find people). Lights up like a nav pill when you're on one of them.
export default function NavMoreMenu({ pathname }: { pathname: string }) {
  const { open, setOpen, close, rootRef, triggerRef, menuRef, onMenuKeyDown, onTriggerKeyDown } = useDropdown();
  const active = isMoreActive(pathname);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="nav-more-menu"
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className={`hdr-ctl ${active ? "hdr-ctl-active" : ""}`}
      >
        More
        <ChevronDown size={16} aria-hidden className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div
          id="nav-more-menu"
          ref={menuRef}
          role="menu"
          aria-label="More pages"
          onKeyDown={onMenuKeyDown}
          className="hdr-menu left-0 w-44"
        >
          {MORE_NAV.map((item) => {
            const here = isActive(item.href, pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                role="menuitem"
                aria-current={here ? "page" : undefined}
                onClick={() => close(false)}
                className={`hdr-menu-item ${here ? "hdr-menu-item-active" : ""}`}
              >
                {item.label}
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
