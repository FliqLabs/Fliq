"use client";

import { useEffect, useState, type MouseEvent } from "react";
import { OfferChip, StringLights } from "../../components/festive";
import { isChristmas, type ReferralOffer } from "../../lib/offer";

type Props = {
  code: string;
  who: string;
  photoURL: string | null;
  friendPoints: string;
  qualifyUSD: string;
  appURL: string;
  /** Tells the API this phone opened the invite, so fliq fills the inviter in after a fresh install. */
  tapURL: string;
  /** False once a limited offer has ended: the code no longer adds points, but the page still leads to fliq. */
  open: boolean;
  offer: ReferralOffer | null;
  /** "Ends 3 Jan", from the server. */
  offerEnds: string | null;
};

// Fire and forget: no body and no headers, so the browser sends it cross-origin without asking the API first.
function recordTap(url: string) {
  try {
    if (navigator.sendBeacon?.(url)) return;
    void fetch(url, { method: "POST", mode: "no-cors", keepalive: true }).catch(() => {});
  } catch {
    // The invite still works by hand without it.
  }
}

export function InviteClient({ code, who, photoURL, friendPoints, qualifyUSD, appURL, tapURL, open, offer, offerEnds }: Props) {
  const [copied, setCopied] = useState(false);
  const festive = open && isChristmas(offer);

  useEffect(() => {
    if (open) recordTap(tapURL);
  }, [open, tapURL]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  // Safari answers fliq:// with "the address is invalid" when the app isn't installed, so the app link is the
  // secondary choice and falls through to the iPhone download when nothing took the tap.
  function openApp(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    void copy();
    const fallback = setTimeout(() => {
      if (document.visibilityState === "visible") window.location.href = appURL;
    }, 1_500);
    document.addEventListener("visibilitychange", () => clearTimeout(fallback), { once: true });
    window.location.href = `fliq://invite/${encodeURIComponent(code)}`;
  }

  return (
    <>
      {photoURL ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoURL} alt="" className="h-20 w-20 rounded-full object-cover" />
      ) : (
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#242424] text-2xl font-medium">
          {who.replace("@", "").slice(0, 1).toUpperCase()}
        </div>
      )}
      {offer && (
        <div className="mt-6">
          <OfferChip offer={offer} ends={open ? (offerEnds ?? undefined) : "Ended"} />
        </div>
      )}
      <h1 className={`${offer ? "mt-4" : "mt-6"} text-3xl font-medium tracking-tight sm:text-4xl`}>
        {who} invited you to fliq
      </h1>
      {open ? (
        <p className="mt-4 max-w-md text-[#a3a3a3]">
          One dollar account for everything. Join with their code and you start with {friendPoints} after your first{" "}
          {qualifyUSD} moves. They get points too.
        </p>
      ) : (
        <>
          <p className="mt-4 max-w-md text-[#a3a3a3]">
            This invite offer has ended, so joining with this link no longer adds points. You can still get fliq: one
            dollar account for everything.
          </p>
          <a
            href={appURL}
            className="mt-8 inline-flex h-12 w-full max-w-sm items-center justify-center rounded-full bg-white text-sm font-medium text-black"
          >
            Get fliq for iPhone
          </a>
        </>
      )}

      {open && (
        <>
          <div
            className={`relative mt-10 w-full max-w-sm rounded-[20px] border border-[#2c2c2c] bg-[#1a1a1a] p-5 text-left ${festive ? "pt-9" : ""}`}
          >
            {festive && <StringLights />}
            <p className="text-xs uppercase tracking-wide text-[#6e6e6e]">Invite code</p>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="font-mono text-xl">{code}</span>
              <button
                type="button"
                onClick={copy}
                className="h-9 rounded-full bg-white/10 px-4 text-sm font-medium hover:bg-white/15"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="mt-3 text-sm text-[#a3a3a3]">
              Paste it when fliq asks “Did a friend invite you?” after you pick your name.
            </p>
          </div>

          <a
            href={appURL}
            onClick={() => void copy()}
            className="mt-8 inline-flex h-12 w-full max-w-sm items-center justify-center rounded-full bg-white text-sm font-medium text-black"
          >
            Get fliq for iPhone
          </a>
          <a
            href={`fliq://invite/${encodeURIComponent(code)}`}
            onClick={openApp}
            className="mt-3 text-sm text-[#a3a3a3] underline-offset-4 hover:underline"
          >
            Already have fliq? Open it
          </a>
        </>
      )}
    </>
  );
}
