import { notFound } from "next/navigation";
import { dollarAppOn } from "../../lib/dollar-flag";
import { CashOutFlow } from "./cash-out-flow";

export default function CashOutPage() {
  if (!dollarAppOn) notFound();
  return <CashOutFlow />;
}
