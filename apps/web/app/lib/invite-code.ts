// An invite code is the inviter's fliq name. People type it bare, as @name, or paste the whole link
// (https://fliq.cash/i/name, fliq.cash/i/name, fliq://invite/name). Same rules as the iPhone's InviteLink.

const CODE = /^[a-z0-9_-]{1,64}$/;
const HOSTS = new Set(["fliq.cash", "www.fliq.cash"]);

export function inviteCode(code: string): string | null {
  const lower = code.trim().toLowerCase();
  return CODE.test(lower) ? lower : null;
}

function fromLink(text: string): string | null | undefined {
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : /^(www\.)?fliq\.cash\//i.test(text) ? `https://${text}` : null;
  if (!withScheme) return undefined;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const scheme = url.protocol.toLowerCase();
  if (scheme === "fliq:") {
    // fliq://invite/name parses with "invite" as the host.
    if (url.hostname.toLowerCase() !== "invite" || parts.length !== 1) return null;
    return inviteCode(decodeURIComponent(parts[0]));
  }
  if (scheme !== "https:" && scheme !== "http:") return null;
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;
  if (parts.length !== 2 || parts[0].toLowerCase() !== "i") return null;
  return inviteCode(decodeURIComponent(parts[1]));
}

/** The code in whatever the person typed or pasted, or null when it can't be one. */
export function parseInviteCode(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const linked = fromLink(trimmed);
  if (linked !== undefined) return linked;
  return inviteCode(trimmed.startsWith("@") ? trimmed.slice(1) : trimmed);
}

// The invite page remembers the code it was opened with, so signing up on this browser fills it in.
const REMEMBER_KEY = "fliq.invite";
// An account can name its inviter only in its first week, so an older tap is no use.
const REMEMBER_MS = 7 * 24 * 60 * 60 * 1000;

export function rememberInvite(code: string, now = Date.now()) {
  const clean = inviteCode(code);
  if (!clean) return;
  try {
    localStorage.setItem(REMEMBER_KEY, JSON.stringify({ code: clean, at: now }));
  } catch {
    // Private mode or storage off: the field still works by hand.
  }
}

export function rememberedInvite(now = Date.now()): string | null {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { code?: unknown; at?: unknown };
    if (typeof saved.code !== "string" || typeof saved.at !== "number" || now - saved.at > REMEMBER_MS) return null;
    return inviteCode(saved.code);
  } catch {
    return null;
  }
}

export function forgetInvite() {
  try {
    localStorage.removeItem(REMEMBER_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** "1 point" or "1,000 points". */
export function points(count: number) {
  return count === 1 ? "1 point" : `${count.toLocaleString("en-US")} points`;
}

/** "$5" rather than "$5.00" in headlines. */
export function wholeUsd(usd: string) {
  const n = Number(usd);
  if (!Number.isFinite(n)) return `$${usd}`;
  return Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`;
}
