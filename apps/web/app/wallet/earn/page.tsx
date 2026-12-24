import { notFound } from "next/navigation";
import { dollarAppOn } from "../../lib/dollar-flag";
import { DollarEarn } from "./earn";

export default function EarnPage() {
  if (!dollarAppOn) notFound();
  return <DollarEarn />;
}
