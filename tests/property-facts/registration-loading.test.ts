import { afterEach, describe, expect, it, vi } from "vitest";

describe("docs/specs/property-facts.md — invalid state data is isolated on import", () => {
  afterEach(() => { vi.doUnmock("../../data/property-facts/registrations/PA.json"); vi.resetModules(); vi.restoreAllMocks(); });
  it("a broken PA.json disables PA registrations without taking down the national panel", async () => {
    vi.doMock("../../data/property-facts/registrations/PA.json", () => ({ default: { schemaVersion: 999, state: "PA", sources: [], privatePayload: "discard this source payload" } }));
    vi.resetModules();
    const log = vi.spyOn(console, "info").mockImplementation(() => {});
    await expect(import("../../lib/property-facts/sources")).resolves.toMatchObject({ optionalRegistrations: [] });
    const sources = await import("../../lib/property-facts/sources");
    expect(sources.registeredSources()).toEqual(sources.nationalSources);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ status: "disabled", errorCode: "property_facts_registration_invalid" }));
    expect(JSON.stringify(log.mock.calls)).not.toContain("discard this source payload");
  });
});
