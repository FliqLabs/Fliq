import { redirect } from "next/navigation";
import { dollarAppOn } from "../../../lib/dollar-flag";
import { WalletSendFlow } from "./wallet-send-flow";

export default function WalletSendPage() {
  // The dollar account never sends to outside wallets from the web, so it never shows networks or explorer links.
  if (dollarAppOn) redirect("/wallet/send");
  return <WalletSendFlow />;
}
