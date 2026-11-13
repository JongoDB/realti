import { beforeEach, describe, expect, it } from "vitest";
import { generatePlan } from "@/lib/plans/generation";
import { planEvents } from "@/lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/plan.md — generation event versions", () => {
  beforeEach(resetApp);
  it("keeps versions aligned with Step IDs and uses null for national templates and gaps", async () => {
    const f = await commandFixture();
    await generatePlan(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID() });
    const [event] = await f.db.select().from(planEvents);
    expect(event.payload.versions).toEqual(event.payload.stepIds!.map(() => null));
  });
});
