"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { currencies } from "./currencies";

const symbols = ["$", ...currencies.map(({ symbol }) => symbol)];
const flipEvery = 2200;
const dropTime = 1500;

function CoinFace({ turn, back = false }: { turn: number; back?: boolean }) {
  const symbol = symbols[turn % symbols.length];
  return (
    <span className={`coin-face ${back ? "[transform:rotateY(180deg)]" : ""}`}>
      <span className={symbol.length > 1 ? "text-[0.075em] tracking-[-0.04em]" : "text-[0.13em]"}>
        {symbol}
      </span>
    </span>
  );
}

function Coin({ turn }: { turn: number }) {
  const isBackShowing = turn % 2 === 1;
  const hiddenTurn = Math.max(turn - 1, 0);
  return (
    <span className="wordmark-coin">
      <span className="coin-body" style={{ transform: `rotateY(${turn * 180}deg)` }}>
        <CoinFace turn={isBackShowing ? hiddenTurn : turn} />
        <CoinFace turn={isBackShowing ? turn : hiddenTurn} back />
      </span>
    </span>
  );
}

export function FooterWordmark() {
  const wordmark = useRef<HTMLDivElement>(null);
  const [landed, setLanded] = useState(false);
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    if (!wordmark.current) return;
    const observer = new IntersectionObserver(
      ([{ isIntersecting, intersectionRatio }]) => {
        if (intersectionRatio >= 0.6) setLanded(true);
        else if (!isIntersecting) setLanded(false);
      },
      { threshold: [0, 0.6] },
    );
    observer.observe(wordmark.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!landed || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let interval: ReturnType<typeof setInterval>;
    const flip = () => setTurn((current) => current + 1);
    const firstFlip = setTimeout(() => {
      flip();
      interval = setInterval(flip, flipEvery);
    }, dropTime);
    return () => {
      clearTimeout(firstFlip);
      clearInterval(interval);
    };
  }, [landed]);

  return (
    <div ref={wordmark} aria-hidden="true" data-landed={landed} className="wordmark">
      {["f", "l", "ı", "q"].map((letter, index) => (
        <span key={letter} className="wordmark-letter" style={{ "--i": index } as CSSProperties}>
          <span className="wordmark-glyph">{letter}</span>
          {letter === "ı" && <Coin turn={turn} />}
        </span>
      ))}
    </div>
  );
}
