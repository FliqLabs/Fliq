"use client";

import { useEffect } from "react";
import { rememberInvite } from "../../lib/invite-code";

/** Keeps the code in this browser, so signing up on fliq.cash fills the inviter in. */
export function RememberInvite({ code }: { code: string }) {
  useEffect(() => rememberInvite(code), [code]);
  return null;
}
