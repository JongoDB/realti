import { z } from "zod";

export const bridgeVersion = 1;

// Navigation items are paths, never URLs. Only literal, non-traversing path segments are allowed.
export const navHrefSchema = z.string().max(200).refine((href) => {
  const match = /^\/s\/([^/]+)(?:\/[A-Za-z0-9_-]+)*\/?$/.exec(href);
  return match !== null && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(match[1]);
}, "Expected a UUID search path");

export const navItemSchema = z.strictObject({
  key: z.enum(["homes", "offers", "add", "plan", "brief", "people"]),
  label: z.string().min(1).max(40),
  href: navHrefSchema,
  current: z.boolean(),
  badge: z.number().int().positive().optional(),
});
export type NavItem = z.infer<typeof navItemSchema>;
// API responses may add future keys and fields. Keep the page-message schema
// strict below; only known response items count toward the phone's five slots.
export const navItemsResponseSchema = z.preprocess(value => {
  if (!Array.isArray(value)) return value;
  return value.filter(item => {
    if (typeof item !== "object" || item === null || !("key" in item) || typeof item.key !== "string") return true;
    return navItemSchema.shape.key.safeParse(item.key).success;
  });
}, z.array(navItemSchema.strip()).max(5).refine(items => new Set(items.map(item => item.key)).size === items.length, "Duplicate navigation key"));
export const hapticKindSchema = z.enum(["selection", "light", "medium", "success", "error"]);
export type HapticKind = z.infer<typeof hapticKindSchema>;

export const pageMessageSchema = z.discriminatedUnion("type", [
  z.strictObject({ version: z.literal(bridgeVersion), type: z.literal("chrome"), nav: z.array(navItemSchema).max(5).refine(items => new Set(items.map(item => item.key)).size === items.length, "Duplicate navigation key").nullable() }),
  z.strictObject({ version: z.literal(bridgeVersion), type: z.literal("haptic"), kind: hapticKindSchema }),
  // Origin depends on the selected server, and is checked by the sender and the native receiver.
  z.strictObject({ version: z.literal(bridgeVersion), type: z.literal("share"), url: z.url({ protocol: /^https?$/ }).max(2048).refine(value => {
    try {
      const url = new URL(value);
      return url.href === value && !url.username && !url.password;
    } catch { return false; }
  }, "Expected a canonical URL without credentials"), title: z.string().max(200) }),
  z.strictObject({ version: z.literal(bridgeVersion), type: z.literal("add-passkey") }),
]);
export type PageMessage = z.infer<typeof pageMessageSchema>;

export const navigationSchema = z.tuple([
  z.string().max(200).refine((href) => {
    if (!/^\/(?!\/)/.test(href) || /[\s\\]/.test(href)) return false;
    try {
      const url = new URL(href, "https://native.invalid");
      const path = decodeURIComponent(url.pathname);
      if (/%(?:2f|5c|2e)/i.test(url.pathname) || /%(?:2f|5c|2e)/i.test(path)) return false;
      return url.origin === "https://native.invalid" && href === `${url.pathname}${url.search}${url.hash}` &&
        !path.startsWith("//") && !/[\\\u0000-\u001f]/.test(path) && !/^\/(?:api|_next)(?:\/|$)/i.test(path);
    } catch { return false; }
  }, "Expected a local page path"),
  z.enum(["replace", "push"]),
]);
