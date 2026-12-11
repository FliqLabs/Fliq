import { dollarAppOn } from "../lib/dollar-flag";
import { DollarHome } from "./dollar/home";
import { WalletHome } from "./home";

export default function WalletHomePage() {
  return dollarAppOn ? <DollarHome /> : <WalletHome />;
}
