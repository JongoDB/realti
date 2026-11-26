import { createHmac, timingSafeEqual } from "node:crypto";
import type { TraitFacts } from "../brief/model";
import type { HomeFactsInput } from "./commands";

// Internal Node core shared by commands and local fixture tools outside Next.
// App callers use the server-only entry point in listing-receipt.ts.
// docs/specs/ci-hardening.md · RLT-32. These receipts authorize origin only;
// membership, write validation and the listing-read budget remain at their boundaries.
const domain = "listing-read-receipt:v1\0";
const lifetimeMs = 24 * 60 * 60 * 1000;
const maxReceiptLength = 65_536;
const maxDistinctReceipts = 32;
const scalarKeys = [
  "addressLine", "city", "state", "zip", "priceCents", "beds", "baths", "sqft", "lotSqft",
  "hoaMonthlyCents", "taxAnnualCents", "yearBuilt", "daysOnMarket", "propertyType", "status",
  "parkingSpaces", "garage", "summary",
] as const satisfies readonly (keyof HomeFactsInput)[];
const traitKeys = [
  "hvac", "foundation", "garageStalls", "stories", "neighbors", "hoa", "subdivision",
  "jurisdiction", "carpet", "road", "outbuilding", "fenced", "finishedBasement", "appliances",
] as const satisfies readonly (keyof TraitFacts)[];

// Bind to the canonical URL rather than a home id: homes_search_canonical_uidx
// makes it unique within a search. Receipts remain stateless and reusable until expiry.
export type ListingReceiptBinding = { actorId: string; searchId: string; canonicalUrl: string };
type ReceiptFact = string | number | boolean;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function fact(value: unknown): value is ReceiptFact {
  return (typeof value === "string" && value.trim() !== "") || typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value));
}

// Callers normalize once before issuing and verifying. Never sign arbitrary input
// keys, inherited values, clears or source metadata as extracted listing facts.
function receiptFacts(facts: HomeFactsInput): Record<string, ReceiptFact> {
  const values: Record<string, ReceiptFact> = {};
  for (const key of scalarKeys) {
    if (Object.hasOwn(facts, key) && fact(facts[key])) values[key] = facts[key];
  }
  if (Object.hasOwn(facts, "traits") && object(facts.traits)) {
    for (const key of traitKeys) {
      if (Object.hasOwn(facts.traits, key) && fact(facts.traits[key])) values[`traits.${key}`] = facts.traits[key];
    }
  }
  return values;
}

function signature(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(domain).update(payload).digest();
}

/** Server-only; pass normalized facts from an accepted listing read or URL parse. */
export function issueListingReceipt(
  input: ListingReceiptBinding & { facts: HomeFactsInput },
  secret: string,
  now: number = Date.now(),
): string {
  if (!secret || !Number.isSafeInteger(now) || !Number.isSafeInteger(now + lifetimeMs)) {
    throw new Error("Invalid listing receipt configuration");
  }
  const payload = Buffer.from(JSON.stringify({
    version: 1,
    actorId: input.actorId,
    searchId: input.searchId,
    canonicalUrl: input.canonicalUrl,
    facts: receiptFacts(input.facts),
    issuedAt: now,
    expiresAt: now + lifetimeMs,
  })).toString("base64url");
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

/** Invalid receipts downgrade origin without discarding submitted facts or fetching again.
 * Bindings forbid cross-actor/search/URL replay; receipts are stateless, not single-use.
 * A string or an array of at most 32 receipt strings can prove fields from separate reads.
 * Malformed arrays fail closed; invalid tokens grant nothing without losing valid siblings.
 * Revised fields are camelCase scalar keys or traits.<key>, including edits later reverted.
 * Never log the receipt, the signed facts, or verification failures.
 */
export function listingReceiptFields(
  receipt: unknown,
  binding: ListingReceiptBinding,
  facts: HomeFactsInput,
  revisedFields: unknown,
  secret: string,
  now: number = Date.now(),
): Set<string> {
  const allowed = new Set<string>();
  if (Array.isArray(receipt)) {
    if (receipt.length > maxDistinctReceipts) return allowed;
    const tokens = new Set<string>();
    // Validate the whole container before granting any fields. Iteration includes
    // sparse-array holes as undefined, so they cannot bypass the string check.
    for (const token of receipt) {
      if (typeof token !== "string") return allowed;
      tokens.add(token);
      if (tokens.size > maxDistinctReceipts) return allowed;
    }
    for (const token of tokens) {
      for (const field of listingReceiptFields(token, binding, facts, revisedFields, secret, now)) allowed.add(field);
    }
    return allowed;
  }
  if (typeof receipt !== "string" || receipt.length > maxReceiptLength || !secret || !Number.isSafeInteger(now)) return allowed;
  if (revisedFields !== undefined && (!Array.isArray(revisedFields) || !revisedFields.every(key => typeof key === "string"))) return allowed;
  const parts = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(receipt);
  if (!parts) return allowed;
  const [, payload, signed] = parts;
  const suppliedSignature = Buffer.from(signed, "base64url");
  // Reject alternate encodings of the same bytes as well as wrong signatures.
  if (suppliedSignature.toString("base64url") !== signed ||
      suppliedSignature.length !== 32 || !timingSafeEqual(suppliedSignature, signature(payload, secret))) return allowed;
  try {
    const decoded: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!object(decoded) || decoded.version !== 1 || decoded.actorId !== binding.actorId ||
        decoded.searchId !== binding.searchId || decoded.canonicalUrl !== binding.canonicalUrl ||
        typeof decoded.issuedAt !== "number" || !Number.isSafeInteger(decoded.issuedAt) ||
        decoded.expiresAt !== decoded.issuedAt + lifetimeMs || now < decoded.issuedAt || now >= decoded.expiresAt ||
        !object(decoded.facts)) return allowed;
    const revised = new Set<string>(revisedFields as string[] | undefined);
    for (const [key, value] of Object.entries(receiptFacts(facts))) {
      if (!revised.has(key) && Object.hasOwn(decoded.facts, key) && decoded.facts[key] === value) allowed.add(key);
    }
    return allowed;
  } catch {
    return allowed;
  }
}
