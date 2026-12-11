import { Suspense } from "react";
import { PageState } from "../../components/app/ui";
import { dollarAppOn } from "../../lib/dollar-flag";
import { DollarSend } from "../dollar/send";
import { SendFlow } from "./send-flow";

export default function SendPage() {
  if (dollarAppOn) return <DollarSend start={null} />;
  return (
    <Suspense fallback={<PageState message="Opening send" />}>
      <SendFlow />
    </Suspense>
  );
}
