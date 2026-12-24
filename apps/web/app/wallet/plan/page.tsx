import { PageState } from "../../components/app/ui";
import { dollarAppOn } from "../../lib/dollar-flag";
import { PlanPage } from "./plan-page";

export default function WalletPlanPage() {
  if (!dollarAppOn) return <PageState message="fliq Plus comes with your dollar balance, which is not open here yet." />;
  return <PlanPage />;
}
