import { notFound } from "next/navigation";
import { dollarAppOn } from "../../lib/dollar-flag";
import { DollarSend } from "../dollar/send";

export default function CashOutPage() {
  if (!dollarAppOn) notFound();
  return <DollarSend start="bank" />;
}
