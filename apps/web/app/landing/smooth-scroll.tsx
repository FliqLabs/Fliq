"use client";

import Lenis from "lenis";
import { useEffect } from "react";

const settings = { autoRaf: true, lerp: 0.065, wheelMultiplier: 0.85 };

const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

function sectionFor(event: MouseEvent) {
  const isPlainClick =
    event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
  if (!isPlainClick || !(event.target instanceof Element)) return null;
  const link = event.target.closest("a");
  if (!link?.hash || link.origin !== location.origin || link.pathname !== location.pathname) return null;
  return document.getElementById(link.hash.slice(1));
}

export function SmoothScroll() {
  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    // Lenis listens to touches in a way that makes phones wait for the page before they scroll.
    const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
    let lenis: Lenis | undefined;

    const sync = () => {
      lenis?.destroy();
      lenis = mouse.matches && !reducedMotion.matches ? new Lenis(settings) : undefined;
    };
    const glideToSection = (event: MouseEvent) => {
      const section = sectionFor(event);
      if (!section || reducedMotion.matches) return;
      event.preventDefault();
      if (!lenis) {
        section.scrollIntoView({ behavior: "smooth" });
        return;
      }
      lenis.scrollTo(section, {
        duration: 2,
        easing: easeInOut,
        // The Next router jumps to the hash as soon as the URL changes, so change it on arrival.
        onComplete: () => history.pushState(null, "", `#${section.id}`),
      });
    };

    sync();
    reducedMotion.addEventListener("change", sync);
    mouse.addEventListener("change", sync);
    // Capture runs before next/link, which would jump straight to the section.
    document.addEventListener("click", glideToSection, true);
    return () => {
      lenis?.destroy();
      reducedMotion.removeEventListener("change", sync);
      mouse.removeEventListener("change", sync);
      document.removeEventListener("click", glideToSection, true);
    };
  }, []);

  return null;
}
