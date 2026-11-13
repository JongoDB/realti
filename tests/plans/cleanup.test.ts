import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { homes, plans, planEvents } from "../../lib/db/schema";
import { deleteHome } from "../../lib/homes/commands";
import { addressKey } from "../../lib/jurisdictions/model";
import { saveIntake } from "../../lib/plans/intake";
import { resetApp } from "../helpers/db";
import { commandFixture } from "../deals/command-fixtures";

const patch = (answers: Record<string, unknown>, extra = {}) => ({ mutationId: crypto.randomUUID(), answers, ...extra });
describe("docs/specs/plan.md — obsolete intake scope cleanup", () => {
  beforeEach(resetApp);
  it("prunes deleted-home and changed-address answers, keeps other current homes, and records removed keys", async () => {
    const f = await commandFixture();
    const [deleted, retained] = await f.db.insert(homes).values(["deleted", "retained"].map(name => ({ searchId: f.search.id, savedByUserId: f.people.buyer, source: "other", sourceUrl: `https://example.com/${name}`, canonicalUrl: `https://example.com/${name}`, addressLine: `${name} address` }))).returning();
    for (const [home, key, value] of [[f.home, "home.well", true], [deleted, "home.septic", false], [retained, "home.hoa", false]] as const) {
      expect(await saveIntake(f.people.buyer, f.search.id, patch({ [key]: value }, { homeId: home.id, addressKey: addressKey(home) }))).toMatchObject({ ok: true });
    }
    await f.db.update(homes).set({ addressLine: "Changed address" }).where(eq(homes.id, f.home.id));
    await deleteHome(f.people.buyer, f.search.id, deleted.id);
    const input = patch({ "household.homeToSell": false });
    expect(await saveIntake(f.people.partner, f.search.id, input)).toMatchObject({ ok: true });
    const [plan] = await f.db.select().from(plans);
    expect(plan.facts.intake!.homes).not.toHaveProperty(f.home.id);
    expect(plan.facts.intake!.homes).not.toHaveProperty(deleted.id);
    expect(plan.facts.intake!.homes[retained.id][addressKey(retained)]["home.hoa"].value).toBe(false);
    const [event] = await f.db.select().from(planEvents).where(eq(planEvents.mutationId, input.mutationId));
    expect(event.payload.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: "home.well", scope: `home:${f.home.id}:${addressKey(f.home)}`, removed: true }),
      expect.objectContaining({ key: "home.septic", scope: `home:${deleted.id}:${addressKey(deleted)}`, removed: true }),
    ]));
  });
  it("clearing the last home answer removes its empty address and home maps", async () => {
    const f = await commandFixture();
    const scope = { homeId: f.home.id, addressKey: addressKey(f.home) };
    await saveIntake(f.people.buyer, f.search.id, patch({ "home.well": false }, scope));
    expect(await saveIntake(f.people.partner, f.search.id, patch({ "home.well": null }, scope))).toMatchObject({ ok: true });
    const [plan] = await f.db.select().from(plans);
    expect(plan.facts.intake!.homes).toEqual({});
    expect(plan.facts.intake!.household).toEqual({});
  });
});
