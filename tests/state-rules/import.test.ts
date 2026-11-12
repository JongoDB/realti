import { describe, expect, it, vi } from "vitest";
import tx from "../fixtures/state-packs/TX/1.json";
import { importStatePack } from "../../lib/state-rules/packs";

describe("docs/specs/state-rules.md: reviewed pack import", () => {
  it("state-rules.md: pack import dry-runs without writes or provider calls", async () => {
    // Real public evidence from the pure-engine fixture, tested only in memory.
    const pack = structuredClone(tx);
    pack.fixtureOnly = false;
    const connect = vi.fn(() => { throw new Error("Unexpected database access"); });
    const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected network"));
    try {
      const result = await importStatePack(pack, { connect });
      expect(result.mode).toBe("dry-run");
      expect(result.rules).toContainEqual(expect.objectContaining({ ruleId: "TX.option.review", version: 1 }));
      expect(result.conflicts).toEqual([]);
      expect(result.inserts.state_rule_versions).toBe(pack.rules.length);
      expect(connect).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });
});
