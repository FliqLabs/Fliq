"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { landingContainer, pill } from "./styles";

const navigation = [
  { label: "Features", href: "/#features" },
  { label: "Currencies", href: "/#currencies" },
  { label: "Agents", href: "/agents" },
  { label: "Rates", href: "/rates" },
  { label: "Docs", href: "/docs/quickstart" },
];

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const headerMiddle = 40;

function useOverDark() {
  const [overDark, setOverDark] = useState(false);

  useEffect(() => {
    const update = () => {
      const darkSections = [...document.querySelectorAll('[data-surface="dark"]')];
      setOverDark(
        darkSections.some((section) => {
          const { top, bottom } = section.getBoundingClientRect();
          return top <= headerMiddle && bottom > headerMiddle;
        }),
      );
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return overDark;
}

export function LandingHeader() {
  const overDark = useOverDark();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <header
      onKeyDown={(event) => event.key === "Escape" && close()}
      data-over={overDark ? "dark" : "light"}
      className="group/header pointer-events-none fixed inset-x-0 top-0 z-50 pt-3 text-ink data-[over=dark]:text-white"
    >
      <div className={landingContainer}>
        <div className="pointer-events-auto relative">
          <div className="grid h-14 grid-cols-[1fr_auto] items-center glass rounded-full pr-2 pl-5 lg:grid-cols-[1fr_auto_1fr]">
            <Link
              href="/"
              aria-label="Fliq home"
              onClick={close}
              className={`inline-flex w-fit items-center gap-1.5 rounded-lg text-[21px] font-medium tracking-[-0.03em] ${focusRing}`}
            >
              <Image src="/logo.png" width={28} height={28} alt="" className="size-7" />
              fliq
            </Link>
            <nav aria-label="Main navigation" className="hidden items-center gap-1 lg:flex">
              {navigation.map(({ label, href }) => (
                <Link
                  key={label}
                  href={href}
                  aria-current={pathname === href ? "page" : undefined}
                  className={`rounded-full px-3.5 py-2 text-sm transition-[background-color] hover:bg-current/10 aria-[current=page]:bg-current/10 ${focusRing}`}
                >
                  {label}
                </Link>
              ))}
            </nav>
            <div className="flex items-center justify-end gap-1.5">
              <Link
                href="/sign-in"
                className={`hidden rounded-full px-3.5 py-2 text-sm transition-[background-color] hover:bg-current/10 sm:inline-flex ${focusRing}`}
              >
                Log in
              </Link>
              <Link
                href="/dashboard"
                className={`${pill.primary} h-10 px-4 text-sm group-data-[over=dark]/header:bg-white group-data-[over=dark]/header:text-ink`}
              >
                Get started
              </Link>
              <button
                type="button"
                aria-label={open ? "Close menu" : "Open menu"}
                aria-expanded={open}
                aria-controls="mobile-menu"
                onClick={() => setOpen(!open)}
                className={`grid size-10 place-items-center rounded-full lg:hidden ${focusRing}`}
              >
                <span
                  aria-hidden="true"
                  className={`col-start-1 row-start-1 h-[1.5px] w-[18px] bg-current transition-transform ${open ? "rotate-45" : "-translate-y-[3.5px]"}`}
                />
                <span
                  aria-hidden="true"
                  className={`col-start-1 row-start-1 h-[1.5px] w-[18px] bg-current transition-transform ${open ? "-rotate-45" : "translate-y-[3.5px]"}`}
                />
              </button>
            </div>
          </div>
          {open && (
            <nav
              id="mobile-menu"
              aria-label="Mobile navigation"
              className="absolute inset-x-0 top-full glass glass-thick mt-2 rounded-[28px] px-5 py-2 lg:hidden"
            >
              {[...navigation, { label: "Log in", href: "/sign-in" }].map(({ label, href }) => (
                <Link
                  key={label}
                  href={href}
                  onClick={close}
                  className={`block border-b border-current/10 py-3.5 text-lg tracking-[-0.02em] last:border-0 ${focusRing}`}
                >
                  {label}
                </Link>
              ))}
            </nav>
          )}
        </div>
      </div>
    </header>
  );
}
