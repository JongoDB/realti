import { eq, sql } from "drizzle-orm";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST as photoToken } from "../../app/api/photos/token/route";
import { completePhotoAction } from "../../app/s/[searchId]/homes/actions";
import {
  castVoteAction,
  editHouseholdNoteAction,
  postCommentAction,
  postHouseholdNoteAction,
  removeCommentAction,
  removeHomeAction,
  removeHouseholdNoteAction,
  removePhotoAction,
  saveVoteNoteAction,
} from "../../app/s/[searchId]/homes/[homeId]/actions";
import { acknowledgeOfferRequestAction, saveOfferRequestAction } from "../../app/s/[searchId]/homes/[homeId]/offer-actions";
// The request card's Send, Withdraw, and Delete draft are the Offers screen's (OfferActions).
import { deleteDraftAction, sendOfferAction, withdrawOfferAction } from "../../app/s/[searchId]/offers/actions";
import { getDb } from "../../lib/db/client";
import { comments, memberships, offerIntents } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { addComment, addHouseholdNote, setVote } from "../../lib/homes/collaborate";
import { getHome, saveHome } from "../../lib/homes/commands";
import { applyOfferAction } from "../../lib/offers/transition";
import { createMemoryBlobStore, setBlobStoreForTests } from "../../lib/photos/blob-store";
import { completePhoto, preparePhoto } from "../../lib/photos/complete";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;
  let buyerId: string;
  let partnerId: string;
  let realtorId: string;
  let familyId: string;
  let searchId: string;
  let homeId: string;

  beforeEach(async () => {
    cache.revalidatePath.mockClear();
    ({ mailer } = await resetApp());
    const partner = await insertUser("partner@example.com");
    const realtor = await insertUser("realtor@example.com");
    const family = await insertUser("family@example.com");
    ({ userId: buyerId } = await signIn("buyer@example.com", mailer));
    partnerId = partner.id;
    realtorId = realtor.id;
    familyId = family.id;
    const created = await createSearch(buyerId, "Detail actions");
    if (!created.ok) throw new Error(created.code);
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
      { searchId, userId: familyId, role: "family" },
    ]);
    const saved = await saveHome(buyerId, searchId, { url: "https://example.com/listing/detail-actions" });
    if (!saved.ok) throw new Error(saved.code);
    homeId = saved.homeId;
  });

  async function detail(actor = buyerId) {
    const loaded = await getHome(actor, searchId, homeId);
    if (!loaded.ok) throw new Error(loaded.code);
    return loaded.home;
  }

  async function as(email: string) {
    await signIn(email, mailer);
  }

  function refreshed() {
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}/homes/${homeId}`);
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`);
  }

  describe("votes", () => {
    it("votes and clears from the detail page, keeping the note, and refreshes the page and list", async () => {
      expect(await setVote(buyerId, searchId, homeId, { vote: "maybe", note: "Porch faces west" })).toEqual({ ok: true });
      expect(await castVoteAction(searchId, homeId, "yes")).toEqual({ ok: true });
      expect((await detail()).myVote).toEqual({ vote: "yes", note: "Porch faces west" });
      refreshed();
      expect(await castVoteAction(searchId, homeId, null)).toEqual({ ok: true });
      expect((await detail()).myVote).toBeNull();
      // Undo after Clear vote puts the vote and its note back.
      expect(await castVoteAction(searchId, homeId, "yes", "Porch faces west")).toEqual({ ok: true });
      expect((await detail()).myVote).toEqual({ vote: "yes", note: "Porch faces west" });
      expect(await castVoteAction(searchId, homeId, "nope" as never)).toEqual({ ok: false, code: "validation" });
    });

    it("saves the vote note and returns a field error instead of redirecting", async () => {
      expect(
        await saveVoteNoteAction(null, form({ searchId, homeId, vote: "yes", note: "  Best layout yet  " })),
      ).toEqual({ ok: true });
      expect((await detail()).myVote).toEqual({ vote: "yes", note: "Best layout yet" });
      refreshed();
      expect(await saveVoteNoteAction(null, form({ searchId, homeId, vote: "yes", note: "x".repeat(501) }))).toEqual({
        ok: false,
        code: "validation",
        field: "note",
      });
      expect((await detail()).myVote?.note).toBe("Best layout yet");
      expect(await saveVoteNoteAction(null, form({ searchId, homeId, vote: "", note: "no vote" }))).toEqual({
        ok: false,
        code: "validation",
        field: "note",
      });
      expect(await saveVoteNoteAction(null, form({ searchId: "nope", homeId, vote: "yes", note: "" }))).toEqual({
        ok: false,
        code: "not_found",
      });
    });
  });

  describe("comments and household notes", () => {
    it("posts a comment, and keeps the field's error for a blank or rate-limited one", async () => {
      expect(await postCommentAction(null, form({ searchId, homeId, body: "Saturday at 10?" }))).toEqual({ ok: true });
      expect((await detail()).comments.map((comment) => comment.body)).toEqual(["Saturday at 10?"]);
      refreshed();
      expect(await postCommentAction(null, form({ searchId, homeId, body: "   " }))).toEqual({
        ok: false,
        code: "validation",
        field: "body",
      });
      for (let index = 0; index < 29; index += 1) {
        expect((await addComment(buyerId, searchId, homeId, `c${index}`)).ok).toBe(true);
      }
      expect(await postCommentAction(null, form({ searchId, homeId, body: "One more" }))).toEqual({
        ok: false,
        code: "comment_rate",
        field: "body",
      });
    });

    it("posts, edits, and deletes household notes for the household only", async () => {
      expect(await postHouseholdNoteAction(null, form({ searchId, homeId, body: "We could go to $505k" }))).toEqual({
        ok: true,
      });
      const [note] = (await detail()).householdNotes ?? [];
      if (!note) throw new Error("note");
      expect(
        await editHouseholdNoteAction(null, form({ searchId, homeId, noteId: note.id, body: "We could go to $500k" })),
      ).toEqual({ ok: true });
      expect((await detail()).householdNotes?.[0]?.body).toBe("We could go to $500k");
      expect(await editHouseholdNoteAction(null, form({ searchId, homeId, noteId: note.id, body: " " }))).toEqual({
        ok: false,
        code: "validation",
        field: "body",
      });

      await as("partner@example.com");
      expect(
        await editHouseholdNoteAction(null, form({ searchId, homeId, noteId: note.id, body: "partner rewrite" })),
      ).toEqual({ ok: false, code: "forbidden" });
      expect(await removeHouseholdNoteAction(searchId, homeId, note.id)).toEqual({ ok: false, code: "forbidden" });

      for (const email of ["realtor@example.com", "family@example.com"]) {
        await as(email);
        expect(await postHouseholdNoteAction(null, form({ searchId, homeId, body: "planted" }))).toEqual({
          ok: false,
          code: "not_found",
        });
        expect(await removeHouseholdNoteAction(searchId, homeId, note.id)).toEqual({ ok: false, code: "not_found" });
      }

      await as("buyer@example.com");
      expect(await removeHouseholdNoteAction(searchId, homeId, note.id)).toEqual({ ok: true });
      expect((await detail()).householdNotes).toEqual([]);
    });

    it("lets the author or buyer delete a comment", async () => {
      const posted = await addComment(partnerId, searchId, homeId, "partner question");
      if (!posted.ok) throw new Error(posted.code);
      await as("realtor@example.com");
      expect(await removeCommentAction(searchId, homeId, posted.commentId)).toEqual({ ok: false, code: "forbidden" });
      await as("buyer@example.com");
      expect(await removeCommentAction(searchId, homeId, posted.commentId)).toEqual({ ok: true });
      const [row] = await getDb().select().from(comments).where(eq(comments.id, posted.commentId));
      expect(row?.deletedAt).toBeInstanceOf(Date);
      expect(await removeCommentAction(searchId, homeId, "not-a-uuid")).toEqual({ ok: false, code: "not_found" });
    });
  });

  describe("remove home", () => {
    it("removes a home for the household and keeps one with a sent request", async () => {
      await as("realtor@example.com");
      expect(await removeHomeAction(searchId, homeId)).toEqual({ ok: false, code: "forbidden" });
      await as("family@example.com");
      expect(await removeHomeAction(searchId, homeId)).toEqual({ ok: false, code: "forbidden" });

      await as("buyer@example.com");
      expect((await applyOfferAction(buyerId, searchId, homeId, "create", { offerPriceCents: 100 })).ok).toBe(true);
      expect((await applyOfferAction(buyerId, searchId, homeId, "send")).ok).toBe(true);
      expect(await removeHomeAction(searchId, homeId)).toEqual({ ok: false, code: "offer_history_exists" });

      const other = await saveHome(buyerId, searchId, { url: "https://example.com/listing/remove-me" });
      if (!other.ok) throw new Error(other.code);
      await as("partner@example.com");
      expect(await removeHomeAction(searchId, other.homeId)).toEqual({ ok: true });
      expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`);
      expect(await getHome(buyerId, searchId, other.homeId)).toEqual({ ok: false, code: "not_found" });
    });
  });

  describe("photos", () => {
    async function pngBytes() {
      return sharp({ create: { width: 2, height: 2, channels: 3, background: { r: 200, g: 10, b: 10 } } })
        .png()
        .toBuffer();
    }

    // The upload flow without the network: the token route, then the bytes into the in-memory
    // blob store where the browser's Blob upload would put them, then completePhotoAction.
    it("adds a photo through the token route and completePhotoAction, then deletes it", async () => {
      const store = createMemoryBlobStore();
      setBlobStoreForTests(store);
      const png = await pngBytes();
      const token = await photoToken(
        new Request("http://localhost:3000/api/photos/token", {
          method: "POST",
          headers: { origin: "http://localhost:3000", "content-type": "application/json" },
          body: JSON.stringify({ searchId, homeId, contentType: "image/png", byteSize: png.byteLength }),
        }),
      );
      expect(token.status).toBe(200);
      const issued = (await token.json()) as { ok: boolean; storageKey: string };
      await store.put(issued.storageKey, png, "image/png");
      const completed = await completePhotoAction(searchId, homeId, issued.storageKey);
      expect(completed.ok).toBe(true);
      if (!completed.ok) return;
      const [photo] = (await detail()).photos;
      expect(photo).toMatchObject({ id: completed.photoId, canDelete: true });

      await as("realtor@example.com");
      expect(await removePhotoAction(searchId, homeId, completed.photoId)).toEqual({ ok: false, code: "forbidden" });
      await as("buyer@example.com");
      expect(await removePhotoAction(searchId, homeId, completed.photoId)).toEqual({ ok: true });
      refreshed();
      expect((await detail()).photos).toEqual([]);
    });

    it("lets a partner delete only the photo they uploaded", async () => {
      const store = createMemoryBlobStore();
      setBlobStoreForTests(store);
      const png = await pngBytes();
      const prepared = await preparePhoto(buyerId, searchId, homeId, { contentType: "image/png", byteSize: png.byteLength });
      if (!prepared.ok) throw new Error(prepared.code);
      await store.put(prepared.storageKey, png, "image/png");
      const done = await completePhoto(buyerId, searchId, homeId, prepared.storageKey);
      if (!done.ok) throw new Error(done.code);
      await as("partner@example.com");
      expect(await removePhotoAction(searchId, homeId, done.photoId)).toEqual({ ok: false, code: "forbidden" });
    });
  });

  describe("offer requests", () => {
    const terms = {
      offerPrice: "505,000",
      inspection: "on",
      financing: "on",
      contingencyOther: "Well test",
      note: "Ask about the well",
    };

    it("saves a draft, keeps a bad price as a field error, then sends it", async () => {
      expect(await saveOfferRequestAction(null, form({ searchId, homeId, ...terms, offerPrice: "10.999", intent: "save" }))).toEqual({
        ok: false,
        code: "validation",
        field: "offerPrice",
      });
      expect(await getDb().select().from(offerIntents)).toHaveLength(0);

      expect(await saveOfferRequestAction(null, form({ searchId, homeId, ...terms, intent: "save" }))).toEqual({
        ok: true,
        status: "draft",
        emailDelivered: true,
      });
      expect((await detail()).offerIntent).toMatchObject({
        status: "draft",
        offerPriceCents: 50_500_000,
        inspection: true,
        financing: true,
        appraisal: false,
        saleOfCurrentHome: false,
        contingencyOther: "Well test",
        note: "Ask about the well",
      });
      refreshed();
      expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}/offers`);

      // The draft exists, so saving again updates it, and Send saves then sends.
      const sent = await saveOfferRequestAction(
        null,
        form({ searchId, homeId, ...terms, offerPrice: "500000", intent: "send" }),
      );
      expect(sent).toEqual({ ok: true, status: "sent", emailDelivered: true });
      expect((await detail()).offerIntent).toMatchObject({ status: "sent", offerPriceCents: 50_000_000 });
      expect(mailer.sent.at(-1)?.to).toBe("realtor@example.com");
    });

    it("sends a saved draft, reports a failed email, and withdraws", async () => {
      expect((await saveOfferRequestAction(null, form({ searchId, homeId, ...terms, intent: "save" })))?.ok).toBe(true);
      mailer.failNext = true;
      expect(await sendOfferAction(searchId, homeId)).toEqual({ ok: true, emailDelivered: false });
      expect(await sendOfferAction(searchId, homeId)).toEqual({ ok: false, code: "illegal_transition" });
      expect(await withdrawOfferAction(searchId, homeId)).toEqual({ ok: true, emailDelivered: true });
      // Every page in the search reads the request, so the whole search refreshes.
      expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`, "layout");
      expect((await detail()).offerIntent).toBeNull();
    });

    it("deletes a draft and keeps every other role out", async () => {
      expect((await saveOfferRequestAction(null, form({ searchId, homeId, ...terms, intent: "save" })))?.ok).toBe(true);
      await as("partner@example.com");
      expect(await saveOfferRequestAction(null, form({ searchId, homeId, ...terms, intent: "save" }))).toEqual({
        ok: false,
        code: "forbidden",
      });
      expect(await deleteDraftAction(searchId, homeId)).toEqual({ ok: false, code: "forbidden" });
      await as("realtor@example.com");
      // A realtor doesn't learn that a draft exists.
      expect(await sendOfferAction(searchId, homeId)).toEqual({ ok: false, code: "not_found" });
      await as("buyer@example.com");
      expect(await deleteDraftAction(searchId, homeId)).toEqual({ ok: true });
      expect(await getDb().select().from(offerIntents)).toHaveLength(0);
    });

    it("lets the realtor acknowledge a sent request with a note", async () => {
      expect((await saveOfferRequestAction(null, form({ searchId, homeId, ...terms, intent: "send" })))?.ok).toBe(true);
      await as("realtor@example.com");
      expect(
        await acknowledgeOfferRequestAction(null, form({ searchId, homeId, ackNote: "I'll call the listing agent." })),
      ).toEqual({ ok: true, status: "acknowledged", emailDelivered: true });
      expect((await detail(realtorId)).offerIntent).toMatchObject({
        status: "acknowledged",
        ackNote: "I'll call the listing agent.",
      });
      await as("buyer@example.com");
      expect(await acknowledgeOfferRequestAction(null, form({ searchId, homeId, ackNote: "" }))).toEqual({
        ok: false,
        code: "forbidden",
      });
      const [count] = await getDb().select({ n: sql<number>`count(*)::int` }).from(offerIntents);
      expect(Number(count?.n)).toBe(1);
      expect(await addHouseholdNote(buyerId, searchId, homeId, "private")).toMatchObject({ ok: true });
    });
  });
});
