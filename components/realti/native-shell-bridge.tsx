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
    const publish = () => {
      const frame = document.querySelector("[data-native-nav]");
      const raw = !document.querySelector('[data-home-selecting="true"]') && frame?.getAttribute("data-native-path") === pathname ? frame.getAttribute("data-native-nav") : "null";
      const message = pageMessageSchema.safeParse({ version: 1, type: "chrome", nav: JSON.parse(raw ?? "null") });
      if (!message.success) return;
      const serialized = JSON.stringify(message.data);
      if (serialized === previous) return;
      previous = serialized;
      postNativeMessage(message.data);
    };
    publish();
    const observer = new MutationObserver(publish);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-native-nav", "data-native-path", "data-home-selecting"] });
    return () => observer.disconnect();
  }, [pathname]);
  return null;
}
