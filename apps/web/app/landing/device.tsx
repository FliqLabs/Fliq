"use client";

import { useEffect, useRef } from "react";
import { DeviceFrame } from "./device-frame";

type Recording = { src: string; poster: string; label: string; width: number; height: number };

export function Device({ recording, className = "" }: { recording: Recording; className?: string }) {
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => {
      if (motion.matches) video.current?.pause();
      else video.current?.play().catch(() => undefined);
    };
    sync();
    motion.addEventListener("change", sync);
    return () => motion.removeEventListener("change", sync);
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
