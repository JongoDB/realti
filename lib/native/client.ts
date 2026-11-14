import { pageMessageSchema, type HapticKind, type PageMessage } from "./bridge";
import { isNativeShell } from "./shell";

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(message: string): void };
    __realti?: { navigate(href: string, mode: "replace" | "push"): void; refresh(): void; scrollTop(): void };
  }
}

export function postNativeMessage(message: PageMessage): boolean {
  if (typeof window === "undefined" || !isNativeShell(navigator.userAgent) || !window.ReactNativeWebView) return false;
  const parsed = pageMessageSchema.safeParse(message);
  if (!parsed.success) return false;
  if (parsed.data.type === "share" && new URL(parsed.data.url).origin !== window.location.origin) return false;
  window.ReactNativeWebView.postMessage(JSON.stringify(parsed.data));
  return true;
}

export function nativeHaptic(kind: HapticKind): void {
  postNativeMessage({ version: 1, type: "haptic", kind });
}
