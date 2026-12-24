import { notFound } from "next/navigation";
import { dollarAppOn } from "../../../lib/dollar-flag";
import { CashOutTracker } from "./cash-out-tracker";

export default async function CashOutStatusPage({ params }: { params: Promise<{ cashOutId: string }> }) {
  if (!dollarAppOn) notFound();
  const { cashOutId } = await params;
  return <CashOutTracker cashOutId={cashOutId} />;
}
