import { localNodeEnv } from "../helpers/local-node-env.mjs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { memberships } from "../../lib/db/schema";
import { databaseUrl } from "./env.mjs";
import { addUser, cookieFor } from "./seed-rest";
import { seedRichHousehold } from "./session";

// Reuse the household, cookies, mock listing facts and in-memory mailer. Session's
// environment always points at the local Playwright PGlite socket, never .env.
export const seedLeaveSearch = seedRichHousehold;
type Household = Awaited<ReturnType<typeof seedLeaveSearch>>;
const fixturePath = resolve("tests/ui/seed-leave.ts");

export function seedLeaveDeal(household: Household, professionalId?: string) {
  // CORE commands are server-only. Use the existing completion fixture's
  // react-server child-process pattern without adding another fixture file.
  const output = execFileSync(process.execPath, [
    "--conditions=react-server", "--import", "tsx", fixturePath,
    "--create-leave-deal", household.users.buyer, household.searchId,
    household.homes.dogwood, ...(professionalId ? [professionalId] : []),
  ], { encoding: "utf8", env: localNodeEnv({ ...process.env, DATABASE_URL: databaseUrl }) });
  return JSON.parse(output.trim().split("\n").at(-1)!) as { dealId: string };
}

export async function revokeLeaveMembership(household: Household, role: "partner" | "family" | "realtor") {
  await getDb().update(memberships).set({ removedAt: new Date() })
    .where(and(eq(memberships.searchId, household.searchId), eq(memberships.userId, household.users[role])));
}

export async function seedLeaveAccessCases() {
  const household = await seedLeaveSearch();
  const stranger = await addUser("Nia", "leave-stranger@example.com");
  const professional = await addUser("Lee", "leave-lender@example.com");
  seedLeaveDeal(household, professional);
  await revokeLeaveMembership(household, "family");
  return {
    ...household,
    deniedCookies: {
      stranger: await cookieFor(stranger),
      removed: household.cookies.family,
      dealOnly: await cookieFor(professional),
    },
  };
}

async function createLeaveDealFixture() {
  if (process.env.DATABASE_URL !== databaseUrl) throw new Error("local_database_required");
  const [, , , actor, searchId, homeId, professionalId] = process.argv;
  const { createDeal, enrollFromVerifiedInvite } = await import("../../lib/deals/commands");
  const result = await createDeal(actor, searchId, { homeId, effectiveOn: "2026-11-01" });
  if (!result.ok) throw new Error(`create Leave Deal: ${result.code}`);
  // createDeal enrolls Rae from her active realtor membership. Lee is deliberately
  // Deal-only: the verified-invite seam creates no search membership for a lender.
  if (professionalId) {
    const enrolled = await enrollFromVerifiedInvite(professionalId, searchId, {
      dealId: result.dealId, role: "lender", invitedByUserId: actor,
    });
    if (!enrolled.ok) throw new Error(`enroll Leave lender: ${enrolled.code}`);
  }
  console.log(JSON.stringify({ dealId: result.dealId }));
}

if (process.argv[1] === fixturePath && process.argv[2] === "--create-leave-deal") {
  void createLeaveDealFixture().then(() => process.exit(0), error => {
    console.error(error);
    process.exit(1);
  });
}
