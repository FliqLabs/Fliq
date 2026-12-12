import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { ApiError, invalidRequest } from "./errors.js";
import { MemoryLimiter, type Limiter } from "./rate-limit.js";

const SEARCH = { name: "people_find", capacity: 30, refillPerSecond: 30 / 60 };
const MAX_RESULTS = 10;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Finds fliq people to send to. An email matches only in full and is never returned, so the search cannot list
// who has an account by guessing email prefixes.
export function createPeopleFinder(config: Config, limiter: Limiter = new MemoryLimiter()) {
  const root = `.${config.nearRootAccount}`;
  const handleOf = (nearAccount: string) =>
    nearAccount.endsWith(root) ? nearAccount.slice(0, -root.length) : nearAccount;

  return async function find(tx: Db, userId: string, query: string | undefined) {
    const decision = await limiter.take(userId, SEARCH);
    if (!decision.allowed) throw new ApiError(429, "rate_limited", "Too many searches. Wait a moment.");
    const text = (query ?? "").trim().replace(/^@/, "").toLowerCase();
    if (text.length < 2) throw invalidRequest("Type at least two letters.");

    const people = EMAIL.test(text)
      ? await tx.user.findMany({
          where: { email: text, nearAccount: { not: null }, id: { not: userId } },
          take: 1,
        })
      : await tx.user.findMany({
          where: {
            id: { not: userId },
            nearAccount: { not: null },
            OR: [
              { nearAccount: { startsWith: text } },
              { displayName: { contains: text, mode: "insensitive" } },
            ],
          },
          orderBy: { createdAt: "asc" },
          take: MAX_RESULTS,
        });
    return {
      items: people.map((person) => ({
        handle: handleOf(person.nearAccount as string),
        display_name: person.displayName,
        photo_url: person.photoUrl,
      })),
    };
  };
}
