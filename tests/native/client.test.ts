import { afterEach, describe, expect, it, vi } from "vitest";
import { nativeHaptic, postNativeMessage } from "../../lib/native/client";

function browser(userAgent = "RealtiApp/0.2.0 (4)") {
  const postMessage = vi.fn();
  vi.stubGlobal("navigator", { userAgent });
  vi.stubGlobal("window", { location: { origin: "https://realti.example" }, ReactNativeWebView: { postMessage } });
  return postMessage;
}

afterEach(() => vi.unstubAllGlobals());

describe("docs/specs/native-apps.md", () => {
  it("sends JSON messages with quotes and script text preserved as data", () => {
    const postMessage = browser();
    const message = { version: 1, type: "share", url: "https://realti.example/s/home", title: 'A "home"; window.alert(1); </script>' } as const;
    expect(postNativeMessage(message)).toBe(true);
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(JSON.stringify(message));
  });
  it("refuses off-origin shares and malformed messages", () => {
    const postMessage = browser();
    expect(postNativeMessage({ version: 1, type: "share", url: "https://other.example/s/home", title: "Home" })).toBe(false);
    expect(postNativeMessage({ version: 1, type: "share", url: "javascript:alert(1)", title: "Home" })).toBe(false);
    expect(postMessage).not.toHaveBeenCalled();
  });
  it("does nothing outside the app, even if a page happens to define a web view bridge", () => {
    const postMessage = browser("Safari/123");
    nativeHaptic("light");
    expect(postMessage).not.toHaveBeenCalled();
    vi.stubGlobal("window", undefined);
    expect(() => nativeHaptic("medium")).not.toThrow();
  });
  it("sends only the requested haptic in the shell and tolerates a missing bridge", () => {
    const postMessage = browser();
    nativeHaptic("light");
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(JSON.stringify({ version: 1, type: "haptic", kind: "light" }));
    vi.stubGlobal("window", {});
    expect(() => nativeHaptic("medium")).not.toThrow();
  });
});
