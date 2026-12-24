import { Suspense } from "react";
import { PageState } from "../../components/app/ui";
import { dollarAppOn } from "../../lib/dollar-flag";
import { DollarSendFromLink } from "../dollar/send";
import { SendFlow } from "./send-flow";

export default function SendPage() {
  if (dollarAppOn)
    return (
      <Suspense fallback={null}>
        <DollarSendFromLink />
      </Suspense>
    );
  return (
    <Suspense fallback={<PageState message="Opening send" />}>
      <SendFlow />
    </Suspense>
  );
}
