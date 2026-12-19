import type { NextRequest } from "next/server";

// Behind Railway's proxy the app sees plain http on an inner port, so request.nextUrl.origin is not the address
// the browser used. The public origin comes from the forwarded headers the proxy sets.
export function publicOrigin(request: NextRequest): string {
  const proto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host"))?.split(",")[0]?.trim();
  if (proto && host) return `${proto}://${host}`;
  return request.nextUrl.origin;
}

export function isSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  return origin === publicOrigin(request) || origin === request.nextUrl.origin;
}
