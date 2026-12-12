import { dollarAppOn } from "../../lib/dollar-flag";
import { DollarAdd } from "../dollar/add";
import { AddMoney } from "./add-money";

export default function AddMoneyPage() {
  return dollarAppOn ? <DollarAdd /> : <AddMoney />;
}
