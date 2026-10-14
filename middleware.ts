import { NextResponse, type NextRequest } from "next/server";
import { isSafeCallbackUrl } from "./lib/callback-url";
import { sessionCookieName } from "./lib/session-cookie";

// Signed-out visits come back here after sign in: a search, or the Account page
// (docs/specs/sign-in-and-account.md § Account page).
const protectedPrefixes = ["/s", "/account"];

function hasSessionCookie(request: NextRequest) {
  const value = request.cookies.get(sessionCookieName)?.value;
  return Boolean(value);
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/invite" || pathname.startsWith("/invite/")) return NextResponse.next();
  if (pathname === "/login" || pathname.startsWith("/login/")) return NextResponse.next();
  if (pathname.startsWith("/api/")) return NextResponse.next();
  if (hasSessionCookie(request)) return NextResponse.next();

  if (pathname === "/") return NextResponse.redirect(new URL("/login", request.url));

  if (protectedPrefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
    const relative = `${pathname}${search}`;
    const login = new URL("/login", request.url);
    if (isSafeCallbackUrl(relative, request.nextUrl.origin)) {
      login.searchParams.set("callbackUrl", relative);
    }
    return NextResponse.redirect(login);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
