import { vi } from "vitest";
import { readForMember } from "../../lib/listings/read-for-member";

// Transport/extractor fixtures exercise the public gate without opening a store.
// Persistent budgets are proved separately by RLT-30's concurrency tests.
vi.mock("../../lib/rate-limits", async importOriginal => ({
  ...await importOriginal<typeof import("../../lib/rate-limits")>(),
  reserveListingRead: async () => ({ ok: true as const }),
}));
// The per-site switch is a store too (RLT-82a-1); its own tests are tests/listings/listing-feed-mitigations.test.ts.
vi.mock("../../lib/listings/site-controls", async importOriginal => ({
  ...await importOriginal<typeof import("../../lib/listings/site-controls")>(),
  siteReadAllowed: async () => true,
  siteDisplayAllowed: async () => true,
}));

const member = { userId: "listing-fixture" };
export function readListing(url: string, fetchImpl: typeof fetch) {
  return readForMember(member, { kind: "listing", url }, fetchImpl);
}
export function fetchListingPage(url: string, fetchImpl: typeof fetch, timeoutMs?: number) {
  return readForMember(member, { kind: "container", url }, fetchImpl, timeoutMs);
}
