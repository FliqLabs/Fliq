import type { Metadata } from "next";
import { Suspense } from "react";
import { SiteFooter } from "../../components/site-footer";
import { SiteHeader } from "../../components/site-header";
import { siteContainer } from "../../components/site-container";
import { Snow } from "../../components/festive";
import { isChristmas, offerEnded, offerEndsLine, offerTitle, type ReferralOffer } from "../../lib/offer";
import { InviteClient } from "./invite-client";

const API_BASE = process.env.FLIQ_API_BASE_URL ?? "https://api-mainnet-64d65ef4.up.railway.app/v1";
// Where "Get fliq" sends people without the app. Set it to the App Store or TestFlight link when there is one.
const APP_URL = process.env.NEXT_PUBLIC_IOS_APP_URL ?? "/";

type Invite = {
  name: string;
  display_name: string | null;
  photo_url: string | null;
  friend_usd: string;
  friend_points: number;
  qualify_usd: string;
  // A limited offer and whether invites still take new friends. Replies from before the offer have neither.
  offer?: ReferralOffer | null;
  open?: boolean;
};

// Closed when the API says so, and also once the end time has passed, in case the reply was a moment old.
function isOpen(invite: Invite) {
  return invite.open !== false && !offerEnded(invite.offer);
}

type PageProps = { params: Promise<{ code: string }> };

function points(count: number) {
  return count === 1 ? "1 point" : `${count.toLocaleString("en-US")} points`;
}

function whole(usd: string) {
  const n = Number(usd);
  return Number.isInteger(n) ? `$${n}` : `$${usd}`;
}

async function lookup(code: string): Promise<Invite | null> {
  try {
    const response = await fetch(`${API_BASE}/referrals/${encodeURIComponent(code)}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return null;
    return (await response.json()) as Invite;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { code } = await params;
  const invite = await lookup(code);
  if (!invite) return { title: "Join fliq" };
  const who = invite.display_name ?? `@${invite.name}`;
  const title = `${who} invited you to fliq`;
  if (!isOpen(invite)) {
    const description = "This invite offer has ended. You can still get fliq, one dollar account for everything.";
    return { title, description, openGraph: { title, description } };
  }
  const start = `start with ${points(invite.friend_points)} after your first ${whole(invite.qualify_usd)}`;
  const description = invite.offer
    ? `${offerTitle(invite.offer)}, ${offerEndsLine(invite.offer).replace(/^E/, "e")}. Join with their link and ${start}.`
    : `Join with their link and ${start}.`;
  return { title, description, openGraph: { title, description } };
}

export default function InvitePage({ params }: PageProps) {
  return (
    <div className="relative isolate flex min-h-screen flex-col bg-[#0b0b0b] text-white">
      <SiteHeader />
      <main className={`${siteContainer} flex flex-1 flex-col items-center pb-20 pt-28 text-center`}>
        <Suspense fallback={<p className="text-sm text-[#999]">Looking up the invite…</p>}>
          <Invite params={params} />
        </Suspense>
      </main>
      <SiteFooter />
    </div>
  );
}

async function Invite({ params }: PageProps) {
  const { code } = await params;
  const invite = await lookup(code);
  if (!invite) {
    return (
      <>
        <h1 className="text-3xl font-medium tracking-tight sm:text-4xl">Join fliq</h1>
        <p className="mt-4 max-w-md text-[#a3a3a3]">
          This invite link is not one we know, or invites are paused right now. You can still get fliq.
        </p>
        <a
          href={APP_URL}
          className="mt-8 inline-flex h-12 items-center justify-center rounded-full bg-white px-7 text-sm font-medium text-black"
        >
          Get fliq
        </a>
      </>
    );
  }
  const open = isOpen(invite);
  const offer = invite.offer ?? null;
  const festive = open && isChristmas(offer);
  return (
    <>
      {festive && <Snow />}
      <InviteClient
        code={code.toLowerCase()}
        who={invite.display_name ?? `@${invite.name}`}
        photoURL={invite.photo_url}
        friendPoints={points(invite.friend_points)}
        qualifyUSD={whole(invite.qualify_usd)}
        appURL={APP_URL}
        tapURL={`${API_BASE}/referrals/clicks/${encodeURIComponent(code.toLowerCase())}`}
        open={open}
        offer={offer}
        // Worked out here, on the server, so the page and the browser never disagree about the day.
        offerEnds={offer ? offerEndsLine(offer) : null}
      />
    </>
  );
}
