import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { resetAuthForTests } from "../../lib/auth";
import { getDb, setTestDb, type AppDatabase } from "../../lib/db/client";
import * as schema from "../../lib/db/schema";
import { user } from "../../lib/db/schema";
import { setMailerForTests } from "../../lib/email/mailer";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { setTestRequestHeaders } from "./request-headers";
import { createTestDatabase } from "./db-snapshot.mjs";

let ready: Promise<void> | null = null;

export async function prepareTestDb() {
  ready ??= (async () => {
    const client = await createTestDatabase();
    const db = drizzle(client, { schema });
    setTestDb(db as unknown as AppDatabase);
    resetAuthForTests();
  })();
  await ready;
}

export async function resetApp() {
  await prepareTestDb();
  delete process.env.SIGNUP_ALLOWLIST;
  setTestRequestHeaders(new Headers());
  const db = getDb();
  await db.execute(sql`truncate table auth_rate_limits, request_limit_events`);
  await db.execute(sql`truncate table mail_attempts, mail_suppressions, mail_webhook_receipts, notification_runtime cascade`);
  await db.execute(
    sql`truncate table document_files, document_objects, document_uploads, document_storage_reservations, plan_events, document_grants, step_documents, steps, documents, participants, deals, plans, census_cooldown, offer_intent_events, offer_intents, votes, household_notes, comments, photos, photo_uploads, homes, criteria, email_dispatches, invitations, memberships, searches, passkey, session, account, verification cascade`,
  );
  // Account deletion uses SET NULL on immutable pack attribution.
  await db.execute(sql`delete from "user"`);
  const mailer = new MemoryMailer();
  setMailerForTests(mailer);
  return { db, mailer };
}

export async function insertUser(email: string) {
  const db = getDb();
  const id = crypto.randomUUID();
  const now = new Date();
  await db.insert(user).values({
    id,
    name: "",
    email: email.toLowerCase(),
    emailVerified: true,
    createdAt: now,
    updatedAt: now,
  });
  return { id, email: email.toLowerCase() };
}
