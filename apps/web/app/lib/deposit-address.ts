// A 1Click deposit address takes one transfer. A second one sent to it is swept and lost: on 5 Dec Frank sent 13.62
// USDC to an address that had taken 15.04 USDC eighteen seconds before, and it never arrived. So once anything has
// reached an address, or it has expired, it is never shown to send to again. Servers older than 5 Dec do not say
// used, so the state and the received amount decide too.
export type DepositUse = {
  state: "waiting" | "seen" | "underpaid" | "bridging" | "landed" | "refunded" | "expired" | "failed";
  used?: boolean;
  received?: string | null;
};

export function addressRetired(deposit: DepositUse): boolean {
  return deposit.used === true || deposit.state !== "waiting" || (deposit.received ?? null) !== null;
}

export const SEND_ONCE = "Send once to this address. For another deposit, get a new address.";
export const USED_UP = "Received. This address is used up.";
