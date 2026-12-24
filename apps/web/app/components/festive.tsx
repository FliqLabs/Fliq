import type { CSSProperties } from "react";
import { isChristmas, offerEndsLine, offerTitle, type ReferralOffer } from "../lib/offer";
import "./festive.css";

// The Christmas dress for the invite pages. No hooks and no randomness, so the server and the browser draw the
// same thing and these work in server and client components alike.

/** A small pine with a star: the mark on the Christmas offer chip. */
function Pine() {
  return (
    <svg width="14" height="16" viewBox="0 0 14 16" aria-hidden="true">
      <path d="M7 2.6 10.4 7H8.9l3 3.9H9.6L12.6 14H1.4l3-3.1H2.1L5.1 7H3.6z" fill="#2fae5a" />
      <rect x="6" y="14" width="2" height="2" rx="0.5" fill="#8a5a2b" />
      <path d="m7 0 .7 1.5 1.6.2-1.2 1.1.3 1.6L7 3.6l-1.4.8.3-1.6-1.2-1.1 1.6-.2z" fill="#f5c542" />
    </svg>
  );
}

/** "Christmas offer · Ends 3 Jan". Pass `ends` when the line was worked out on the server. */
export function OfferChip({ offer, ends }: { offer: ReferralOffer; ends?: string }) {
  const line = ends ?? offerEndsLine(offer);
  return (
    <span className={`fliq-offer-chip${line === "Ended" ? " ended" : ""}`}>
      {isChristmas(offer) && <Pine />}
      <span>{offerTitle(offer)}</span>
      {line && (
        <>
          <i className="sep" aria-hidden="true" />
          <span className="ends">{line}</span>
        </>
      )}
    </span>
  );
}

const BULBS = ["#ff5a52", "#f5c542", "#3ecf6e", "#5aa9ff", "#ff7ac3"];

/**
 * A string of lights along the top edge of a card. The card needs `position: relative` and about 14px more room
 * at the top than usual. It is cropped to the card, so one length fits a phone and a desktop.
 */
export function StringLights() {
  return (
    <div className="fliq-lights" aria-hidden="true">
      {Array.from({ length: 24 }, (_, index) => {
        const colour = BULBS[index % BULBS.length];
        return (
          <svg key={index} width="40" height="26" viewBox="0 0 40 26">
            <path d="M0 4 Q20 13 40 4" fill="none" stroke="currentColor" strokeWidth="1.2" />
            <g className="bulb" style={{ "--d": `${((index * 7) % 5) * 0.55}s` } as CSSProperties}>
              <ellipse cx="20" cy="15.5" rx="3.1" ry="4.2" fill={colour} style={{ filter: `drop-shadow(0 0 4px ${colour})` }} />
            </g>
            <rect x="18.4" y="8.2" width="3.2" height="3.4" rx="0.8" fill="currentColor" />
          </svg>
        );
      })}
    </div>
  );
}

// Spread by a fixed rule, never Math.random, so the server and the browser agree on every flake.
function flake(index: number): CSSProperties {
  const a = (index * 37) % 100;
  const b = (index * 53) % 100;
  const c = (index * 71) % 100;
  return {
    "--x": `${a}%`,
    "--s": `${4 + (b % 5)}px`,
    "--o": (0.25 + (c % 45) / 100).toFixed(2),
    "--t": `${9 + (b % 9)}s`,
    "--d": `${-((c * 17) % 180) / 10}s`,
    "--w": `${(a % 2 === 0 ? 1 : -1) * (10 + (c % 30))}px`,
  } as CSSProperties;
}

/**
 * Gentle snow behind a page. The parent needs `position: relative; isolation: isolate`. `themed` takes the flake
 * colour from the wallet's theme, so it shows on the light theme too. Hidden when the visitor asks for less motion.
 */
export function Snow({ count = 36, themed = false }: { count?: number; themed?: boolean }) {
  return (
    <div className={`fliq-snow${themed ? " themed" : ""}`} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <i key={index} style={flake(index)} />
      ))}
    </div>
  );
}
