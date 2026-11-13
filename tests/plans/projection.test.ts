import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { homes, statePackReleases } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { saveIntake } from "../../lib/plans/intake";
import { readIntakeView } from "../../lib/plans/read";
import { taxPack } from "../fixtures/state-packs/builders";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";

describe("docs/specs/plan.md — narrow intake pack projection", () => {
  beforeEach(resetApp);
  it("queries only declarations, relevance metadata and county zones, never sources, snapshots or quotes", async () => {
    const f = await commandFixture();
    await f.db.update(homes).set({ jurisdictionAddressKey: addressKey(f.home), jurisdictionState: "PA", stateFips: "42", countyFips: "42101", countyName: "Philadelphia County", jurisdictionLookup: { ...newLookup(Date.now()), status: "partial", resolvedAt: new Date().toISOString() } }).where(eq(homes.id, f.home.id));
    const pack = taxPack();
    pack.facts.push({ key: "terms.unrelated", type: "boolean", label: "Unrelated question", askRole: "agent" });
    await f.db.insert(statePackReleases).values({ state: "PA", release: 1, schemaVersion: 1, fixtureOnly: false, pack, contentHash: "a".repeat(64) });
    const queries: string[] = [];
    const logged = drizzle((f.db as unknown as { $client: PGlite }).$client, { schema, logger: { logQuery(query) { queries.push(query); } } });
    setTestDb(logged as unknown as AppDatabase);
    try {
      expect(await saveIntake(f.people.buyer, f.search.id, { mutationId: crypto.randomUUID(), homeId: f.home.id, addressKey: addressKey(f.home), answers: { "money.consideration": 0 } })).toMatchObject({ ok: true });
      const view = await readIntakeView(f.people.partner, f.search.id, f.home.id);
      expect(view).toMatchObject({ ok: true, household: true });
      if (!view.ok || !view.household) throw new Error("Expected household view");
      expect(view.fields.map(field => field.key)).toContain("events.closing");
      expect(view.fields.map(field => field.key)).not.toContain("terms.unrelated");
      const packQueries = queries.filter(query => /from "state_pack_releases"/.test(query));
      expect(packQueries.length).toBeGreaterThanOrEqual(2);
      for (const query of packQueries) {
        expect(query).toMatch(/->\s*'facts'/);
        expect(query).not.toMatch(/select\s+"pack"\s+from/i);
        expect(query).not.toMatch(/sources|snapshots|quotes?|citations|source_snapshot|snapshot_text/i);
      }
    } finally { setTestDb(f.db); }
  });
});
