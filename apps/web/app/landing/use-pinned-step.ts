"use client";

import { useEffect, type RefObject } from "react";

const pinnedLayout = "(min-width: 64rem) and (min-height: 700px) and (prefers-reduced-motion: no-preference)";

export function usePinnedStep(
  track: RefObject<HTMLElement | null>,
  steps: number,
  onStep: (step: number) => void,
) {
  useEffect(() => {
    const layout = window.matchMedia(pinnedLayout);
    let current = 0;

    const update = () => {
      if (!track.current || !layout.matches) return;
      const { top, height } = track.current.getBoundingClientRect();
      const progress = -top / (height - window.innerHeight);
      const step = Math.min(steps - 1, Math.max(0, Math.floor(progress * steps)));
      if (step === current) return;
      current = step;
      onStep(step);
    };

    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, [track, steps, onStep]);
}
