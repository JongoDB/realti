import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { planEvents, steps } from "@/lib/db/schema";
import { generatePlan } from "@/lib/plans/generation";
import { saveIntake } from "@/lib/plans/intake";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { captureLogStreams } from "../helpers/log-streams";

describe("docs/specs/plan.md — generation commit diagnostics", () => {
  beforeEach(resetApp);
  afterEach(() => vi.restoreAllMocks());

  it.each(["build", "intake"] as const)("does not report generated Steps when the %s transaction rolls back", async command => {
    const f = await commandFixture();
    if (command === "intake") await generatePlan(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID() });
    const before = await f.db.select().from(steps);
    const events = await f.db.select().from(planEvents);
    const transaction = f.db.transaction.bind(f.db);
    vi.spyOn(f.db, "transaction").mockImplementationOnce(async (...args) => transaction(async tx => {
      await args[0](tx);
      throw new Error("fixture commit failure");
    }));
    const logs = captureLogStreams();
    const operation = command === "build"
      ? generatePlan(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID() })
      : saveIntake(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), answers: { "household.financing": "conventional" } });
    await expect(operation).rejects.toThrow("fixture commit failure");
    expect(await f.db.select().from(steps)).toEqual(before);
    expect(await f.db.select().from(planEvents)).toEqual(events);
    expect(logs.lines().filter(line => JSON.parse(line).event === "plan.steps_generated")).toEqual([]);
  });
});
