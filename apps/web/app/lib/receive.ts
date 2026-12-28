import type { DepositSource, PaymentRequest } from "./wallet-api";

type Route = Pick<DepositSource, "token" | "chain">;

/** USDC on Solana reaches the dollar account at its own address: nothing to reserve, no minimum and no fee. */
export const isOwnAddress = (route: Route) => route.token === "usdc" && route.chain === "solana";

/** The other ways in, dollars only: USDC before USDT, then the fastest first, the order the iPhone uses. */
export function otherNetworks(sources: DepositSource[]): DepositSource[] {
  return sources
    .filter((source) => source.group === "dollars" && source.available && !source.direct && !isOwnAddress(source))
    .sort((a, b) => a.token.localeCompare(b.token) || a.eta_seconds - b.eta_seconds);
}

/**
 * The ways a payer can pay a request into a dollar account. USDC on Solana is left out because the pay link cannot
 * hand out the account's own address, and USDC on NEAR because it would land in the old wallet.
 */
export function payableNetworks<T extends DepositSource>(sources: T[], amount: string): T[] {
  return sources.filter(
    (source) => !source.direct && !isOwnAddress(source) && Number(source.minimum) <= Number(amount),
  );
}

/** The request's page on this site. The API's own link names a host that may not be set up. */
export function payLink(request: Pick<PaymentRequest, "link" | "code">, origin: string): string {
  const name = new URL(request.link).pathname.split("/").filter(Boolean).at(-2) ?? "";
  return `${origin}/pay/${name}/${request.code}`;
}
