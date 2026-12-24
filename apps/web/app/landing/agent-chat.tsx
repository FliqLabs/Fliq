"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DeviceFrame } from "./device-frame";

function Step({ playing, delay, children }: { playing: boolean; delay: number; children: ReactNode }) {
  return (
    <li
      style={{ animationDelay: `${delay}ms` }}
      className={`motion-reduce:animate-none motion-reduce:opacity-100 ${playing ? "animate-rise" : "opacity-0"}`}
    >
      {children}
    </li>
  );
}

function Ask({ children }: { children: ReactNode }) {
  return (
    <p className="ml-auto w-fit max-w-[82%] rounded-[18px] rounded-br-md bg-[#7158ff] px-3.5 py-2 text-[13px] leading-[1.4] text-white">
      {children}
    </p>
  );
}

function Answer({ children }: { children: ReactNode }) {
  return <p className="max-w-[92%] text-[13px] leading-[1.45] text-white/85">{children}</p>;
}

function PaymentCard() {
  return (
    <div className="rounded-[18px] border border-white/10 bg-white/[0.06] p-3.5 text-[12px]">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-white/55">
          <Image src="/logo.png" alt="" width={16} height={16} className="size-4" />
          fliq
        </span>
        <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
          Paid
        </span>
      </div>
      <p className="mt-2.5 text-[26px] leading-none font-medium tracking-[-0.03em] tabular-nums">₦30,000</p>
      <p className="mt-1.5 text-white/55">To Dara Okonkwo · GTBank</p>
      <div className="mt-3.5 border-t border-white/10 pt-3">
        <div className="flex justify-between gap-2">
          <span className="text-white/55">Claude today</span>
          <span className="tabular-nums">₦30,000 of ₦150,000</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
          <div className="h-full w-1/5 rounded-full bg-[linear-gradient(90deg,#d2c4ff,#7158ff)]" />
        </div>
      </div>
    </div>
  );
}

export function AgentChat({ className = "" }: { className?: string }) {
  const chat = useRef<HTMLUListElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!chat.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setPlaying(true);
        observer.disconnect();
      },
      { threshold: 0.35 },
    );
    observer.observe(chat.current);
    return () => observer.disconnect();
  }, []);

  return (
    <DeviceFrame className={className}>
      <div className="flex h-[596px] flex-col bg-[#0c0b14] text-white">
        <div className="flex items-center justify-between px-7 pt-3.5 text-[13px] font-semibold">
          <span>9:41</span>
          <svg width="22" height="11" viewBox="0 0 22 11" fill="none" aria-hidden="true">
            <rect x="0.5" y="0.5" width="18" height="10" rx="3" stroke="currentColor" opacity="0.5" />
            <rect x="2" y="2" width="15" height="7" rx="1.8" fill="currentColor" />
            <path d="M20.5 4v3" stroke="currentColor" strokeLinecap="round" opacity="0.5" />
          </svg>
        </div>
        <div className="flex items-center gap-2.5 border-b border-white/10 px-4 pt-6 pb-3">
          <Image src="/app/claude.webp" alt="" width={32} height={32} className="size-8 rounded-full" />
          <div>
            <p className="text-[14px] leading-tight font-medium">Claude</p>
            <p className="flex items-center gap-1.5 text-[11px] text-white/55">
              <span className="size-1.5 rounded-full bg-emerald-400" />
              fliq connected
            </p>
          </div>
        </div>
        <ul ref={chat} aria-label="Example chat" className="flex flex-1 flex-col gap-3.5 px-4 pt-4">
          <Step playing={playing} delay={200}>
            <Ask>Send ₦30,000 to Dara for rent</Ask>
          </Step>
          <Step playing={playing} delay={1100}>
            <Answer>Done. It went from your fliq balance, inside your limits.</Answer>
          </Step>
          <Step playing={playing} delay={1700}>
            <PaymentCard />
          </Step>
          <Step playing={playing} delay={3000}>
            <Ask>Now send ₦80,000 more</Ask>
          </Step>
          <Step playing={playing} delay={3900}>
            <Answer>
              fliq refused that one. It&apos;s over your ₦50,000 limit per payment, so nothing moved.
            </Answer>
          </Step>
        </ul>
        <div aria-hidden="true" className="px-3 pb-4">
          <div className="flex h-10 items-center rounded-full border border-white/10 bg-white/[0.05] px-4 text-[13px] text-white/40">
            Message Claude
          </div>
        </div>
      </div>
    </DeviceFrame>
  );
}
