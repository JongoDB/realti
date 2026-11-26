import { describe, expect, it } from "vitest";
import { readImportedPacks } from "@/lib/state-rules/packs";
import type { RulesConnection } from "@/lib/state-rules/persistence";
import { publicPack } from "./storage-fixtures";

describe("docs/specs/plan.md and docs/specs/state-rules.md — generation evidence reads", () => {
  it("reads imported releases once and derives warnings from that same snapshot", async () => {
    const pack = publicPack();
    let releaseReads = 0;
    const connection: RulesConnection = {
      async query<T>(statement: string) {
        if (statement.includes("FROM state_pack_releases")) {
          releaseReads++;
          return { rows: [{ id: crypto.randomUUID(), pack, content_hash: "a".repeat(64) }] as T[] };
        }
        if (statement.includes("FROM rule_version_calendars")) return { rows: [] as T[] };
        if (statement.includes("to_regclass('public.rule_status_projection')")) return { rows: [{ installed: null }] as T[] };
        throw new Error("Unexpected query");
      },
    };
    const loaded = await readImportedPacks(connection);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].rules[0]).toMatchObject({ ruleId: pack.rules[0].ruleId, status: "AI-drafted", reviewer: null });
    expect(releaseReads).toBe(1);
  });
});
