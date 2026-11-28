import { randomBytes, randomUUID } from "node:crypto";
import { makeSignature } from "better-auth/crypto";
import { desc, eq, sql } from "drizzle-orm";
import { saveBrief } from "../../lib/brief/commands";
import { blankBrief } from "../../lib/brief/model";
import { getDb } from "../../lib/db/client";
import { comments, homes, memberships, session, user, verification } from "../../lib/db/schema";
import { setMailerForTests } from "../../lib/email/mailer";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { addComment, addHouseholdNote, setVote } from "../../lib/homes/collaborate";
import { saveHome, type HomeFactsInput } from "../../lib/homes/commands";
import { applyOfferAction } from "../../lib/offers/transition";
import { createSearch } from "../../lib/searches/create-search";
import { sessionCookieName } from "../../lib/session-cookie";
import { storeSignInCode } from "../../lib/sign-in-code";
import { authSecret, databaseUrl } from "./env.mjs";

process.env.DATABASE_URL = databaseUrl;
process.env.AUTH_SECRET ??= authSecret;

export type SessionCookie = { name: string; value: string };

async function insertSession(userId: string) {
  const now = new Date();
  const token = randomBytes(32).toString("hex");
  await getDb().insert(session).values({
    id: randomUUID(),
    expiresAt: new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000),
    token,
    createdAt: now,
    updatedAt: now,
    userId,
  });
  return token;
}

// Better Auth reads the session cookie as "<token>.<HMAC of the token>".
export async function sessionCookie(userId: string): Promise<SessionCookie> {
  const token = await insertSession(userId);
  return { name: sessionCookieName, value: `${token}.${await makeSignature(token, authSecret)}` };
}

// The code a sign-in email would carry (docs/specs/sign-in-and-account.md § Testing). The dev
// server sends no mail, so specs write the row themselves: "sign-in-otp-<email>", hashed the way
// Better Auth's emailOTP plugin stores it, and newer than any code a request already made.
export async function seedSignInCode(email: string, code: string) {
  await storeSignInCode(getDb(), email.trim().toLowerCase(), code);
}

// How many tries the newest code for an address has used, or null when it has none.
export async function signInCodeTries(email: string) {
  const [row] = await getDb()
    .select({ value: verification.value })
    .from(verification)
    .where(eq(verification.identifier, `sign-in-otp-${email.trim().toLowerCase()}`))
    .orderBy(desc(verification.createdAt))
    .limit(1);
  return row ? Number(row.value.slice(row.value.lastIndexOf(":") + 1)) : null;
}

export async function resetTables() {
  await getDb().execute(sql`truncate table auth_rate_limits, request_limit_events`);
  await getDb().execute(sql`truncate table mail_attempts, mail_suppressions, mail_webhook_receipts, notification_runtime cascade`);
  await getDb().execute(
    sql`truncate table document_files, document_objects, document_uploads, document_storage_reservations, plan_events, document_grants, step_documents, steps, documents, participants, deals, plans, census_cooldown, offer_intent_events, offer_intents, votes, household_notes, comments, photos, photo_uploads, homes, criteria, email_dispatches, invitations, memberships, searches, passkey, session, account, verification cascade`,
  );
  await getDb().execute(sql`delete from "user"`);
}

async function insertUsers(people: Array<{ name: string; email: string }>) {
  const now = new Date();
  const rows = people.map((person) => ({ id: randomUUID(), ...person, emailVerified: true, createdAt: now, updatedAt: now }));
  await getDb().insert(user).values(rows);
  return rows.map((row) => row.id);
}

export async function seedBuyerSession() {
  await resetTables();
  const [buyerId, partnerId, realtorId] = await insertUsers([
    { name: "Bea", email: "buyer@example.com" },
    { name: "Pat", email: "partner@example.com" },
    { name: "Rae", email: "realtor@example.com" },
  ]);
  const buyer = await sessionCookie(buyerId);
  await insertSession(partnerId);
  await insertSession(realtorId);
  const created = await createSearch(buyerId, "Mobile detail");
  if (!created.ok) throw new Error(created.code);
  await getDb().insert(memberships).values([
    { searchId: created.searchId, userId: partnerId, role: "partner" },
    { searchId: created.searchId, userId: realtorId, role: "realtor" },
  ]);
  const saved = await saveHome(buyerId, created.searchId, {
    url: "https://example.com/listing/mobile-detail",
  });
  if (!saved.ok) throw new Error(saved.code);
  return {
    searchId: created.searchId,
    homeId: saved.homeId,
    cookieName: buyer.name,
    cookieValue: buyer.value,
  };
}

// Bea (buyer) owns "Lake Norman search" with Pat (partner), Gran (family), and Rae (realtor).
// One saved home has an offer request sent to Rae, so her Offers tab shows 1 waiting.
export async function seedHousehold() {
  await resetTables();
  const [buyerId, partnerId, familyId, realtorId] = await insertUsers([
    { name: "Bea", email: "buyer@example.com" },
    { name: "Pat", email: "partner@example.com" },
    { name: "Gran", email: "family@example.com" },
    { name: "Rae", email: "realtor@example.com" },
  ]);
  const created = await createSearch(buyerId, "Lake Norman search");
  if (!created.ok) throw new Error(created.code);
  const { searchId } = created;
  await getDb().insert(memberships).values([
    { searchId, userId: partnerId, role: "partner" },
    { searchId, userId: familyId, role: "family" },
    { searchId, userId: realtorId, role: "realtor" },
  ]);
  const saved = await saveHome(buyerId, searchId, { url: "https://example.com/listing/lake-norman" });
  if (!saved.ok) throw new Error(saved.code);
  const { homeId } = saved;

  // Sending emails the realtor; keep that mail in memory instead of reaching Resend.
  setMailerForTests(new MemoryMailer());
  try {
    const draft = await applyOfferAction(buyerId, searchId, homeId, "create", {
      offerPriceCents: 45_000_000,
      inspection: true,
      financing: true,
      appraisal: true,
      saleOfCurrentHome: false,
    });
    if (!draft.ok) throw new Error(draft.code);
    const sent = await applyOfferAction(buyerId, searchId, homeId, "send");
    if (!sent.ok) throw new Error(sent.code);
  } finally {
    setMailerForTests(null);
  }

  return {
    searchId,
    homeId,
    cookies: {
      buyer: await sessionCookie(buyerId),
      partner: await sessionCookie(partnerId),
      family: await sessionCookie(familyId),
      realtor: await sessionCookie(realtorId),
    },
  };
}

// The listing images the rich seed stores. Specs that want them drawn route these URLs to a
// local file; off-host requests are otherwise aborted, so the cards fall back to the placeholder.
export const richImages = {
  dogwood: "https://photos.zillowstatic.com/fp/realti-seed-dogwood-cc_ft_960.jpg",
  saddle: "https://ssl.cdn-redfin.com/photo/realti-seed/saddle-creek.jpg",
  brantley: "https://photos.zillowstatic.com/fp/realti-seed-brantley-cc_ft_960.jpg",
} as const;

// "https://photos.zillowstatic.com/fp/realti-seed-<home>-<n>-cc_ft_960.jpg" for photo n after the cover.
function zillowGallery(home: string, count: number, cover: string) {
  return [cover, ...Array.from({ length: count - 1 }, (_, index) => `https://photos.zillowstatic.com/fp/realti-seed-${home}-${index + 2}-cc_ft_960.jpg`)];
}

// The listing galleries the rich seed stores (docs/specs/listing-gallery.md § Testing): Dogwood has
// 6 photos and Brantley 13, one more than a card shows, each led by its cover above. Saddle Creek's
// listing had the one photo.
export const richGalleries = {
  dogwood: zillowGallery("dogwood", 6, richImages.dogwood),
  saddle: [richImages.saddle],
  brantley: zillowGallery("brantley", 13, richImages.brantley),
} as const;

const hourMs = 60 * 60 * 1000;

type RichHome = {
  url: string;
  imageUrl?: string;
  photoUrls?: readonly string[];
  facts: HomeFactsInput;
  // How long ago it was added, so Newest has an order and dates read naturally.
  addedHoursAgo: number;
};

// The four homes from docs/mockups/Main.dc.html, scored against the mockup brief below.
const richHomes = {
  // 7 of 7. Zillow, with a zillowstatic image.
  dogwood: {
    url: "https://www.zillow.com/homedetails/118-Dogwood-Hollow-Rd-Mooresville-NC-28115/54112233_zpid/",
    imageUrl: richImages.dogwood,
    photoUrls: richGalleries.dogwood,
    addedHoursAgo: 48,
    facts: {
      addressLine: "118 Dogwood Hollow Rd",
      city: "Mooresville",
      state: "NC",
      zip: "28115",
      priceCents: 51_500_000,
      beds: 4,
      baths: 3,
      sqft: 3180,
      lotSqft: 91_476,
      hoaMonthlyCents: 0,
      taxAnnualCents: 188_700,
      yearBuilt: 1962,
      daysOnMarket: 12,
      propertyType: "single_family",
      status: "active",
      garage: true,
      summary: "Farmhouse on two acres with a barn and a west-facing porch.",
      traits: { garageStalls: 2, outbuilding: true },
    },
  },
  // 6 of 7: the garage isn't known. Redfin, with a Redfin image.
  saddle: {
    url: "https://www.redfin.com/NC/Salisbury/42-Saddle-Creek-Ln-28146/home/98765432",
    imageUrl: richImages.saddle,
    photoUrls: richGalleries.saddle,
    addedHoursAgo: 24,
    facts: {
      addressLine: "42 Saddle Creek Ln",
      city: "Salisbury",
      state: "NC",
      zip: "28146",
      priceCents: 48_900_000,
      beds: 3,
      baths: 2.5,
      sqft: 2240,
      lotSqft: 60_984,
      yearBuilt: 2004,
      daysOnMarket: 5,
      propertyType: "single_family",
      status: "active",
    },
  },
  // 7 of 7, and nobody has voted. Zillow, with a zillowstatic image.
  brantley: {
    url: "https://www.zillow.com/homedetails/2210-Brantley-Rd-China-Grove-NC-28023/54998877_zpid/",
    imageUrl: richImages.brantley,
    photoUrls: richGalleries.brantley,
    addedHoursAgo: 3,
    facts: {
      addressLine: "2210 Brantley Rd",
      city: "China Grove",
      state: "NC",
      zip: "28023",
      priceCents: 43_990_000,
      beds: 3,
      baths: 2,
      sqft: 1860,
      lotSqft: 52_272,
      hoaMonthlyCents: 0,
      yearBuilt: 1978,
      daysOnMarket: 21,
      propertyType: "single_family",
      status: "active",
      traits: { garageStalls: 2 },
    },
  },
  // Misses 1 of 7 (a 0.6 acre lot) with the garage unknown. Realtor.com, with no image.
  mill: {
    url: "https://www.realtor.com/realestateandhomes-detail/907-Old-Mill-Ct_Concord_NC_28025_M61234-56789",
    addedHoursAgo: 96,
    facts: {
      addressLine: "907 Old Mill Ct",
      city: "Concord",
      state: "NC",
      zip: "28025",
      priceCents: 45_500_000,
      beds: 4,
      baths: 2.5,
      sqft: 2640,
      lotSqft: 26_136,
      yearBuilt: 1998,
      daysOnMarket: 33,
      propertyType: "single_family",
      status: "pending",
    },
  },
} satisfies Record<string, RichHome>;

function must<T extends { ok: boolean }>(result: T, what: string): Extract<T, { ok: true }> {
  if (!result.ok) throw new Error(`${what}: ${(result as { code?: string }).code}`);
  return result as Extract<T, { ok: true }>;
}

// The mockup household and data (docs/mockups/Main.dc.html), written through the real commands:
// Bea (buyer) owns "Lake Norman search" with Pat (partner), Gran (family), and Rae (realtor).
// - A brief with 7 rules: up to $600,000, 3+ beds, 2+ baths, 1,700+ sqft, 1+ acre, a 2-car
//   garage, single family. Dogwood and Brantley pass it, Saddle Creek has an unknown, and
//   Old Mill misses on its lot.
// - Votes as in the mockup: Dogwood Bea yes, Pat yes, Rae maybe; Saddle Creek Pat maybe,
//   Rae yes; Brantley none; Old Mill Bea no, Pat maybe. So Bea's turn is Saddle Creek and Brantley.
// - Comments (4, 1, 0, 2), and household notes on Dogwood (2) and Old Mill (1).
// - A sent offer request on Dogwood, waiting on Rae, and a draft on Saddle Creek.
export async function seedRichHousehold() {
  await resetTables();
  const [buyerId, partnerId, familyId, realtorId] = await insertUsers([
    { name: "Bea", email: "buyer@example.com" },
    { name: "Pat", email: "partner@example.com" },
    { name: "Gran", email: "family@example.com" },
    { name: "Rae", email: "realtor@example.com" },
  ]);
  const { searchId } = must(await createSearch(buyerId, "Lake Norman search"), "search");
  await getDb().insert(memberships).values([
    { searchId, userId: partnerId, role: "partner" },
    { searchId, userId: familyId, role: "family" },
    { searchId, userId: realtorId, role: "realtor" },
  ]);

  must(
    await saveBrief(buyerId, searchId, {
      ...blankBrief,
      maxPriceCents: 60_000_000,
      minBeds: 3,
      minBaths: 2,
      minSqft: 1700,
      minAcres: 1,
      minGarageStalls: 2,
      allowedPropertyTypes: ["single_family"],
    }),
    "brief",
  );

  const savers = { dogwood: partnerId, saddle: buyerId, brantley: realtorId, mill: buyerId };
  const now = Date.now();
  const ids = {} as Record<keyof typeof richHomes, string>;
  for (const [key, home] of Object.entries(richHomes) as [keyof typeof richHomes, RichHome][]) {
    // Old Mill was saved before Realti kept listing photos (docs/specs/listing-gallery.md § Backfill).
    const saved = must(
      await saveHome(savers[key], searchId, {
        url: home.url,
        facts: home.facts,
        imageUrl: home.imageUrl,
        photoUrls: home.photoUrls ? [...home.photoUrls] : undefined,
      }),
      `home ${key}`,
    );
    ids[key] = saved.homeId;
    await getDb()
      .update(homes)
      .set({ createdAt: new Date(now - home.addedHoursAgo * hourMs) })
      .where(eq(homes.id, saved.homeId));
  }

  const votes: Array<[string, string, "yes" | "maybe" | "no", string | null]> = [
    [ids.dogwood, buyerId, "yes", "The barn could be Pat's shop. Porch faces west."],
    [ids.dogwood, partnerId, "yes", "Best layout we've seen. Kitchen needs work."],
    [ids.dogwood, realtorId, "maybe", "Sold comps on this road run lower. Ask about the well."],
    [ids.saddle, partnerId, "maybe", "The garage might be tight for the truck."],
    [ids.saddle, realtorId, "yes", "Priced right for Salisbury."],
    [ids.mill, buyerId, "no", "The lot is too small for a shop."],
    [ids.mill, partnerId, "maybe", null],
  ];
  for (const [homeId, voter, vote, note] of votes) {
    must(await setVote(voter, searchId, homeId, { vote, note }), "vote");
  }

  const thread: Array<[string, string, string, number]> = [
    [ids.dogwood, realtorId, "Listing agent says two showings this weekend. I can get you in Saturday at 10.", 26],
    [ids.dogwood, partnerId, "Saturday works. Can we see Saddle Creek the same morning?", 2],
    [ids.dogwood, buyerId, "Yes, let's do both. I'll bring the list of questions about the well.", 1.5],
    [ids.dogwood, familyId, "That porch is lovely. Send me pictures after.", 0.5],
    [ids.saddle, realtorId, "The listing doesn't say how many cars the garage holds. I'll ask.", 20],
    [ids.mill, partnerId, "The lot is small, but the kitchen is new.", 50],
    [ids.mill, realtorId, "It's pending already. The seller is taking backup offers.", 30],
  ];
  for (const [homeId, author, body, hoursAgo] of thread) {
    const added = must(await addComment(author, searchId, homeId, body), "comment");
    await getDb()
      .update(comments)
      .set({ createdAt: new Date(now - hoursAgo * hourMs) })
      .where(eq(comments.id, added.commentId));
  }

  const notes: Array<[string, string, string]> = [
    [ids.dogwood, buyerId, "We could go to $505,000 if the inspection is clean."],
    [ids.dogwood, partnerId, "Agreed. Let's hear what Rae finds out about the well first."],
    [ids.mill, buyerId, "Skip this one unless the lot next door is for sale too."],
  ];
  for (const [homeId, author, body] of notes) {
    must(await addHouseholdNote(author, searchId, homeId, body), "household note");
  }

  // Sending emails the realtor; keep that mail in memory instead of reaching Resend.
  setMailerForTests(new MemoryMailer());
  let offers: { sent: string; draft: string };
  try {
    const sent = must(
      await applyOfferAction(buyerId, searchId, ids.dogwood, "create", {
        offerPriceCents: 50_500_000,
        inspection: true,
        financing: true,
        appraisal: true,
        saleOfCurrentHome: false,
        note: "Ask about the well before we go higher.",
      }),
      "offer draft",
    );
    must(await applyOfferAction(buyerId, searchId, ids.dogwood, "send"), "offer send");
    const draft = must(
      await applyOfferAction(buyerId, searchId, ids.saddle, "create", {
        offerPriceCents: 47_500_000,
        inspection: true,
        financing: true,
        appraisal: false,
        saleOfCurrentHome: false,
        note: null,
      }),
      "offer draft",
    );
    if (!sent.offerIntentId || !draft.offerIntentId) throw new Error("offer id");
    offers = { sent: sent.offerIntentId, draft: draft.offerIntentId };
  } finally {
    setMailerForTests(null);
  }

  return {
    searchId,
    homes: ids,
    images: richImages,
    galleries: richGalleries,
    offers,
    users: { buyer: buyerId, partner: partnerId, family: familyId, realtor: realtorId },
    cookies: {
      buyer: await sessionCookie(buyerId),
      partner: await sessionCookie(partnerId),
      family: await sessionCookie(familyId),
      realtor: await sessionCookie(realtorId),
    },
  };
}
