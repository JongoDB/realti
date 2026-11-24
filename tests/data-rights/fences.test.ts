import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireMember, requireRenderMember, requirePlanAccess, requireDealAccess, requireDocumentAccess } from "../../lib/authz";
import { memberships, searches, plans, participants, steps, documentGrants, stepDocuments, invitations, homes, photos, photoUploads, criteria, votes } from "../../lib/db/schema";
import { commandFixture } from "../deals/command-fixtures";
import { resetApp } from "../helpers/db";
import { leaveSearch, getSearchName, listMembers, listPendingInvites, renameSearch } from "../../lib/members";
import { getHome, listHomes, saveHome } from "../../lib/homes/commands";
import { setVote, addComment, readListVotes, readCommentCounts, readHomeCollaboration } from "../../lib/homes/collaborate";
import { countHomes } from "../../lib/searches/counts";
import { readRenderPeople } from "../../lib/searches/people";
import { inviteMember, loadInvite, acceptInvite, revokeInvite } from "../../lib/invites";

async function fence(db: ReturnType<typeof import("../../lib/db/client").getDb>, searchId: string) {
  await db.execute(sql`update searches set deletion_request_id = ${crypto.randomUUID()}::uuid where id = ${searchId}`);
}

describe("docs/specs/data-rights.md", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  beforeEach(async () => {
    await resetApp();
    // The fence snapshot is additive and independent of a deletion request FK.
    const { getDb } = await import("../../lib/db/client");
    await getDb().execute(sql`alter table searches add column if not exists deletion_request_id uuid`);
  });

  it("fresh and render membership reads deny every legacy role with all deletion flags off, and undo restores access", async () => {
    const f = await commandFixture();
    delete process.env.TRUST_DELETION_ENABLED;
    delete process.env.TRUST_CLEANUP_ENABLED;
    expect((await requireRenderMember(f.people.buyer, f.search.id)).ok).toBe(true);
    await fence(f.db, f.search.id);
    for (const role of ["buyer", "partner", "family", "agent"]) {
      expect(await requireMember(f.people[role], f.search.id)).toEqual({ ok: false, code: "not_found" });
      expect(await requireRenderMember(f.people[role], f.search.id)).toEqual({ ok: false, code: "not_found" });
    }
    expect(await f.db.select().from(memberships).where(eq(memberships.searchId, f.search.id))).toHaveLength(4);
    await f.db.execute(sql`update searches set deletion_request_id = null where id = ${f.search.id}`);
    expect((await requireMember(f.people.partner, f.search.id)).ok).toBe(true);
  });

  it("fences direct readers, counts and actions without provisioning a Plan or allowing Leave", async () => {
    const f = await commandFixture();
    await addComment(f.people.buyer, f.search.id, f.home.id, "PRIVATE COMMENT");
    await fence(f.db, f.search.id);
    const denied = { ok: false, code: "not_found" };
    expect(await requirePlanAccess(f.people.buyer, f.search.id)).toEqual(denied);
    expect(await leaveSearch(f.people.partner, f.search.id)).toEqual(denied);
    expect(await renameSearch(f.people.buyer, f.search.id, "changed")).toEqual(denied);
    expect(await getHome(f.people.buyer, f.search.id, f.home.id)).toEqual(denied);
    expect(await listHomes(f.people.family, f.search.id)).toEqual(denied);
    expect(await setVote(f.people.partner, f.search.id, f.home.id, { vote: "yes" })).toEqual(denied);
    expect(await addComment(f.people.family, f.search.id, f.home.id, "no")).toEqual(denied);
    expect(await saveHome(f.people.buyer, f.search.id, { url: "https://www.zillow.com/homedetails/123_zpid/" })).toEqual(denied);
    expect(await getSearchName(f.search.id)).toBeNull();
    expect(await listMembers(f.search.id)).toEqual([]);
    expect(await listPendingInvites(f.search.id)).toEqual([]);
    expect(await countHomes(f.search.id)).toBe(0);
    expect(await readListVotes(f.search.id, [f.home.id], f.people.buyer)).toEqual(new Map());
    expect(await readCommentCounts([f.home.id])).toEqual(new Map());
    expect(await readHomeCollaboration({ searchId: f.search.id, homeId: f.home.id, actorUserId: f.people.buyer, role: "buyer" })).toEqual({ tally: { yes: 0, maybe: 0, no: 0, unvoted: 0 }, votes: [], myVote: null, comments: [] });
    expect((await readRenderPeople(f.search.id, [f.people.buyer])).people.size).toBe(0);
    expect(await f.db.select().from(plans).where(eq(plans.searchId, f.search.id))).toHaveLength(0);
    expect((await f.db.select().from(searches).where(eq(searches.id, f.search.id)))[0].name).toBe("Home");
  });

  it("fences pending invitations without revoking them, including public loading and acceptance", async () => {
    const f = await commandFixture();
    const sent = await inviteMember(f.people.buyer, f.search.id, "outsider@example.com", "family");
    expect(sent.ok).toBe(true);
    const { invitations } = await import("../../lib/db/schema");
    const before = await f.db.select().from(invitations);
    const { getMailTransport } = await import("../../lib/email/mailer");
    const { MemoryMailer } = await import("../../lib/email/memory-mailer");
    const mailer = getMailTransport();
    if (!(mailer instanceof MemoryMailer)) throw new Error("fixture mailer");
    const token = mailer.sent[0].text.match(/\/invite\/([a-f0-9]{64})/)![1];
    expect((await loadInvite(token)).state).toBe("open");
    await fence(f.db, f.search.id);
    expect(await inviteMember(f.people.buyer, f.search.id, "new@example.com", "family")).toEqual({ ok: false, code: "not_found" });
    expect(await f.db.select().from(invitations)).toEqual(before);
    expect(await loadInvite(token)).toEqual({ state: "invite_revoked" });
    expect(await acceptInvite(f.people.other, token)).toEqual({ ok: false, code: "invite_revoked" });
    expect(await revokeInvite(f.people.buyer, f.search.id, before[0].id)).toEqual({ ok: false, code: "not_found" });
    // Invalid capabilities continue to reveal nothing.
    expect(await loadInvite("a".repeat(64))).toEqual({ state: "invite_revoked" });
    expect((await acceptInvite(f.people.other, "a".repeat(64))).ok).toBe(false);
  });
});


describe("docs/specs/data-rights.md: transaction and CORE fences", () => {
  beforeEach(resetApp);
  afterEach(() => vi.restoreAllMocks());

  it.each(["rename", "leave", "home", "vote", "criterion", "brief", "offer"])("a fence committed after %s preflight denies the mutation", async kind => {
    const f = await commandFixture();
    const original = f.db.transaction.bind(f.db);
    vi.spyOn(f.db, "transaction").mockImplementationOnce(async (work, config) => {
      await fence(f.db, f.search.id);
      return original(work, config);
    });
    const denied = { ok: false, code: "not_found" };
    if (kind === "rename") expect(await renameSearch(f.people.buyer, f.search.id, "changed")).toEqual(denied);
    if (kind === "leave") expect(await leaveSearch(f.people.partner, f.search.id)).toEqual(denied);
    if (kind === "home") expect(await saveHome(f.people.buyer, f.search.id, { url: "https://example.com/another-home" })).toEqual(denied);
    if (kind === "vote") expect(await setVote(f.people.buyer, f.search.id, f.home.id, { vote: "yes" })).toEqual(denied);
    if (kind === "criterion") {
      const { createCriterion } = await import("../../lib/criteria/commands");
      expect(await createCriterion(f.people.buyer, f.search.id, { polarity: "must_have", field: "price", operator: "lte", value: { value: 100000 } })).toEqual(denied);
    }
    if (kind === "brief") {
      const { saveBrief } = await import("../../lib/brief/commands");
      expect(await saveBrief(f.people.buyer, f.search.id, {})).toEqual(denied);
    }
    if (kind === "offer") {
      const { applyOfferAction } = await import("../../lib/offers/transition");
      expect(await applyOfferAction(f.people.buyer, f.search.id, f.home.id, "create", { offerPriceCents: 100000, inspection: false, financing: false, appraisal: false, saleOfCurrentHome: false, contingencyOther: null, note: null })).toEqual(denied);
    }
    expect((await f.db.select().from(searches))[0].name).toBe("Home");
    expect((await f.db.select().from(memberships)).every(row => row.removedAt === null)).toBe(true);
    expect(await f.db.select().from(homes)).toHaveLength(1);
    expect(await f.db.select().from(votes)).toHaveLength(0);
    expect(await f.db.select().from(criteria)).toHaveLength(0);
  });

  it("suspension preserves even stale Participants, assignments, grants, shares and invitations during reads and repair", async () => {
    const f = await commandFixture();
    const { createDeal, enrollFromVerifiedInvite } = await import("../../lib/deals/commands");
    const { createStep } = await import("../../lib/steps/commands");
    const { createDocument, grantDocument, attachDocument } = await import("../../lib/documents/commands");
    const { reconcileSearchParticipants } = await import("../../lib/deals/context");
    const deal = await createDeal(f.people.buyer, f.search.id, { homeId: f.home.id, effectiveOn: "2026-11-01" });
    if (!deal.ok) throw new Error(deal.code);
    const enrolled = await enrollFromVerifiedInvite(f.people.inspector, f.search.id, { invitedByUserId: f.people.buyer, dealId: deal.dealId, role: "inspector" });
    if (!enrolled.ok) throw new Error(enrolled.code);
    const step = await createStep(f.people.buyer, f.search.id, { dealId: deal.dealId, title: "Private task", reason: "Private reason", domain: "general", ownerRole: "inspector", assignedUserId: f.people.inspector });
    const doc = await createDocument(f.people.buyer, f.search.id, { dealId: deal.dealId, type: "inspection_report", title: "Private document" });
    if (!step.ok || !doc.ok) throw new Error("fixture content");
    await grantDocument(f.people.buyer, f.search.id, doc.documentId, enrolled.participantId);
    await attachDocument(f.people.buyer, f.search.id, step.stepId, doc.documentId);
    await fence(f.db, f.search.id);
    // Make the epoch stale without ending membership or triggering legacy retirement.
    await f.db.update(participants).set({ legacyInviteEpoch: crypto.randomUUID() }).where(eq(participants.id, enrolled.participantId));
    const snapshot = async () => Promise.all([f.db.select().from(memberships), f.db.select().from(participants), f.db.select().from(steps), f.db.select().from(documentGrants), f.db.select().from(stepDocuments), f.db.select().from(invitations)]);
    const before = await snapshot();
    for (const role of ["buyer", "partner", "family", "agent", "inspector"]) {
      expect(await requireDealAccess(f.people[role], f.search.id, deal.dealId)).toEqual({ ok: false, code: "not_found" });
      expect(await requireDocumentAccess(f.people[role], f.search.id, doc.documentId, "read")).toEqual({ ok: false, code: "not_found" });
    }
    await reconcileSearchParticipants(f.search.id);
    expect(await snapshot()).toEqual(before);
  });


  it.each(["invitation", "offer"])("%s cannot reach the provider after suspension during mail reservation", async kind => {
    const f = await commandFixture();
    const { getMailTransport } = await import("../../lib/email/mailer");
    const transport = getMailTransport();
    const send = vi.spyOn(transport, "send");
    const { applyOfferAction } = await import("../../lib/offers/transition");
    if (kind === "offer") {
      expect(await applyOfferAction(f.people.buyer, f.search.id, f.home.id, "create", { offerPriceCents: 100000, inspection: false, financing: false, appraisal: false, saleOfCurrentHome: false, contingencyOther: null, note: null })).toMatchObject({ ok: true });
    }
    const original = f.db.transaction.bind(f.db);
    vi.spyOn(f.db, "transaction").mockImplementation(async (work, config) => {
      const result = await original(work, config);
      if (result && typeof result === "object" && "kind" in result && result.kind === kind) await fence(f.db, f.search.id);
      return result;
    });
    if (kind === "invitation") expect(await inviteMember(f.people.buyer, f.search.id, "new@example.com", "family")).toMatchObject({ ok: true, emailDelivered: false });
    else expect(await applyOfferAction(f.people.buyer, f.search.id, f.home.id, "send")).toMatchObject({ ok: true, emailDelivered: false });
    expect(send).not.toHaveBeenCalled();
    const { mailAttempts } = await import("../../lib/db/schema");
    expect(await f.db.select().from(mailAttempts)).toHaveLength(0);
  });

  it("private direct helpers expose neither brief nor criteria, offer or listing-photo candidates while suspended", async () => {
    const f = await commandFixture();
    const { readBrief } = await import("../../lib/brief/commands");
    const { readCriteria } = await import("../../lib/criteria/commands");
    const { readHomeOffers } = await import("../../lib/offers/read");
    const { homesMissingListingPhotos } = await import("../../lib/homes/listing-photos");
    const { readHomeFacts } = await import("../../lib/property-facts/read");
    const { readIntakeView } = await import("../../lib/plans/read");
    const { readPlanPreview } = await import("../../lib/plans/generation");
    const { readPlanHistory } = await import("../../lib/plans/history");
    await fence(f.db, f.search.id);
    expect(await readBrief(f.search.id)).toBeNull();
    expect(await readCriteria(f.search.id)).toEqual([]);
    expect(await readHomeOffers(f.home.id, f.search.id, "buyer")).toEqual({ offerIntent: null, offerHistory: [], openStatus: null });
    expect(await homesMissingListingPhotos(f.search.id)).toEqual([]);
    for (const result of [await readHomeFacts(f.people.buyer, f.search.id, f.home.id), await readIntakeView(f.people.buyer, f.search.id), await readPlanPreview(f.people.buyer, f.search.id), await readPlanHistory(f.people.buyer, f.search.id)]) expect(result).toEqual({ ok: false, code: "not_found" });
  });

  it("Census responses cannot commit home facts after suspension", async () => {
    const f = await commandFixture();
    const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
    const { fixtureFetch, publicAddress } = await import("../jurisdictions/fixtures");
    await f.db.update(homes).set(publicAddress).where(eq(homes.id, f.home.id));
    let release!: (response: Response) => void;
    const fetchImpl = vi.fn(() => new Promise<Response>(resolve => { release = resolve; }));
    const running = resolveHome(f.people.buyer, f.search.id, f.home.id, { fetchImpl });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledOnce());
    const before = await f.db.select().from(homes);
    await fence(f.db, f.search.id);
    release(await fixtureFetch()("https://unused.test"));
    expect((await running).status).toBe("raced");
    expect(await f.db.select().from(homes)).toEqual(before);
  });

  it("property-fact responses cannot commit after suspension and polls expose no cached facts", async () => {
    const f = await commandFixture();
    const { resolveHome } = await import("../../lib/jurisdictions/resolve-home");
    const { fixtureFetch, publicAddress } = await import("../jurisdictions/fixtures");
    const { ensureHomeFacts } = await import("../../lib/property-facts/resolve-home");
    const { readHomeFacts } = await import("../../lib/property-facts/read");
    const { nationalSources } = await import("../../lib/property-facts/sources");
    const { propertyFactSources } = await import("../../lib/db/schema");
    type SourceResult = import("../../lib/property-facts/model").SourceResult;
    await f.db.update(homes).set(publicAddress).where(eq(homes.id, f.home.id));
    await resolveHome(f.people.buyer, f.search.id, f.home.id, { fetchImpl: fixtureFetch() });
    let release!: (result: SourceResult) => void;
    const load = vi.fn(() => new Promise<SourceResult>(resolve => { release = resolve; }));
    const source = { ...nationalSources.find(source => source.id === "fema.nri")!, enabled: true, load };
    const running = ensureHomeFacts(f.people.buyer, f.search.id, f.home.id, { sources: [source] });
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    const before = await f.db.select().from(propertyFactSources);
    await fence(f.db, f.search.id);
    release({ status: "ready", facts: {} });
    await running;
    expect(await f.db.select().from(propertyFactSources)).toEqual(before);
    expect(await readHomeFacts(f.people.buyer, f.search.id, f.home.id)).toEqual({ ok: false, code: "not_found" });
  });

  it("photo downloads recheck suspension after Blob read and never cache private bytes", async () => {
    const f = await commandFixture();
    const auth = await import("../../lib/auth");
    vi.spyOn(auth, "getSession").mockResolvedValue({ user: { id: f.people.buyer } } as NonNullable<Awaited<ReturnType<typeof auth.getSession>>>);
    const { GET } = await import("../../app/api/photos/[photoId]/route");
    const { createMemoryBlobStore, setBlobStoreForTests } = await import("../../lib/photos/blob-store");
    const store = createMemoryBlobStore();
    setBlobStoreForTests(store);
    try {
      const [photo] = await f.db.insert(photos).values({ homeId: f.home.id, storageKey: `homes/${f.home.id}/${crypto.randomUUID()}`, contentType: "image/webp", byteSize: 1, position: 0, uploadedByUserId: f.people.buyer }).returning();
      await store.put(photo.storageKey, new Uint8Array([1]), "image/webp");
      const request = () => GET(new Request(`http://localhost/api/photos/${photo.id}`), { params: Promise.resolve({ photoId: photo.id }) });
      expect((await request()).headers.get("cache-control")).toBe("private, no-store");
      const read = store.read.bind(store);
      store.read = async key => { const result = await read(key); await fence(f.db, f.search.id); return result; };
      const response = await request();
      expect(response.status).toBe(404);
      expect(await response.text()).toBe("");
    } finally { setBlobStoreForTests(null); }
  });
  it("photo processing cannot publish after a fence and retains quarantine bookkeeping for erasure", async () => {
    const f = await commandFixture();
    const sharp = (await import("sharp")).default;
    const { preparePhoto, completePhoto } = await import("../../lib/photos/complete");
    const { createMemoryBlobStore, setBlobStoreForTests } = await import("../../lib/photos/blob-store");
    const store = createMemoryBlobStore();
    setBlobStoreForTests(store);
    try {
      const image = await sharp({ create: { width: 2, height: 2, channels: 3, background: "red" } }).png().toBuffer();
      const prepared = await preparePhoto(f.people.buyer, f.search.id, f.home.id, { contentType: "image/png", byteSize: image.length });
      if (!prepared.ok) throw new Error(prepared.code);
      await store.put(prepared.storageKey, image, "image/png");
      const put = store.put.bind(store);
      store.put = async (...args) => { await put(...args); await fence(f.db, f.search.id); };
      expect(await completePhoto(f.people.buyer, f.search.id, f.home.id, prepared.storageKey)).toEqual({ ok: false, code: "not_found" });
      expect(await f.db.select().from(photos)).toHaveLength(0);
      expect((await f.db.select().from(photoUploads))[0].completedAt).toBeNull();
      expect([...store.objects.keys()]).toEqual([prepared.storageKey]);
    } finally { setBlobStoreForTests(null); }
  });
});
