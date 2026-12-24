import type { Approval, DollarApi, SendDraft } from "./dollar-api";

// How the iPhone sends (apps/ios/Fliq/Security/DollarTransfers.swift): the passkey stamps the exact request the API
// drafted, the API submits it, then the send is followed until it lands.

// The network forgets a prepared send after about 30 seconds, so a draft older than this is renewed first.
export const STAYS_FRESH_MS = 8_000;
const EXPIRED = "send_expired";
const FOLLOW_TRIES = 30;
const FOLLOW_EVERY_MS = 2_000;

export class SendFailed extends Error {
  constructor() {
    super("The send didn't go through. Nothing left your balance.");
  }
}

type Answered = { status: number; code?: string };
// An error with a status is the API's own answer: it said what happened, so nothing was sent.
const answered = (error: unknown): error is Answered =>
  typeof error === "object" && error !== null && typeof (error as Answered).status === "number";

export type SendDeps = {
  api: Pick<DollarApi, "renewSend" | "approveSend" | "sendStatus">;
  stamp: (approval: Approval) => Promise<string>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
};

async function renewed(deps: SendDeps, draft: SendDraft): Promise<Approval> {
  try {
    return (await deps.api.renewSend(draft.send_id)).approval;
  } catch (error) {
    if (answered(error) && (error.status === 409 || error.code === EXPIRED)) throw error;
    // Not being able to renew is no reason to stop a send that may still be good.
    return draft.approval;
  }
}

// Resolves "done" once it landed, or "sending" if it is still on its way after about a minute. Throws when nothing moved.
export async function sendDraft(draft: SendDraft, draftedAt: number, deps: SendDeps): Promise<"done" | "sending"> {
  const now = deps.now ?? Date.now;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let approval = draft.approval;
  if (now() - draftedAt > STAYS_FRESH_MS) approval = await renewed(deps, draft);

  let stamped = false;
  const approve = async (request: Approval) => {
    const stamp = await deps.stamp(request);
    stamped = true;
    return deps.api.approveSend(draft.send_id, stamp);
  };

  try {
    let result;
    try {
      result = await approve(approval);
    } catch (error) {
      if (!(answered(error) && error.code === EXPIRED)) throw error;
      result = await approve(await renewed(deps, draft));
    }
    if (result.state === "failed") throw new SendFailed();
    if (result.state === "done") return "done";
  } catch (error) {
    // A stamped approval whose answer was lost may still have gone out. It is looked up, never sent again.
    if (!stamped || answered(error) || error instanceof SendFailed) throw error;
  }

  for (let attempt = 0; attempt < FOLLOW_TRIES; attempt += 1) {
    if (attempt > 0) await wait(FOLLOW_EVERY_MS);
    const status = await deps.api.sendStatus(draft.send_id).catch(() => null);
    if (status?.state === "confirmed") return "done";
    if (status?.state === "failed") throw new SendFailed();
  }
  return "sending";
}
