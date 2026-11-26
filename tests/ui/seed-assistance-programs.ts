import { eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { homes, memberships, ruleJobs, ruleSourceObservations, ruleUsage, stateReadiness } from "../../lib/db/schema";
import { addressKey, newLookup } from "../../lib/jurisdictions/model";
import { databaseUrl } from "./env.mjs";
import { fenceDeleteSearch } from "./seed-delete-search";
import { planSnapshot, seedPlanPreview } from "./seed-plan";
import { addUser, cookieFor } from "./seed-rest";

// Only the existing disposable Playwright database receives these fixture rows.
export async function seedAssistancePrograms({ state = "PA" }: { state?: "PA" | "TX" } = {}) {
  if (process.env.DATABASE_URL !== databaseUrl) throw new Error("local_fixture_database_required");
  const base = await seedPlanPreview();
  const users = {
    buyer: base.buyer,
    partner: await addUser("Pat", "assistance-partner@example.com"),
    realtor: await addUser("Rae", "assistance-agent@example.com"),
    family: await addUser("Gran", "assistance-family@example.com"),
    outsider: await addUser("Nia", "assistance-outsider@example.com"),
  };
  await getDb().insert(memberships).values((["partner", "realtor", "family"] as const).map(role => ({ searchId: base.searchId, userId: users[role], role })));
  const now = Date.now();
  // Current Census results retain the same address key and generated context.
  for (const home of [base.first, base.other]) await getDb().update(homes).set({
    jurisdictionAddressKey: addressKey(home), jurisdictionState: state, stateFips: state === "PA" ? "42" : "48",
    countyFips: state === "PA" ? "42101" : "48001", countyName: state === "PA" ? "Philadelphia" : "Anderson",
    jurisdictionLookup: { ...newLookup(now), status: "partial", resolvedAt: new Date(now).toISOString() },
  }).where(eq(homes.id, home.id));
  const snapshot = await planSnapshot(base.searchId);
  const origin = snapshot.origins.find(row => row.originKind === "national" && row.semanticKey === "assistance");
  const assistance = snapshot.steps.find(row => row.id === origin?.stepId);
  if (!origin || !assistance || assistance.status !== "todo" || origin.originVersion !== "1") throw new Error("assistance_fixture_missing");
  return { ...base, users, assistance, origin, cookies: {
    buyer: base.cookie, partner: await cookieFor(users.partner), realtor: await cookieFor(users.realtor),
    family: await cookieFor(users.family), outsider: await cookieFor(users.outsider),
  } };
}

export type AssistanceFixture = Awaited<ReturnType<typeof seedAssistancePrograms>>;
export const assistancePlanPath = (f: AssistanceFixture) => `/s/${f.searchId}/plan`;
export const assistanceDetailPath = (f: AssistanceFixture) => `${assistancePlanPath(f)}/steps/${f.assistance.id}`;

export async function assistanceSourceSnapshot() {
  const db = getDb();
  const [jobs, usage, observations, readiness] = await Promise.all([
    db.select().from(ruleJobs).orderBy(ruleJobs.id), db.select().from(ruleUsage).orderBy(ruleUsage.id),
    db.select().from(ruleSourceObservations).orderBy(ruleSourceObservations.id), db.select().from(stateReadiness).orderBy(stateReadiness.id),
  ]);
  return { jobs, usage, observations, readiness };
}

export async function clearAssistanceAddress(f: AssistanceFixture) {
  // Keep historical Census columns to prove the current address key masks them.
  await getDb().update(homes).set({ addressLine: null, city: null, state: null, zip: null }).where(eq(homes.id, f.first.id));
}

export async function fenceAssistanceSearch(f: AssistanceFixture) {
  await fenceDeleteSearch(f.searchId, f.users.buyer);
}
