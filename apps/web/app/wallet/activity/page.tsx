import { dollarAppOn } from "../../lib/dollar-flag";
import { DollarActivity } from "../dollar/activity";
import { ActivityPage } from "./activity-page";

export default function WalletActivityPage() {
  return dollarAppOn ? <DollarActivity /> : <ActivityPage />;
}
