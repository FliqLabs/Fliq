import type { Metadata } from "next";
import { InvitePage } from "./invite-page";

export const metadata: Metadata = { title: "Invite friends | fliq" };

export default function WalletInvitePage() {
  return <InvitePage />;
}
