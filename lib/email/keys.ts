import { createHmac, timingSafeEqual } from "node:crypto";

export type MailKeyring = { active: string; keys: Record<string, string> };
export function mailKeyring(name: "MAIL_HASH_KEY" | "MAIL_UNSUBSCRIBE_KEY"): MailKeyring {
  try {
    const value: unknown = JSON.parse(process.env[name] ?? "");
    if (!value || typeof value !== "object" || !("active" in value) || !("keys" in value)) throw 0;
    const { active, keys } = value;
    if (typeof active !== "string" || !/^[a-zA-Z0-9_-]{1,32}$/.test(active) || !keys || typeof keys !== "object" || Array.isArray(keys)) throw 0;
    const entries = Object.entries(keys);
    if (!entries.length || entries.length > 16 || entries.some(([v, k]) => !/^[a-zA-Z0-9_-]{1,32}$/.test(v) || typeof k !== "string" || k.length < 32)) throw 0;
    if (!Object.hasOwn(keys, active)) throw 0;
    return { active, keys: Object.fromEntries(entries) };
  } catch { throw new Error(`${name} is missing or invalid`); }
}
export function recipientHashes(email: string, ring = mailKeyring("MAIL_HASH_KEY")) {
  const normalized = email.trim().toLowerCase();
  return Object.entries(ring.keys).map(([version, key]) => ({
    version, hash: createHmac("sha256", key).update("realti:mail-recipient:v1\0").update(normalized).digest("hex"),
  }));
}
export function activeRecipientHash(email: string) {
  const ring = mailKeyring("MAIL_HASH_KEY");
  return recipientHashes(email, ring).find(h => h.version === ring.active)!;
}
export function constantTimeEqual(a: string, b: string) {
  const aa = Buffer.from(a); const bb = Buffer.from(b);
  return aa.length === bb.length && timingSafeEqual(aa, bb);
}

// Domain-separated from recipient hashes; this reveals no key or address.
export function mailHashKeyChecks(ring = mailKeyring("MAIL_HASH_KEY")) {
  return { active: ring.active, checks: Object.fromEntries(Object.entries(ring.keys).map(([version, key]) => [
    version, createHmac("sha256", key).update("realti:mail-key-check:v1").digest("hex"),
  ])) };
}
