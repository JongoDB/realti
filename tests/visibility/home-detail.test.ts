import { eq, sql } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import { clearVoteLabel } from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { getDb } from "../../lib/db/client";
import { comments, householdNotes, memberships, votes } from "../../lib/db/schema";
import { acceptInvite, inviteMember } from "../../lib/invites";
import {
  addComment,
  addHouseholdNote,
  clearVote,
  deleteComment,
  deleteHouseholdNote,
  setVote,
  updateHouseholdNote,
} from "../../lib/homes/collaborate";
import { getHome, saveHome } from "../../lib/homes/commands";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { removeMember, setDisplayName } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { buttonNames, elements, textContent } from "../helpers/html";
import { signIn } from "../helpers/session";

function inviteToken(text: string) {
  const match = text.match(/\/invite\/([0-9a-f]{64})/i);
  if (!match?.[1]) throw new Error("invite token missing");
  return match[1].toLowerCase();
}

describe("docs/specs/shared-search.md", () => {
  let buyerId: string;
  let partnerId: string;
  let realtorId: string;
  let searchId: string;
  let homeId: string;
  let mailer: MemoryMailer;

  beforeEach(async () => {
    const reset = await resetApp();
    mailer = reset.mailer;
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const realtor = await insertUser("realtor@example.com");
    const created = await createSearch(buyer.id, "Client search");
    expect(created.ok).toBe(true);
    if (!created.ok) throw new Error("search");
    buyerId = buyer.id;
    partnerId = partner.id;
    realtorId = realtor.id;
    searchId = created.searchId;
    await getDb().insert(memberships).values([
      { searchId, userId: partnerId, role: "partner" },
      { searchId, userId: realtorId, role: "realtor" },
    ]);
    await setDisplayName(buyerId, "Bea");
    await setDisplayName(partnerId, "Pat");
    await setDisplayName(realtorId, "Rae");
    const saved = await saveHome(buyerId, searchId, { url: "https://example.com/listing/vote-home" });
    expect(saved.ok).toBe(true);
    if (!saved.ok) throw new Error("save");
    homeId = saved.homeId;
  });

  async function detail(actorUserId: string) {
    const loaded = await getHome(actorUserId, searchId, homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) throw new Error("home");
    return loaded.home;
  }

  async function renderDetail() {
    return renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId, homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
  }

  // The household verdict card (docs/specs/ui-overhaul.md § Home detail), as text.
  async function verdict() {
    const html = await renderDetail();
    const card = elements(html, "section").find((section) => section.text.startsWith(detailCopy.verdictTitle));
    if (!card) throw new Error("no verdict card");
    return card.text;
  }

  function count(text: string, part: string) {
    return text.split(part).length - 1;
  }

  function pressed(html: string) {
    return elements(html, "button")
      .filter((button) => button.attrs["aria-pressed"] === "true")
      .map((button) => button.name);
  }

  it("omits household notes from the realtor and shares vote notes", async () => {
    const body = "household-secret-note-9f3a";
    const voteNote = "vote-note-visible-7c2e";
    const added = await addHouseholdNote(buyerId, searchId, homeId, body);
    expect(added.ok).toBe(true);
    if (!added.ok) throw new Error("note");
    expect(await setVote(buyerId, searchId, homeId, { vote: "yes", note: `  ${voteNote}  ` })).toMatchObject({
      ok: true,
    });
    expect(await setVote(buyerId, searchId, homeId, { vote: "yes", note: "   " })).toMatchObject({ ok: true });
    expect(await setVote(buyerId, searchId, homeId, { vote: "yes", note: voteNote })).toMatchObject({ ok: true });

    const buyer = await detail(buyerId);
    const partner = await detail(partnerId);
    const realtor = await detail(realtorId);
    expect(buyer.householdNotes?.map((note) => note.body)).toEqual([body]);
    expect(partner.householdNotes?.map((note) => note.body)).toEqual([body]);
    expect(buyer.householdNotes?.[0]).toMatchObject({
      authorDisplayName: "Bea",
      authorRole: "buyer",
      formerMember: false,
      canEdit: true,
      canDelete: true,
    });
    expect(partner.householdNotes?.[0]).toMatchObject({ canEdit: false, canDelete: false });
    expect(Object.hasOwn(realtor, "householdNotes")).toBe(false);
    expect(JSON.stringify(realtor)).not.toContain(body);
    expect(realtor.votes).toEqual([
      expect.objectContaining({
        userId: buyerId,
        displayName: "Bea",
        role: "buyer",
        formerMember: false,
        vote: "yes",
        note: voteNote,
      }),
    ]);
    expect(realtor.myVote).toBeNull();
    expect(buyer.myVote).toEqual({ vote: "yes", note: voteNote });
    expect(JSON.stringify(realtor)).toContain(voteNote);
    expect(buyer.can).toMatchObject({
      vote: true,
      comment: true,
      addHouseholdNote: true,
      createOffer: true,
      editOffer: false,
      deleteOffer: false,
      sendOffer: false,
      withdrawOffer: false,
      acknowledgeOffer: false,
    });
    expect(partner.can).toMatchObject({ vote: true, comment: true, addHouseholdNote: true, createOffer: false });
    expect(realtor.can).toMatchObject({ vote: true, comment: true, addHouseholdNote: false, createOffer: false });

    const noteId = added.noteId;
    expect(await updateHouseholdNote(partnerId, searchId, homeId, noteId, "partner rewrite")).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await updateHouseholdNote(realtorId, searchId, homeId, noteId, "realtor rewrite")).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await addHouseholdNote(realtorId, searchId, homeId, "realtor planted")).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await deleteHouseholdNote(realtorId, searchId, homeId, noteId)).toEqual({
      ok: false,
      code: "not_found",
    });
    expect((await detail(buyerId)).householdNotes?.map((note) => note.body)).toEqual([body]);
    expect(JSON.stringify(await detail(realtorId))).not.toContain("realtor planted");

    const stranger = await insertUser("stranger@example.com");
    expect(await getHome(stranger.id, searchId, homeId)).toEqual({ ok: false, code: "not_found" });
    expect(await getHome(null, searchId, homeId)).toEqual({ ok: false, code: "unauthenticated" });
    expect(await setVote(stranger.id, searchId, homeId, { vote: "no", note: null })).toEqual({
      ok: false,
      code: "not_found",
    });
    const other = await insertUser("other-buyer@example.com");
    const otherSearch = await createSearch(other.id, "Other");
    expect(otherSearch.ok).toBe(true);
    if (!otherSearch.ok) throw new Error("other");
    expect(await getHome(other.id, otherSearch.searchId, homeId)).toEqual({ ok: false, code: "not_found" });

    expect(await setVote(buyerId, searchId, homeId, { vote: "yes", note: "x".repeat(501) })).toEqual({
      ok: false,
      code: "validation",
    });
    expect(await addHouseholdNote(partnerId, searchId, homeId, "   ")).toEqual({ ok: false, code: "validation" });
    expect(await addHouseholdNote(buyerId, searchId, homeId, "y".repeat(2001))).toEqual({
      ok: false,
      code: "validation",
    });
  });

  // docs/specs/ui-overhaul.md replaces the "Yes 1 · Maybe 1 · No 0" line with the verdict card's
  // tally and a "Not voted yet" row for each member who hasn't voted.
  it("counts every vote, formats unvoted text, and keeps a removed member's vote", async () => {
    await signIn("buyer@example.com", mailer);
    const none = await verdict();
    expect(none).toContain(`${detailCopy.verdictTitle} No votes yet`);
    expect(count(none, detailCopy.notVoted)).toBe(3);
    expect(pressed(await renderDetail())).toEqual([]);

    expect(await setVote(buyerId, searchId, homeId, { vote: "yes", note: null })).toMatchObject({ ok: true });
    expect(await setVote(partnerId, searchId, homeId, { vote: "maybe", note: "near the park" })).toMatchObject({
      ok: true,
    });
    const two = await verdict();
    expect(two).toContain(`${detailCopy.verdictTitle} 1 yes, 1 maybe`);
    expect(two).toContain("Bea (you) Yes");
    expect(two).toContain("Pat partner Maybe near the park");
    expect(count(two, detailCopy.notVoted)).toBe(1);
    expect(two).toContain(`Rae buyer's agent ${detailCopy.notVoted}`);

    expect(await setVote(realtorId, searchId, homeId, { vote: "no", note: null })).toMatchObject({ ok: true });
    const allVoted = await verdict();
    expect(allVoted).toContain(`${detailCopy.verdictTitle} 1 yes, 1 maybe, 1 no`);
    expect(allVoted).not.toContain(detailCopy.notVoted);
    expect((await detail(buyerId)).tally).toEqual({ yes: 1, maybe: 1, no: 1, unvoted: 0 });

    expect(await removeMember(buyerId, searchId, partnerId)).toMatchObject({ ok: true });
    const afterRemoval = await detail(buyerId);
    expect(afterRemoval.tally).toEqual({ yes: 1, maybe: 1, no: 1, unvoted: 0 });
    expect(afterRemoval.votes.find((vote) => vote.userId === partnerId)).toMatchObject({
      displayName: "Pat",
      role: "partner",
      formerMember: true,
      vote: "maybe",
      note: "near the park",
    });
    const removed = await verdict();
    expect(removed).toContain("Pat Former member Maybe near the park");
    expect(removed).toContain(`${detailCopy.verdictTitle} 1 yes, 1 maybe, 1 no`);
    expect(removed).not.toContain(detailCopy.notVoted);
    expect((await detail(realtorId)).votes.find((vote) => vote.userId === partnerId)?.note).toBe("near the park");
  });

  it("snapshots author roles and drops formerMember after a re-invite", async () => {
    const body = "note-before-reinvite-c31e";
    const commentBody = "comment-before-reinvite-aa10";
    const noted = await addHouseholdNote(partnerId, searchId, homeId, body);
    expect(noted.ok).toBe(true);
    if (!noted.ok) throw new Error("note");
    const commented = await addComment(partnerId, searchId, homeId, commentBody);
    expect(commented.ok).toBe(true);
    if (!commented.ok) throw new Error("comment");
    expect(await setVote(partnerId, searchId, homeId, { vote: "yes", note: "snap" })).toMatchObject({ ok: true });
    const laterNote = await addHouseholdNote(buyerId, searchId, homeId, "buyer note later");
    expect(laterNote.ok).toBe(true);
    if (!laterNote.ok) throw new Error("later");
    await getDb()
      .update(householdNotes)
      .set({ createdAt: new Date("2020-01-01T00:00:00Z") })
      .where(eq(householdNotes.id, noted.noteId));
    await getDb()
      .update(householdNotes)
      .set({ createdAt: new Date("2021-01-01T00:00:00Z") })
      .where(eq(householdNotes.id, laterNote.noteId));

    expect(await removeMember(buyerId, searchId, partnerId)).toMatchObject({ ok: true });
    const removed = await detail(buyerId);
    expect(removed.householdNotes?.map((note) => note.id)).toEqual([noted.noteId, laterNote.noteId]);
    expect(removed.householdNotes?.[0]).toMatchObject({
      authorRole: "partner",
      formerMember: true,
      authorDisplayName: "Pat",
    });
    expect(removed.comments[0]).toMatchObject({
      authorRole: "partner",
      formerMember: true,
      body: commentBody,
      canDelete: true,
    });
    expect(removed.votes.find((vote) => vote.userId === partnerId)?.formerMember).toBe(true);
    await signIn("buyer@example.com", mailer);
    expect(textContent(await renderDetail())).toContain("Pat Former member");

    const invited = await inviteMember(buyerId, searchId, "partner@example.com", "realtor");
    expect(invited.ok).toBe(true);
    if (!invited.ok) throw new Error("invite");
    const message = [...mailer.sent].reverse().find((item) => item.to === "partner@example.com");
    if (!message) throw new Error("invite mail missing");
    expect(await acceptInvite(partnerId, inviteToken(message.text))).toMatchObject({ ok: true });
    const [membership] = await getDb()
      .select()
      .from(memberships)
      .where(eq(memberships.userId, partnerId));
    expect(membership?.role).toBe("realtor");
    expect(membership?.removedAt).toBeNull();

    const restored = await detail(buyerId);
    expect(restored.householdNotes?.[0]).toMatchObject({
      authorRole: "partner",
      formerMember: false,
      body,
    });
    expect(restored.comments[0]).toMatchObject({ authorRole: "partner", formerMember: false });
    expect(restored.votes.find((vote) => vote.userId === partnerId)).toMatchObject({
      role: "partner",
      formerMember: false,
    });
    expect(await renderDetail()).not.toContain("Former member");
    const realtorAgain = await detail(partnerId);
    expect(Object.hasOwn(realtorAgain, "householdNotes")).toBe(false);
    expect(JSON.stringify(realtorAgain)).not.toContain(body);

    expect(await setVote(partnerId, searchId, homeId, { vote: "no", note: "updated after reinvite" })).toMatchObject({
      ok: true,
    });
    const refreshed = await detail(buyerId);
    expect(refreshed.votes.find((vote) => vote.userId === partnerId)).toMatchObject({
      role: "realtor",
      vote: "no",
      note: "updated after reinvite",
      formerMember: false,
    });
    expect(refreshed.householdNotes?.[0]?.authorRole).toBe("partner");
    expect(refreshed.comments[0]?.authorRole).toBe("partner");
    const [noteRow] = await getDb().select().from(householdNotes).where(eq(householdNotes.id, noted.noteId));
    expect(noteRow?.authorRole).toBe("partner");
  });

  it("lets the author or buyer delete, and caps comments per user per search", async () => {
    const buyerNote = await addHouseholdNote(buyerId, searchId, homeId, "buyer private");
    const partnerNote = await addHouseholdNote(partnerId, searchId, homeId, "partner private");
    expect(buyerNote.ok && partnerNote.ok).toBe(true);
    if (!buyerNote.ok || !partnerNote.ok) throw new Error("notes");
    expect(await updateHouseholdNote(buyerId, searchId, homeId, buyerNote.noteId, "buyer edited")).toMatchObject({
      ok: true,
    });
    expect((await detail(partnerId)).householdNotes?.find((note) => note.id === buyerNote.noteId)?.body).toBe(
      "buyer edited",
    );
    expect((await detail(buyerId)).householdNotes?.find((note) => note.id === buyerNote.noteId)?.authorRole).toBe(
      "buyer",
    );
    expect(await deleteHouseholdNote(partnerId, searchId, homeId, buyerNote.noteId)).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await deleteHouseholdNote(partnerId, searchId, homeId, partnerNote.noteId)).toMatchObject({ ok: true });
    expect(await deleteHouseholdNote(buyerId, searchId, homeId, buyerNote.noteId)).toMatchObject({ ok: true });
    expect((await detail(buyerId)).householdNotes).toEqual([]);

    const buyerComment = await addComment(buyerId, searchId, homeId, "ask the realtor");
    const partnerComment = await addComment(partnerId, searchId, homeId, "partner question");
    expect(buyerComment.ok && partnerComment.ok).toBe(true);
    if (!buyerComment.ok || !partnerComment.ok) throw new Error("comments");
    await getDb().update(comments).set({ createdAt: new Date("2020-01-02T00:00:00Z") }).where(eq(comments.id, buyerComment.commentId));
    await getDb()
      .update(comments)
      .set({ createdAt: new Date("2020-01-03T00:00:00Z") })
      .where(eq(comments.id, partnerComment.commentId));
    expect((await detail(realtorId)).comments.map((comment) => comment.body)).toEqual([
      "ask the realtor",
      "partner question",
    ]);
    expect((await detail(partnerId)).comments.find((comment) => comment.id === buyerComment.commentId)?.canDelete).toBe(
      false,
    );
    expect((await detail(buyerId)).comments.find((comment) => comment.id === partnerComment.commentId)?.canDelete).toBe(
      true,
    );
    expect(await deleteComment(partnerId, searchId, homeId, buyerComment.commentId)).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await deleteComment(realtorId, searchId, homeId, partnerComment.commentId)).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await deleteComment(partnerId, searchId, homeId, partnerComment.commentId)).toMatchObject({ ok: true });
    expect((await detail(buyerId)).comments.map((comment) => comment.id)).toEqual([buyerComment.commentId]);
    const [soft] = await getDb().select().from(comments).where(eq(comments.id, partnerComment.commentId));
    expect(soft?.deletedAt).toBeInstanceOf(Date);
    expect(await deleteComment(buyerId, searchId, homeId, buyerComment.commentId)).toMatchObject({ ok: true });

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    const secret = "vote-note-must-not-log-44b1";
    try {
      expect(await setVote(realtorId, searchId, homeId, { vote: "maybe", note: secret })).toMatchObject({ ok: true });
      expect(await setVote(realtorId, searchId, homeId, { vote: "maybe", note: "kept" })).toMatchObject({ ok: true });
      const [row] = await getDb().select().from(votes).where(eq(votes.userId, realtorId));
      expect(row?.vote).toBe("maybe");
      expect(row?.note).toBe("kept");
      expect(await clearVote(realtorId, searchId, homeId)).toMatchObject({ ok: true });
      expect((await detail(realtorId)).myVote).toBeNull();
      expect((await detail(realtorId)).votes).toEqual([]);
      expect(await getDb().select().from(votes).where(eq(votes.userId, realtorId))).toEqual([]);
      const text = logs.join("\n");
      expect(text).toContain("vote.upserted");
      expect(text).not.toContain(secret);
      expect(text).not.toContain("kept");
    } finally {
      spy.mockRestore();
    }

    await getDb().delete(comments).where(eq(comments.authorUserId, buyerId));
    for (let index = 0; index < 30; index += 1) {
      const created = await addComment(buyerId, searchId, homeId, `c${index}`);
      expect(created.ok, JSON.stringify(created)).toBe(true);
      if (!created.ok) throw new Error("comment");
      if (index === 0) expect(await deleteComment(buyerId, searchId, homeId, created.commentId)).toMatchObject({ ok: true });
    }
    expect(await addComment(buyerId, searchId, homeId, "over the cap")).toEqual({ ok: false, code: "comment_rate" });
    const [counted] = await getDb()
      .select({ n: sql<number>`count(*)::int` })
      .from(comments)
      .where(eq(comments.authorUserId, buyerId));
    expect(Number(counted?.n)).toBe(30);
    expect((await detail(partnerId)).comments.map((comment) => comment.body)).not.toContain("over the cap");

    expect(await setVote(buyerId, searchId, homeId, { vote: "yes", note: "shown on the bar" })).toMatchObject({
      ok: true,
    });
    // The vote note and Clear vote sit in a sheet behind the vote bar's note button, which shows
    // only once the viewer has voted. Everyone reads the note in the verdict card.
    await signIn("buyer@example.com", mailer);
    const html = await renderDetail();
    expect(textContent(html)).toContain("Bea (you) Yes shown on the bar");
    expect(pressed(html)).toEqual(["Yes", "Yes"]);
    expect(buttonNames(html)).toEqual(expect.arrayContaining([detailCopy.editVoteNote, detailCopy.editYourVoteNote]));
    expect(textContent(html)).toContain(detailCopy.notesHelper("Rae"));
    await signIn("realtor@example.com", mailer);
    const realtorHtml = await renderDetail();
    expect(textContent(realtorHtml)).not.toContain(detailCopy.notesHelper("Rae"));
    expect(realtorHtml).not.toContain("Household notes");
    expect(buttonNames(realtorHtml)).not.toContain(detailCopy.editVoteNote);
    expect(realtorHtml).not.toContain(clearVoteLabel);
    expect(realtorHtml).not.toContain("buyer private");
    expect(realtorHtml).not.toContain("partner private");
    expect(textContent(realtorHtml)).toContain("Bea buyer Yes shown on the bar");
  });
});
