"use client";

import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useSyncExternalStore } from "react";

function subscribe() {
  return () => {};
}

// Whether this browser can use passkeys: null on the server and while hydrating, so the first
// client render matches the server's, then true or false.
export function useWebAuthnSupport(): boolean | null {
  return useSyncExternalStore(subscribe, browserSupportsWebAuthn, () => null);
}
