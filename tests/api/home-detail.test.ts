import { afterEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import type { z } from "zod";
import { apiFixture, apiRoles } from "./fixtures";
import { nextNodeRequest } from "../helpers/next-node-request";
import { addComment, addHouseholdNote, setVote } from "../../lib/homes/collaborate";
import { offerIntents, user } from "../../lib/db/schema";

type Handler = (request: Request, context: { params: Promise<{ searchId: string; homeId: string }> }) => Promise<Response>;
async function detailApi() {
  const path = "../../app/api/v1/searches/[searchId]/homes/[homeId]/route";
  const route = await import(path) as Record<string, unknown>;
  expect(route.GET, "99c provides the home's detail GET").toBeTypeOf("function");
  const schemaPath = "../../lib/api/v1/home-detail";
  const schemas = await import(schemaPath) as { homeDetailResponseSchema: z.ZodType };
  return { GET: route.GET as Handler, schema: schemas.homeDetailResponseSchema };
}

describe("docs/specs/native-apps.md", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("returns the home's detail and only the actions each role may take", async () => {
    const f = await apiFixture(), { GET, schema } = await detailApi();
    const profiles = [
      // This legitimate display name also equals its email local part. Privacy
      // checks must reject email-derived labels without rejecting actual names.
      { role: "buyer", name: "CaseyCanary Buyer", firstName: "CaseyCanary", email: "CaseyCanary@example.com" },
      { role: "partner", name: "Priya Household", firstName: "Priya", email: "PRIVATE_PARTNER_LOCAL_174@example.com" },
      { role: "realtor", name: "Riley Agent", firstName: "Riley", email: "PRIVATE_REALTOR_LOCAL_174@example.com" },
      { role: "family", name: "Frankie Relative", firstName: "Frankie", email: "PRIVATE_FAMILY_LOCAL_174@example.com" },
      { role: "removed", name: "Morgan Former", firstName: "Morgan", email: "PRIVATE_REMOVED_LOCAL_174@example.com" },
      { role: "nonmember", name: "Noah Outside", firstName: "Noah", email: "PRIVATE_NONMEMBER_LOCAL_174@example.com" },
    ] as const;
    for (const profile of profiles) {
      await f.db.update(user).set({ name: profile.name, email: profile.email }).where(eq(user.id, f.actors[profile.role].userId));
    }
    expect(await addComment(f.actors.family.userId, f.searchId, f.homeId, "PUBLIC_COMMENT_CANARY")).toMatchObject({ ok: true });
    expect(await addHouseholdNote(f.actors.buyer.userId, f.searchId, f.homeId, "PRIVATE_HOUSEHOLD_CANARY")).toMatchObject({ ok: true });
    expect(await setVote(f.actors.partner.userId, f.searchId, f.homeId, { vote: "yes", note: "PUBLIC_VOTE_NOTE" })).toEqual({ ok: true });
    await f.db.insert(offerIntents).values({ searchId: f.searchId, homeId: f.homeId, createdByUserId: f.actors.buyer.userId,
      status: "draft", offerPriceCents: 42_000_000, note: "PRIVATE_OFFER_CANARY" });
    const actions = {
      buyer: ["vote", "comment", "household-note", "add-photo", "edit", "plan", "offer", "listing", "share", "remove"],
      partner: ["vote", "comment", "household-note", "add-photo", "edit", "plan", "offer", "listing", "share", "remove"],
      realtor: ["vote", "comment", "plan", "listing", "share"],
      family: ["vote", "comment", "listing", "share"],
    };
    for (const role of apiRoles) {
      const input = new Request(`http://localhost:3000/api/v1/searches/${f.searchId}/homes/${f.homeId}`, {
        headers: { "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: f.actors[role].cookie }) },
      });
      const response = await GET(nextNodeRequest(input), { params: Promise.resolve({ searchId: f.searchId, homeId: f.homeId }) });
      const raw = await response.json();
      const wire = JSON.stringify(raw);
      // Inspect the unparsed wire response: a stripping client schema must not
      // hide a leaked address or an email-derived display label.
      for (const profile of profiles) {
        expect(wire).not.toContain(profile.email);
        if (profile.role !== "buyer") expect(wire).not.toContain(profile.email.split("@")[0]);
      }
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.has("access-control-allow-origin")).toBe(false);
      if (role === "anonymous" || role === "removed" || role === "nonmember") {
        expect(response.status).toBe(role === "anonymous" ? 401 : 404);
        expect(raw).toEqual({ ok: false, code: role === "anonymous" ? "unauthenticated" : "not_found" });
      } else {
        expect(response.status, role).toBe(200);
        expect(raw).toMatchObject({ ok: true, data: { searchId: f.searchId, viewer: { role }, home: { id: f.homeId } } });
        expect(raw.data.viewer.name).toBe(profiles.find(profile => profile.role === role)!.firstName);
        expect(raw.data.home.added.name).toBe(role === "buyer" ? "you" : "CaseyCanary");
        expect(raw.data.comments[0]).toMatchObject({ author: "Frankie", body: "PUBLIC_COMMENT_CANARY" });
        for (const profile of profiles.filter(profile => profile.role !== "removed" && profile.role !== "nonmember")) {
          expect(raw.data.verdict.rows).toContainEqual(expect.objectContaining({ userId: f.actors[profile.role].userId, name: profile.firstName }));
        }
        expect(raw.data.actions.map((action: { key: string }) => action.key), role).toEqual(actions[role]);
        expect(JSON.stringify(raw)).not.toContain("@example.com");
        expect(JSON.stringify(raw)).toContain("PUBLIC_COMMENT_CANARY");
        expect(JSON.stringify(raw)).toContain("PUBLIC_VOTE_NOTE");
        if (role === "family" || role === "realtor") {
          expect(Object.hasOwn(raw.data, "householdNotes")).toBe(false);
          expect(JSON.stringify(raw)).not.toContain("PRIVATE_HOUSEHOLD_CANARY");
          expect(JSON.stringify(raw)).not.toContain("PRIVATE_OFFER_CANARY");
        } else {
          expect(raw.data.householdNotes[0]).toMatchObject({ author: "CaseyCanary", body: "PRIVATE_HOUSEHOLD_CANARY" });
          expect(JSON.stringify(raw)).toContain("PRIVATE_HOUSEHOLD_CANARY");
          expect(JSON.stringify(raw)).toContain("PRIVATE_OFFER_CANARY");
        }
        if (role === "family") expect(Object.hasOwn(raw.data, "offer")).toBe(false);
      }
      schema.parse(raw);
    }
  });
});
