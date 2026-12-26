import type { Unit } from "./db.js";
import { isDeadToken, type PushSender, type SendResult } from "./push.js";

// One message from fliq to every iPhone, once per device, such as a Christmas greeting. It lives in the
// environment, so sending one is a variable change and a restart:
//   FLIQ_BROADCAST        a short id, such as christmas-2026. A device gets each id once, however often we restart.
//   FLIQ_BROADCAST_TITLE  the bold first line
//   FLIQ_BROADCAST_BODY   the text under it
//   FLIQ_BROADCAST_UNTIL  when it stops (an ISO time with its zone), so a phone that joins in February is not
//                         wished a merry Christmas
//   FLIQ_BROADCAST_FROM   when it starts. Unset means straight away.
//   FLIQ_BROADCAST_ONLY   fliq names, comma separated. Only their phones get it: the test before the real send.
// Anything missing or misspelt means no broadcast, so a typo never messages everyone.
export type Broadcast = {
  id: string;
  title: string;
  body: string;
  from: Date | null;
  until: Date;
  only: string[] | null;
};

const TITLE_MAX = 60;
const BODY_MAX = 180;

// A full ISO time with its zone only. Date() reads loose text such as "3 Jan" as the year 2001.
function isoTime(raw: string | undefined): Date | null {
  const text = raw?.trim() ?? "";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(text)) return null;
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? null : time;
}

export function broadcastFrom(
  env: NodeJS.ProcessEnv,
  log: (message: string) => void = () => {},
): Broadcast | null {
  const id = env.FLIQ_BROADCAST?.trim().toLowerCase();
  if (!id) return null;
  const refuse = (why: string) => {
    log(`broadcast ${id.slice(0, 40)} is off: ${why}`);
    return null;
  };
  if (!/^[a-z0-9_-]{1,40}$/.test(id)) return refuse("the id may only hold letters, digits, - and _");
  const title = env.FLIQ_BROADCAST_TITLE?.trim() ?? "";
  const body = env.FLIQ_BROADCAST_BODY?.trim() ?? "";
  if (!title || title.length > TITLE_MAX) return refuse(`the title must be 1 to ${TITLE_MAX} characters`);
  if (!body || body.length > BODY_MAX) return refuse(`the body must be 1 to ${BODY_MAX} characters`);
  const until = isoTime(env.FLIQ_BROADCAST_UNTIL);
  if (!until) return refuse("FLIQ_BROADCAST_UNTIL must be an ISO time with its zone");
  const startText = env.FLIQ_BROADCAST_FROM?.trim();
  const from = startText ? isoTime(startText) : null;
  if (startText && !from) return refuse("FLIQ_BROADCAST_FROM must be an ISO time with its zone");
  const onlyText = env.FLIQ_BROADCAST_ONLY?.trim();
  let only: string[] | null = null;
  if (onlyText) {
    only = onlyText.split(",").map((name) => name.trim().toLowerCase());
    if (only.some((name) => !/^[a-z0-9_.-]{1,64}$/.test(name)))
      return refuse("FLIQ_BROADCAST_ONLY must be fliq names separated by commas");
  }
  return { id, title, body, from, until, only };
}

export const broadcastPayload = (broadcast: Pick<Broadcast, "id" | "title" | "body">) => ({
  aps: { alert: { title: broadcast.title, body: broadcast.body }, sound: "default" },
  kind: "announcement",
  ref_id: broadcast.id,
});

export type BroadcastDeps = {
  unit: Unit;
  send: PushSender | null;
  broadcast: Broadcast | null;
  // A fliq name to the account it is stored under.
  account: (name: string) => string;
  now: () => Date;
  log: (message: string) => void;
};

// Phones tried in one pass. The next pass, a minute later, takes the rest.
const BATCH = 500;
const LEASE_MS = 45_000;
// A phone that could not be reached is left alone this long before the next try.
const RETRY_MS = 10 * 60_000;

// Each phone is claimed in notification_deliveries before it is sent to, so two API replicas, or a restart half way
// through, never send it twice.
export async function runBroadcast(deps: BroadcastDeps): Promise<number> {
  const { broadcast, send } = deps;
  if (!broadcast || !send) return 0;
  const at = deps.now();
  if ((broadcast.from && at < broadcast.from) || at >= broadcast.until) return 0;
  const messageId = `broadcast:${broadcast.id}`;
  const targets = await deps.unit(async (tx) => {
    let userIds: string[] | null = null;
    if (broadcast.only) {
      const people = await tx.user.findMany({
        where: { nearAccount: { in: broadcast.only.map(deps.account) } },
        select: { id: true },
      });
      userIds = people.map((person) => person.id);
    }
    const tokens = await tx.pushToken.findMany({
      where: { platform: "ios", ...(userIds ? { userId: { in: userIds } } : {}) },
      orderBy: { createdAt: "asc" },
    });
    const settled = await tx.notificationDelivery.findMany({
      where: { messageId, OR: [{ deliveredAt: { not: null } }, { leaseUntil: { gt: at } }] },
      select: { token: true },
    });
    const skip = new Set(settled.map((row) => row.token));
    return tokens.filter((target) => !skip.has(target.token));
  });
  let sent = 0;
  let failed = 0;
  for (const target of targets.slice(0, BATCH)) {
    const lease = new Date(deps.now().getTime() + LEASE_MS);
    const claimed = await deps.unit(async (tx) => {
      await tx.notificationDelivery.createMany({
        data: [{ messageId, token: target.token }],
        skipDuplicates: true,
      });
      const taken = await tx.notificationDelivery.updateMany({
        where: {
          messageId,
          token: target.token,
          deliveredAt: null,
          OR: [{ leaseUntil: null }, { leaseUntil: { lt: deps.now() } }],
        },
        data: { leaseUntil: lease },
      });
      return taken.count === 1;
    });
    if (!claimed) continue;
    const result = await send(target, broadcastPayload(broadcast)).catch(
      () => ({ status: 0, reason: "SendFailed" }) as SendResult,
    );
    const delivered = result.status === 200;
    await deps.unit(async (tx) => {
      await tx.notificationDelivery.updateMany({
        where: { messageId, token: target.token, leaseUntil: lease, deliveredAt: null },
        data: delivered
          ? { leaseUntil: null, deliveredAt: deps.now() }
          : { leaseUntil: new Date(deps.now().getTime() + RETRY_MS) },
      });
      // The app on that phone is gone or is a test build this key cannot reach.
      if (!delivered && isDeadToken(result))
        await tx.pushToken.deleteMany({ where: { token: target.token } });
    });
    if (delivered) sent += 1;
    else failed += 1;
  }
  if (sent || failed)
    deps.log(
      `broadcast ${broadcast.id}: sent to ${sent} phones, ${failed} not reached` +
        (broadcast.only ? " (test, named people only)" : ""),
    );
  return sent;
}

export function startBroadcast(deps: BroadcastDeps, intervalMs = 60_000): () => Promise<void> {
  if (!deps.broadcast) return async () => {};
  if (!deps.send) {
    deps.log(`broadcast ${deps.broadcast.id} is off: push notifications are not set up`);
    return async () => {};
  }
  deps.log(
    `broadcast ${deps.broadcast.id} is on until ${deps.broadcast.until.toISOString()}` +
      (deps.broadcast.only ? `, for ${deps.broadcast.only.length} named people only` : ", for every iPhone"),
  );
  // How many phones the full send reaches, so a test run to named people also says what the real one would do.
  void deps
    .unit((tx) => tx.pushToken.findMany({ where: { platform: "ios" }, select: { userId: true } }))
    .then((rows) =>
      deps.log(
        `broadcast ${deps.broadcast?.id}: ${rows.length} iPhones of ${new Set(rows.map((row) => row.userId)).size} people are registered for push`,
      ),
    )
    .catch(() => {});
  let inFlight: Promise<void> | null = null;
  let stopped = false;
  const tick = () => {
    if (stopped || inFlight) return;
    inFlight = runBroadcast(deps)
      .then(() => {})
      .catch((error) => deps.log(`broadcast failed: ${(error as Error).name}`))
      .then(() => {
        inFlight = null;
      });
  };
  tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return async () => {
    stopped = true;
    clearInterval(timer);
    await inFlight;
  };
}
