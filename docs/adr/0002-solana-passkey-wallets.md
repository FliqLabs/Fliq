# 2. USDC on Solana in passkey wallets, no NEAR

Date: 2026-12-11
Status: proposed

## Context

fliq's balance lives in a NEAR vault, and every top-up and cash-out crosses to another chain through NEAR Intents (1Click). In the first week of December that hop lost user money twice (a reused one-time deposit address, and a token the exchange did not list) and went down for every cash-out on 6 Dec. The payout partners fliq uses settle on Solana, Base or Polygon, not NEAR.

Frank Samson decided on 9 Dec to drop NEAR and 1Click and make fliq a plain dollar account. On 11 Dec he chose passkey wallets (decision D-b) and operating in Nigeria under a licensed partner (D-c). How the 24 current vault holders move over (D-a) is still open.

The vendor and regulator facts below were checked against their own docs and sites on 11 Dec 2026.

## Decision

Each user's balance is USDC on Solana, in a Turnkey wallet that only the user's passkey can move. The app shows dollars, never chains, tokens or addresses.

### Wallets (`services/api/packages/wallet`)

One interface, so a change of custody model does not reach the API's callers:

```ts
interface WalletService {
  // At passkey signup: a Turnkey sub-organisation whose root user is the passkey, with one Solana wallet.
  createWallet(input: { userId: string; attestation: PasskeyAttestation }): Promise<Wallet>;
  getBalance(wallet: Wallet): Promise<bigint>; // USDC base units, 6 decimals
  // Server side: an unsigned USDC TransferChecked, so a policy can read the mint.
  prepareUsdcTransfer(input: { from: Wallet; to: string; units: bigint; memo?: string }): Promise<PreparedTransfer>;
  // The client stamps the request with the passkey; the server only relays the stamped request.
  sendSponsored(stamped: StampedRequest): Promise<{ signature: string }>;
  // Needs the user's own passkey approval: the parent organisation cannot change a sub-organisation's policies.
  createAgentSigner(input: { wallet: Wallet; perPaymentCapUnits: bigint; approval: StampedRequest }): Promise<AgentSigner>;
}
```

Facts this rests on (docs.turnkey.com):

- **Passkeys:** rpId `fliq.cash`, the top-level domain, so one passkey works on the web and in the iPhone app through `webcredentials:fliq.cash`. The rpId cannot change later.
- **Swift:** `github.com/tkhq/swift-sdk`, `signUpWithPasskey` and `loginWithPasskey`, iOS 17 or later. Signup goes through Turnkey's Auth Proxy.
- **Non-custodial:** the parent organisation (fliq) can read a sub-organisation and start auth or recovery, but cannot sign or change its policies.
- **Fees:** `solSendTransaction` with `sponsor: true` makes Turnkey the fee payer and bills fliq monthly. Gas sponsorship is capped at $10 a month on pay-as-you-go and $25 a month on Pro.
- **Rent:** Turnkey's "Sponsor Solana Rent" is Enterprise only. Until fliq is on Enterprise, fliq's own fee-payer account creates each user's USDC token account at signup (`createAssociatedTokenAccountIdempotent`). Paycrest also requires the token account to exist before it delivers.
- **Email:** email OTP is on by default and grants full access. Sub-organisations are created with `disableOtpEmailAuth` and `disableEmailRecovery` unless Frank decides otherwise. Recovery is a second passkey; iCloud Keychain syncs passkeys across the user's Apple devices.
- **Policies:** every sub-organisation gets a DENY policy on `CloseAccount`, so sponsored rent cannot be drained back to the signer.

### Agents

An agent is a Turnkey user on the owner's wallet, with an ALLOW policy such as `solana.tx.spl_transfers.all(t, t.amount <= CAP)` that also requires `TransferChecked` with the USDC mint. The API keeps the daily cap, corridors, cooldown and expiry (`limits.ts`, `SpendHold`), which used to mirror the vault contract. Revoking deletes the agent user, approved with the owner's Face ID. The 5-policies-per-organisation limit on pay-as-you-go is per sub-organisation and needs checking before launch.

### Money in and out

- **Out (Paycrest v2 off-ramp, `POST /v2/sender/orders`):** the order returns `providerAccount.receiveAddress`, `amountToTransfer` and an optional `memo`. The wallet sends exactly `amountToTransfer`, with the memo when present, before `validUntil`. Kenya uses institution `SAFAKEPC`, with `metadata.channel` set to `Mobile`, `Till` or `Paybill`.
- **In (Paycrest v2 on-ramp):** NGN to USDC on Solana. fliq collects KYC and sends it with the order: full name, date of birth, and BVN or NIN. The payer's bank account must be the customer's own, and its name must match the KYC name.
- **In (Paj, fallback):** one-time bank details, paid within an hour, at most NGN 50,000 per order. Paj does not de-duplicate a retried create, so fliq's idempotency record must sit in front of it.
- **No sandbox:** Paycrest has no sandbox or devnet, and sender KYB is required (fliq's is approved). Every end-to-end test is a real-money order on mainnet, so each one needs Frank's go.

### Senders abroad (Bridge)

These facts come from apidocs.bridge.xyz.

- **Account details:** a Bridge virtual account gives a US routing and account number (ACH and wire) or a euro IBAN (SEPA). It converts each deposit to USDC delivered to a Solana address (`destination.payment_rail: "solana"`).
- **Who the customer is:** accounts are issued in the name of a KYC-approved customer, so the sender abroad is the Bridge customer.
- **Third-party deposits:** USD accepts them from individuals only under $4,000, or from a family member who shares a surname. EUR needs Bridge's approval. GBP (Faster Payments) is sales-gated and refuses them from individuals entirely, so the UK path (D-d) stays parked.
- **Country limits:** Nigeria is high risk but fully supported. Kenya cannot use US ACH or wire.
- **Naira payouts:** Bridge can pay out NGN over NIP (beta), from $3 to $20,000 per payout. That is a second payout route for Phase 3.

### Nigeria (D-c, licensed partner)

These facts come from sec.gov.ng. This is not legal advice.

- **Fully registered exchanges:** as of 10 Dec 2026, only Quidax, Luno and BC Access hold full SEC registration as digital asset exchanges. Busha, Yellow Card and others hold Approval-in-Principle, which the SEC says is not a final licence.
- **Quidax** is the only fully registered firm whose partner APIs (sub-accounts, ramp, payouts) were confirmed in its docs. It is the first partner to approach.
- **No "partner" licence:** the SEC's draft rules name a non-custodial wallet interface as a VASP service that needs authorisation, and have no agent or partner category.
  - Operating "under a partner" therefore means fliq works as the licensed firm's outsourced interface under a written agreement, with that firm answering for it.
  - Nigerian counsel must confirm the structure before the Nigerian launch.
- **Capital if fliq ever registers itself:** ₦300m for an ancillary VASP, due by 30 June 2027 (SEC Circular 26-1).

### Payout states

```
quoted -> created -> authorized -> funding -> with_provider -> paying_out -> settled
                                                            \-> refunding -> refunded
          created / authorized -> expired / failed   (nothing left the balance)
```

- **States:** `awaiting_deposit`, `deposit_seen` and `routing` go. `provider_timeout` and `awaiting_recon` stay for uncertain provider creates.
- **Settled:** for an off-ramp, Paycrest confirms fiat delivery at `payment_order.validated`, not at `settled`. fliq marks a payout settled on `validated`, and stores `paymentReference` as the bank or M-Pesa receipt when the provider sends one. It can be null, so reconciliation must not depend on it. A USDC transfer alone is never proof that the bank paid.
- **Compliance holds:** `payment_order.compliance_hold` does not expire. The app tells the user to wait and never asks them to pay again.

### Ledger

`vault_available`, `vault_reserved` and `intents_in_flight` become `balance_available`, `balance_held` and `funding_in_flight`. Fiat is still never a balance.

## Rollout

- **Phase 0 (this ADR):** `docs/refactor-inventory.md` and its script, and two flags, both off by default:
  - `FLIQ_SOLANA_WALLETS`: new signups get Turnkey wallets.
  - `FLIQ_NEAR_DEPOSITS_PAUSED`: no new cross-chain top-up addresses.

  The handoff named the second flag `FLIQ_NEAR_DEPOSITS_ENABLED`. It is inverted here so that "off" keeps production unchanged.
- **Phase 1:** `packages/wallet` against Turnkey, signup, balance, fliq-to-fliq, Paycrest v2 off-ramp, and Paj pointed at the new wallet, all behind `FLIQ_SOLANA_WALLETS`.
- **Phase 2:** Paycrest NGN on-ramp, KYC tiers, Bridge for senders abroad, and the D-a move-over.
- **Phase 3:** delete NEAR, 1Click, the vault and the relayer, after a tagged last NEAR commit and Frank's go.

## Consequences

- No chain hop sits between a user's balance and a payout partner, which is the path that failed on 6 Dec.
- fliq depends on Turnkey for signing. The wallet interface keeps a move to custodial wallets (Bridge) to one package if counsel requires it.
- **Costs fliq now pays:**
  - Turnkey signatures ($0.10 each on pay-as-you-go after 25 free, $0.05 on Pro).
  - Broadcasting ($0.20 or $0.10 per transaction).
  - Solana fees, and rent for each user's token account.
- **Decisions still needed from Frank:** D-a, whether email recovery stays off, and the Turnkey plan. fliq's Paycrest KYB is already approved: its key reads v2 and created settled orders on 10 and 11 Dec. Whether the on-ramp needs separate enabling is unconfirmed.
