import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { homes, memberships } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { lookupAddress } from "../../lib/jurisdictions/census";
import { addressKey, clearedJurisdictions, newLookup } from "../../lib/jurisdictions/model";
import { readHomeFacts } from "../../lib/property-facts/read";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";
import { fixtureFetch, publicAddress } from "../jurisdictions/fixtures";

const NOW = Date.parse("2026-11-12T12:00:00Z");
describe("docs/specs/property-facts.md — authorized read races", () => {
  let actor: string, searchId: string, homeId: string;
  beforeEach(async () => {
    const { db, mailer } = await resetApp();
    actor = (await insertUser("facts-read-race@example.com")).id;
    const search = await createSearch(actor, "Read race"); if (!search.ok) throw new Error("search"); searchId = search.searchId;
    const home = await saveHome(actor, searchId, { url: "https://example.com/read-race", facts: publicAddress }); if (!home.ok) throw new Error("home"); homeId = home.homeId;
    await db.update(homes).set({ jurisdictionAddressKey: addressKey(publicAddress), jurisdictionLookup: { ...newLookup(NOW), leaseUntil: new Date(NOW + 10000).toISOString() } }).where(eq(homes.id, homeId));
    await signIn("facts-read-race@example.com", mailer);
  });
  it.each(["detail", "poll"])("keeps the %s panel visible when Census finishes during its read", async surface => {
    const { getDb } = await import("../../lib/db/client");
    const db = getDb();
    const stamp = Date.now();
    await db.update(homes).set({ jurisdictionLookup: { ...newLookup(stamp), leaseUntil: new Date(stamp + 10000).toISOString() } }).where(eq(homes.id, homeId));
    const resolved = await lookupAddress(publicAddress, { fetchImpl: fixtureFetch(), now: () => stamp });
    const client = (db as unknown as { $client: PGlite }).$client;
    const original = client.query;
    let changed = false;
    const query = vi.spyOn(client, "query").mockImplementation(async (text, ...rest) => {
      const result = await Reflect.apply(original, client, [text, ...rest]);
      if (!changed && text.includes('from "property_fact_sources"')) {
        changed = true;
        await db.update(homes).set({ ...resolved.facts, jurisdictionLookup: resolved.lookup }).where(eq(homes.id, homeId));
      }
      return result;
    });
    try {
      if (surface === "detail") {
        const { default: page } = await import("../../app/s/[searchId]/homes/[homeId]/page");
        const html = renderToStaticMarkup(await page({ params: Promise.resolve({ searchId, homeId }), searchParams: Promise.resolve({}) }));
        expect(html).toContain("Property facts");
        expect(html).toContain("Unified official name");
      } else {
        const { readPropertyFactsAction } = await import("../../app/s/[searchId]/homes/[homeId]/property-facts-actions");
        const result = await readPropertyFactsAction(searchId, homeId);
        expect(result.ok).toBe(true);
        expect(JSON.stringify(result)).toContain("Unified official name");
      }
      expect(changed).toBe(true);
    } finally { query.mockRestore(); }
  });
  it.each(["Census persistence", "old-writer address edit", "member removal", "home deletion"])("rechecks %s without treating a context update as lost access", async change => {
    const { getDb } = await import("../../lib/db/client");
    const db = getDb();
    const client = (db as unknown as { $client: PGlite }).$client;
    const original = client.query;
    const resolved = await lookupAddress(publicAddress, { fetchImpl: fixtureFetch(), now: () => NOW + 1 });
    let changed = false;
    const query = vi.spyOn(client, "query").mockImplementation(async (text, ...rest) => {
      const result = await Reflect.apply(original, client, [text, ...rest]);
      if (!changed && text.includes('from "property_fact_sources"')) {
        changed = true;
        if (change === "Census persistence") await db.update(homes).set({ ...resolved.facts, jurisdictionLookup: resolved.lookup }).where(eq(homes.id, homeId));
        if (change === "old-writer address edit") await db.update(homes).set({ addressLine: "A newly edited address" }).where(eq(homes.id, homeId));
        if (change === "member removal") await db.update(memberships).set({ removedAt: new Date() }).where(eq(memberships.userId, actor));
        if (change === "home deletion") await db.delete(homes).where(eq(homes.id, homeId));
      }
      return result;
    });
    try {
      const result = await readHomeFacts(actor, searchId, homeId, { now: NOW + 2, scheduled: true });
      expect(changed).toBe(true);
      if (change === "member removal" || change === "home deletion") expect(result.ok).toBe(false);
      else {
        expect(result.ok).toBe(true);
        if (!result.ok) throw new Error(result.code);
        expect(JSON.stringify(result.value)).toContain("Parcel ID");
        if (change === "Census persistence") expect(JSON.stringify(result.value)).toContain("Unified official name");
        else expect(JSON.stringify(result.value)).not.toContain("Unified official name");
      }
    } finally { query.mockRestore(); }
  });
  it("bounds repeated context changes and retains an authorized national gap panel", async () => {
    const { getDb } = await import("../../lib/db/client");
    const db = getDb();
    const client = (db as unknown as { $client: PGlite }).$client;
    const original = client.query;
    let reads = 0;
    const query = vi.spyOn(client, "query").mockImplementation(async (text, ...rest) => {
      const result = await Reflect.apply(original, client, [text, ...rest]);
      if (text.includes('from "property_fact_sources"')) {
        reads++;
        await db.update(homes).set({ ...clearedJurisdictions, addressLine: `Edited address ${reads}` }).where(eq(homes.id, homeId));
      }
      return result;
    });
    try {
      const result = await readHomeFacts(actor, searchId, homeId, { now: NOW, scheduled: true });
      expect(result.ok).toBe(true);
      expect(reads).toBeLessThanOrEqual(2);
      if (!result.ok) throw new Error(result.code);
      expect(result.value.groups.flatMap(group => group.rows).find(row => row.label === "Parcel ID")).toMatchObject({ value: null, followUp: "Ask your county assessor or tax collector." });
    } finally { query.mockRestore(); }
  });
});
