import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("docs/specs/state-rules.md · RLT-39 Vercel scheduling", () => {
  it("registers 24 daily UTC slots on one endpoint while preserving data-rights cleanup", () => {
    const config = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    expect(config.crons).toContainEqual({ path: "/api/cron/data-rights", schedule: "0 13 * * *" });
    const slots = config.crons.filter(cron => cron.path === "/api/cron/state-rules");
    expect(slots).toHaveLength(24);
    expect(slots.map(slot => slot.schedule).sort()).toEqual(
      Array.from({ length: 24 }, (_, hour) => `7 ${hour} * * *`).sort(),
    );
  });
});
