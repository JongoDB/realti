import { describe, expect, it } from "vitest";
import { normalizeRoute } from "../../lib/observability/routes";

const base = "/api/v1/searches/11111111-1111-4111-8111-111111111111/homes/22222222-2222-4222-8222-222222222222";
const template = "/api/v1/searches/[searchId]/homes/[homeId]";
describe("docs/specs/native-apps.md — 99c sanitized route metadata", () => {
  it.each([
    ["/comments", "/comments"],
    ["/comments/33333333-3333-4333-8333-333333333333", "/comments/[commentId]"],
    ["/household-notes", "/household-notes"],
    ["/household-notes/44444444-4444-4444-8444-444444444444", "/household-notes/[noteId]"],
    ["/photos/complete", "/photos/complete"],
    ["/photos/55555555-5555-4555-8555-555555555555", "/photos/[photoId]"],
    ["/facts/check", "/facts/check"],
  ])("records %s using only its known route template", (suffix, want) => {
    const actual = normalizeRoute(`https://realti.example${base}${suffix}?body=PRIVATE_QUERY_CANARY#PRIVATE_FRAGMENT`);
    expect(actual).toBe(template + want);
    expect(actual).not.toContain("PRIVATE");
    expect(actual).not.toMatch(/[1-5]{8}-/);
  });
  it("retains the flat token route name and drops unsupported route paths", () => {
    expect(normalizeRoute("https://realti.example/api/photos/token?key=PRIVATE_TOKEN")).toBe("/api/photos/token");
    expect(normalizeRoute(base + "/unsupported/PRIVATE_PATH")).toBeUndefined();
  });
});
