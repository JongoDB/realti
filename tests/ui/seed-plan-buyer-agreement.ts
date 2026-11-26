import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../lib/db/client";
import { documents, emailDispatches, mailAttempts, memberships, stepDocuments, steps } from "../../lib/db/schema";
import { databaseUrl } from "./env.mjs";
import { fenceDeleteSearch } from "./seed-delete-search";
import { planSnapshot, seedPlanPreview } from "./seed-plan";
import { addUser, cookieFor } from "./seed-rest";

export async function seedPlanBuyerAgreement({ withAgent = true }: { withAgent?: boolean } = {}) {
  if (process.env.DATABASE_URL !== databaseUrl) throw new Error("local_fixture_database_required");
  const base = await seedPlanPreview();
  const users = {
    buyer: base.buyer,
    partner: await addUser("Pat", "agreement-partner@example.com"),
    realtor: await addUser("Rae", "agreement-agent@example.com"),
    family: await addUser("Gran", "agreement-family@example.com"),
    outsider: await addUser("Nia", "agreement-outsider@example.com"),
  };
  await getDb().insert(memberships).values([
    { searchId: base.searchId, userId: users.partner, role: "partner" },
    { searchId: base.searchId, userId: users.family, role: "family" },
    ...(withAgent ? [{ searchId: base.searchId, userId: users.realtor, role: "realtor" }] : []),
  ]);
  const snapshot = await planSnapshot(base.searchId);
  const origin = snapshot.origins.find(row => row.originKind === "national" && row.semanticKey === "buyer_agreement");
  const agreement = snapshot.steps.find(row => row.id === origin?.stepId);
  if (!origin || !agreement || agreement.status !== "todo") throw new Error("buyer_agreement_fixture_missing");
  return { ...base, users, agreement, origin, cookies: {
    buyer: base.cookie, partner: await cookieFor(users.partner), realtor: await cookieFor(users.realtor),
    family: await cookieFor(users.family), outsider: await cookieFor(users.outsider),
  } };
}

export type AgreementFixture = Awaited<ReturnType<typeof seedPlanBuyerAgreement>>;

export async function agreementSnapshot(fixture: AgreementFixture) {
  const db = getDb();
  const snapshot = await planSnapshot(fixture.searchId);
  const [dispatches, attempts, docs, attachments] = await Promise.all([
    db.select({ count: sql<number>`count(*)::int` }).from(emailDispatches),
    db.select({ count: sql<number>`count(*)::int` }).from(mailAttempts),
    db.select().from(documents).where(eq(documents.planId, snapshot.plan.id)).orderBy(documents.id),
    db.select({ documentId: stepDocuments.documentId }).from(stepDocuments).where(eq(stepDocuments.stepId, fixture.agreement.id)).orderBy(stepDocuments.documentId),
  ]);
  return { ...snapshot, dispatches: dispatches[0].count, attempts: attempts[0].count, documents: docs, attachments };
}

export async function removeAgreementPartner(fixture: AgreementFixture) {
  await getDb().update(memberships).set({ removedAt: new Date() })
    .where(and(eq(memberships.searchId, fixture.searchId), eq(memberships.userId, fixture.users.partner)));
}

export async function removeAgreementAgent(fixture: AgreementFixture) {
  await getDb().update(memberships).set({ removedAt: new Date() })
    .where(and(eq(memberships.searchId, fixture.searchId), eq(memberships.userId, fixture.users.realtor)));
}

export async function fenceAgreementSearch(fixture: AgreementFixture) {
  await fenceDeleteSearch(fixture.searchId, fixture.users.buyer);
}

export async function storedAgreement(fixture: AgreementFixture) {
  const [step] = await getDb().select().from(steps).where(eq(steps.id, fixture.agreement.id));
  return step;
}
