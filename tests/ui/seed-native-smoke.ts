// E2E-only CLI for the native Release smoke. Import the DB/auth graph only after the local
// harness and ports have been checked. This is not an application route or control endpoint.
async function main() {
  const args = process.argv.slice(2);
  if (args[0] !== '--apply') {
    console.log('DRY RUN: would seed the native smoke household/code; pass --apply with an explicit harness DATABASE_URL');
    return;
  }
  if (process.env.E2E_NEXT !== 'start' || process.env.REALTI_SERVER !== 'local') {
    throw new Error('Native smoke seeding requires E2E_NEXT=start and REALTI_SERVER=local');
  }
  const port = (name: string) => {
    const value = process.env[name];
    if (!value || !/^\d+$/.test(value) || Number(value) < 1024 || Number(value) > 65535) throw new Error(`Invalid ${name}`);
    return Number(value);
  };
  const appPort = port('E2E_APP_PORT');
  const dbPort = port('E2E_DB_PORT');
  if (port('REALTI_LOCAL_PORT') !== appPort || dbPort === appPort) throw new Error('Conflicting native smoke ports');
  const databaseUrl = `postgresql://postgres:postgres@127.0.0.1:${dbPort}/postgres`;
  const explicit = process.env.DATABASE_URL;
  const parsed = explicit ? new URL(explicit) : null;
  if (!parsed || parsed.hostname !== '127.0.0.1' || parsed.port !== String(dbPort) || explicit !== databaseUrl) {
    throw new Error('Native smoke requires an explicit harness DATABASE_URL matching the loopback E2E_DB_PORT');
  }
  const [action, first, second] = args.slice(1);
  if (action !== 'household' && action !== 'code') throw new Error('Expected household <loopback-source-url> or code <email> <six-digits>');
  let source: URL | undefined;
  if (action === 'household') {
    source = new URL(first);
    if (source.protocol !== 'http:' || source.hostname !== '127.0.0.1' || !source.port || source.pathname !== '/source'
      || source.username || source.password || source.search || source.hash || Number(source.port) < 55000 || Number(source.port) > 55999
      || Number(source.port) === appPort || Number(source.port) === dbPort) {
      throw new Error('Native smoke source must be the runner-owned loopback fixture');
    }
  } else if (first !== 'buyer@example.com' || !/^\d{6}$/.test(second ?? '')) throw new Error('Expected the smoke buyer and a six-digit code');

  // session.ts also pins these values; supply them before importing getEnv consumers.
  const settings = await import('./env.mjs');
  process.env.AUTH_SECRET = settings.authSecret;
  process.env.BETTER_AUTH_URL = settings.appOrigin;
  process.env.MAIL_HASH_KEY = settings.mailHashKey;
  process.env.MAIL_UNSUBSCRIBE_KEY = settings.mailUnsubscribeKey;
  const { seedSignInCode, resetTables } = await import('./session');
  if (action === 'code') {
    await seedSignInCode(first, second);
    return;
  }
  const { randomUUID } = await import('node:crypto');
  const { eq } = await import('drizzle-orm');
  const { getDb } = await import('../../lib/db/client');
  const { homes, plans, user } = await import('../../lib/db/schema');
  const { createSearch } = await import('../../lib/searches/create-search');
  const { addressKey, newLookup } = await import('../../lib/jurisdictions/model');
  const { emptyIntake } = await import('../../lib/plans/model');
  await resetTables();
  const db = getDb();
  const now = new Date();
  const buyerId = randomUUID();
  await db.insert(user).values({ id: buyerId, name: 'Bea', email: 'buyer@example.com', emailVerified: true, createdAt: now, updatedAt: now });
  const search = await createSearch(buyerId, 'Native smoke search');
  if (!search.ok) throw new Error(search.code);
  const address = { addressLine: 'Smoke fixture home', city: null, state: null, zip: null };
  const key = addressKey(address);
  // Direct fixture rows keep every URL local and every photo empty. No listing fetch, Census
  // lookup, provider email or blob call is part of the smoke. The source link is fake content.
  const [home] = await db.insert(homes).values({
    ...address, searchId: search.searchId, savedByUserId: buyerId, source: 'other',
    sourceUrl: source!.href, canonicalUrl: source!.href, jurisdictionAddressKey: key,
    jurisdictionLookup: { ...newLookup(now.getTime()), status: 'resolved', resolvedAt: now.toISOString(), sourceUrl: source!.href },
  }).returning();
  const intake = emptyIntake();
  intake.contextHomeId = home.id;
  // Saving the unknown national field makes its professional-confirmation anchor visible,
  // independent of which state packs happen to be installed in the E2E database snapshot.
  intake.homes[home.id] = { [key]: { 'home.timeZone': {
    value: null, provenance: 'household_confirmed', asOf: now.toISOString(), recordedByUserId: buyerId,
  } } };
  await db.update(plans).set({ facts: { intake } }).where(eq(plans.searchId, search.searchId));
}

void main().then(() => process.exit(0), error => { console.error(error.message); process.exit(1); });
