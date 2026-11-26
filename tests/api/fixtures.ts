import { getDb } from "../../lib/db/client";
import { memberships } from "../../lib/db/schema";
import { saveHome } from "../../lib/homes/commands";
import { createSearch } from "../../lib/searches/create-search";
import { resetApp } from "../helpers/db";
import { testRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

export const apiRoles = ["buyer", "partner", "realtor", "family", "removed", "nonmember", "anonymous"] as const;
export type ApiRole = typeof apiRoles[number];

export async function apiFixture() {
  const { db, mailer } = await resetApp();
  const buyer = await signIn("buyer@example.com", mailer);
  const created = await createSearch(buyer.userId, "Fixture search");
  if (!created.ok) throw new Error(created.code);
  const searchId = created.searchId;
  const actors = { buyer: { userId: buyer.userId, cookie: testRequestHeaders.current.get("cookie")! } } as Record<Exclude<ApiRole, "anonymous">, { userId: string; cookie: string }>;
  for (const role of apiRoles) {
    if (role === "buyer" || role === "anonymous") continue;
    const actor = await signIn(`${role}@example.com`, mailer);
    actors[role] = { userId: actor.userId, cookie: testRequestHeaders.current.get("cookie")! };
    if (role !== "nonmember") await getDb().insert(memberships).values({
      searchId, userId: actor.userId, role: role === "removed" ? "family" : role,
      removedAt: role === "removed" ? new Date() : null,
    });
  }
  const saved = await saveHome(buyer.userId, searchId, { url: "https://example.com/fixture" });
  if (!saved.ok) throw new Error(saved.code);
  function request(role: ApiRole, path: string, method = "GET", body?: unknown) {
    return new Request(`http://localhost:3000/api/v1/searches/${searchId}/homes${path}`, {
      method, headers: {
        "X-Realti-App": "0.2.0/1", ...(role === "anonymous" ? {} : { cookie: actors[role].cookie }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  return { db, actors, searchId, homeId: saved.homeId, request };
}

export function refusal(role: ApiRole, householdOnly = false) {
  if (role === "anonymous") return { status: 401, code: "unauthenticated" };
  if (role === "removed" || role === "nonmember") return { status: 404, code: "not_found" };
  if (householdOnly && (role === "family" || role === "realtor")) return { status: 403, code: "forbidden" };
  return null;
}
