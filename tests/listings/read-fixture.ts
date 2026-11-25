import { vi } from "vitest";
import { readForMember } from "../../lib/listings/read-for-member";

// Transport/extractor fixtures exercise the public gate without opening a store.
// Persistent budgets are proved separately by RLT-30's concurrency tests.
vi.mock("../../lib/rate-limits", async importOriginal => ({
  ...await importOriginal<typeof import("../../lib/rate-limits")>(),
  reserveListingRead: async () => ({ ok: true as const }),
}));

const member = { userId: "listing-fixture" };
export function readListing(url: string, fetchImpl: typeof fetch) {
  return readForMember(member, { kind: "listing", url }, fetchImpl);
}
export function fetchListingPage(url: string, fetchImpl: typeof fetch, timeoutMs?: number) {
  return readForMember(member, { kind: "container", url }, fetchImpl, timeoutMs);
}
