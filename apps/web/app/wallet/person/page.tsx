"use client";

import { Suspense } from "react";
import { notFound, useSearchParams } from "next/navigation";
import { PageState } from "../../components/app/ui";
import { dollarAppOn } from "../../lib/dollar-flag";
import { DollarThread } from "../dollar/thread";

function Thread() {
  const who = useSearchParams().get("who");
  if (!who) notFound();
  return <DollarThread who={who} />;
}

export default function PersonPage() {
  if (!dollarAppOn) notFound();
  return (
    <Suspense fallback={<PageState message="Opening" />}>
      <Thread />
    </Suspense>
  );
}
