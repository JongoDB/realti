import { createHmac } from "node:crypto";
import { constantTimeEqual, mailKeyring } from "../email/keys";
import { uuidPattern } from "../deals/context";

export type UnsubscribeGrant = { preferenceId: string; kinds: "reminders" | "digest" | "both"; issuedAt: Date; version?: string };
export function signUnsubscribe(input: UnsubscribeGrant) {
  const ring = mailKeyring("MAIL_UNSUBSCRIBE_KEY");
  const version = input.version ?? ring.active;
  const key = ring.keys[version];
  if (!key || !uuidPattern.test(input.preferenceId) || !["reminders", "digest", "both"].includes(input.kinds) || !Number.isSafeInteger(input.issuedAt.getTime())) throw new Error("Invalid unsubscribe signing inputs");
  const payload = Buffer.from(JSON.stringify([input.preferenceId, input.kinds, input.issuedAt.getTime(), version])).toString("base64url");
  const signature = createHmac("sha256", key).update("realti:unsubscribe:v1\0" + payload).digest("base64url");
  return `${payload}.${signature}`;
}
export function verifyUnsubscribe(token: string, now = new Date()): UnsubscribeGrant | null {
  try {
    if (token.length > 600 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const [payload, signature] = token.split(".");
    const fields: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!Array.isArray(fields) || fields.length !== 4) return null;
    const [preferenceId, kinds, issuedMs, version] = fields;
    if (typeof preferenceId !== "string" || !uuidPattern.test(preferenceId) || !["reminders", "digest", "both"].includes(kinds) || !Number.isSafeInteger(issuedMs) || typeof version !== "string") return null;
    const key = mailKeyring("MAIL_UNSUBSCRIBE_KEY").keys[version];
    if (!key || now.getTime() < issuedMs || now.getTime() >= issuedMs + 90 * 86400000) return null;
    const expected = createHmac("sha256", key).update("realti:unsubscribe:v1\0" + payload).digest("base64url");
    if (!constantTimeEqual(expected, signature)) return null;
    return { preferenceId, kinds, issuedAt: new Date(issuedMs), version };
  } catch { return null; }
}
