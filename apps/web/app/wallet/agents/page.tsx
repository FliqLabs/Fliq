import { redirect } from "next/navigation";
import { dollarAppOn } from "../../lib/dollar-flag";
import { AgentsPage } from "./agents-page";

export default function WalletAgentsPage() {
  // Agents spend from the old vault, which the dollar account does not have.
  if (dollarAppOn) redirect("/wallet");
  return <AgentsPage />;
}
