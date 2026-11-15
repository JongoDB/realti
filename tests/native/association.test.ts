import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../../app/.well-known/apple-app-site-association/route";
describe("docs/specs/native-apps.md", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  it("serves only the configured Apple app, as JSON without a redirect; unset fails closed", async () => {
    vi.stubEnv("APPLE_TEAM_ID", "TESTTEAM01");
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(response.headers.has("location")).toBe(false);
    expect(await response.json()).toEqual({ applinks: { details: [{ appIDs: ["TESTTEAM01.com.jongodb.realti"], components: [{ "/": "/app/*" }, { "/": "/s/*" }, { "/": "/invite/*" }] }] }, webcredentials: { apps: ["TESTTEAM01.com.jongodb.realti"] } });
    vi.stubEnv("APPLE_TEAM_ID", undefined);
    const missing = await GET();
    expect(missing.status).toBe(404);
    expect(JSON.stringify(await missing.json())).not.toContain("com.jongodb.realti");
  });
  it.each(["", "bad-team"])("a malformed configured team fails by name (%#)", (team) => {
    vi.stubEnv("APPLE_TEAM_ID", team);
    expect(() => GET()).toThrow("APPLE_TEAM_ID");
  });
});
