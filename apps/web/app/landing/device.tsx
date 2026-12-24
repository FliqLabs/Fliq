"use client";

import { useEffect, useRef } from "react";
import { DeviceFrame } from "./device-frame";

type Recording = { src: string; poster: string; label: string; width: number; height: number };

export function Device({ recording, className = "" }: { recording: Recording; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const player = video.current;
    if (!player) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let onScreen = false;
    const sync = () => {
      if (onScreen && !motion.matches) player.play().catch(() => undefined);
      else player.pause();
    };
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      sync();
    });
    observer.observe(player);
    motion.addEventListener("change", sync);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", sync);
    };
  }, []);

  return (
    <DeviceFrame className={className} island={false}>
      <video
        ref={video}
        src={recording.src}
        poster={recording.poster}
        aria-label={recording.label}
        width={recording.width}
        height={recording.height}
        muted
        loop
        playsInline
        preload="metadata"
        className="block h-auto w-full"
      />
    </DeviceFrame>
  );
}
