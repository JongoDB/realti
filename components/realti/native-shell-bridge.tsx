"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { navigationSchema, pageMessageSchema } from "@/lib/native/bridge";
import { postNativeMessage } from "@/lib/native/client";
import { isNativeShell } from "@/lib/native/shell";

// The root stays static. SearchChrome supplies the role's navigation in its rendered frame;
// reading it after each commit also handles a layout arriving after a streamed page.
export function NativeShellBridge() {
  const pathname = usePathname();
  const router = useRouter();
  useEffect(() => {
    if (!isNativeShell(navigator.userAgent)) return;
    const api = {
      navigate(href: string, mode: "replace" | "push") {
        const parsed = navigationSchema.safeParse([href, mode]);
        if (parsed.success) router[parsed.data[1]](parsed.data[0]);
      },
      refresh: () => router.refresh(),
      scrollTop: () => window.scrollTo({ top: 0, behavior: "instant" }),
    };
    window.__realti = api;
    return () => { if (window.__realti === api) delete window.__realti; };
  }, [router]);

  useEffect(() => {
    if (!isNativeShell(navigator.userAgent)) return;
    let previous = "";
    let previousRaw: string | null | undefined;
    const publish = () => {
      const frame = document.querySelector("[data-native-nav]");
      const raw = !document.querySelector('[data-home-selecting="true"]') && frame?.getAttribute("data-native-path") === pathname ? frame.getAttribute("data-native-nav") : "null";
      if (raw === previousRaw) return;
      previousRaw = raw;
      let nav: unknown = null;
      try { nav = JSON.parse(raw ?? "null"); } catch { /* Invalid frame data clears native chrome. */ }
      const parsed = pageMessageSchema.safeParse({ version: 1, type: "chrome", nav });
      const message = parsed.success ? parsed.data : { version: 1, type: "chrome", nav: null } as const;
      const serialized = JSON.stringify(message);
      if (serialized === previous) return;
      previous = serialized;
      postNativeMessage(message);
    };
    publish();
    const observer = new MutationObserver(publish);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-native-nav", "data-native-path", "data-home-selecting"] });
    return () => observer.disconnect();
  }, [pathname]);
  return null;
}
