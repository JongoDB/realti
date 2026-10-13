import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomePage from "../../app/page";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import { InviteForm } from "../../app/s/[searchId]/members/invite-sheet";
import MembersPage from "../../app/s/[searchId]/members/page";
import OffersPage from "../../app/s/[searchId]/offers/page";
import SearchPage from "../../app/s/[searchId]/page";
import { saveBrief } from "../../lib/brief/commands";
import { removeHomeLabel, sendToRealtorLabel, waitingOnRealtorLabel } from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { getDb } from "../../lib/db/client";
import { memberships } from "../../lib/db/schema";
import { addComment, addHouseholdNote, setVote } from "../../lib/homes/collaborate";
import { deleteHome, getHome, listHomes, saveHome, updateHome } from "../../lib/homes/commands";
import { acceptInvite, inviteMember } from "../../lib/invites";
import { removeMember } from "../../lib/members";
import { getOfferIntent, listSearchOffers } from "../../lib/offers/read";
import { formatMoney } from "../../lib/money";
import { applyOfferAction } from "../../lib/offers/transition";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { textContent } from "../helpers/html";
import { signIn } from "../helpers/session";

const householdBody = "HOUSEHOLD-SECRET-NOTE-family";
const offerNote = "OFFER-NOTE-HIDDEN-FROM-FAMILY";
const voteNote = "VOTE-NOTE-VISIBLE-family";
const commentBody = "COMMENT-VISIBLE-family";
const offerPriceCents = 42_424_242;

function inviteToken(text: string) {
  const match = text.match(/\/invite\/([0-9a-f]{64})/i);
  if (!match?.[1]) throw new Error("invite token missing");
  return match[1].toLowerCase();
}

describe("docs/specs/family-role.md", () => {
  beforeEach(async () => {
    await resetApp();
  });

  it("invites a family member, caps the role at 12, and keeps offer mail away from them", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const realtor = await insertUser("realtor@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await getDb().insert(memberships).values([
      { searchId: created.searchId, userId: partner.id, role: "partner" },
      { searchId: created.searchId, userId: realtor.id, role: "realtor" },
    ]);

    const invited = await inviteMember(buyer.id, created.searchId, "Kin@Example.com", "family");
    expect(invited).toMatchObject({ ok: true, emailDelivered: true });
    const message = mailer.sent.find((item) => item.to === "kin@example.com");
    expect(message?.text).toContain("Family/friend");
    expect(message?.text).toContain("Oak Street");
    expect(message?.text).toContain("14 days");
    expect(message?.text).not.toContain(householdBody);
    const kin = await insertUser("kin@example.com");
    const accepted = await acceptInvite(kin.id, inviteToken(message?.text ?? ""));
    expect(accepted).toMatchObject({ ok: true, searchId: created.searchId });
    const [membership] = await getDb()
      .select()
      .from(memberships)
      .where(eq(memberships.userId, kin.id));
    expect(membership?.role).toBe("family");

    const saved = await saveHome(buyer.id, created.searchId, {
      url: "https://example.com/listing/family-home",
      facts: { city: "Columbus", state: "OH", priceCents: 42500000 },
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect((await addHouseholdNote(buyer.id, created.searchId, saved.homeId, householdBody)).ok).toBe(true);
    expect((await setVote(partner.id, created.searchId, saved.homeId, { vote: "yes", note: voteNote })).ok).toBe(true);
    expect((await addComment(partner.id, created.searchId, saved.homeId, commentBody)).ok).toBe(true);
    const familyComment = await addComment(kin.id, created.searchId, saved.homeId, "From the family");
    expect(familyComment.ok).toBe(true);

    const familySaved = await saveHome(kin.id, created.searchId, {
      url: "https://example.com/nope",
      facts: { city: "X", state: "OH" },
    });
    expect(familySaved.ok).toBe(true);
    expect(await updateHome(kin.id, created.searchId, saved.homeId, { city: "Nope" })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await deleteHome(kin.id, created.searchId, saved.homeId)).toEqual({ ok: false, code: "forbidden" });
    expect(await addHouseholdNote(kin.id, created.searchId, saved.homeId, "nope")).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await inviteMember(kin.id, created.searchId, "other@example.com", "family")).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await removeMember(kin.id, created.searchId, partner.id)).toEqual({ ok: false, code: "forbidden" });
    expect(await saveBrief(kin.id, created.searchId, {})).toEqual({ ok: false, code: "forbidden" });

    const drafted = await applyOfferAction(buyer.id, created.searchId, saved.homeId, "create", {
      offerPriceCents,
      note: offerNote,
    });
    expect(drafted.ok).toBe(true);
    if (!drafted.ok || !drafted.offerIntentId) return;
    expect(await getOfferIntent(kin.id, created.searchId, drafted.offerIntentId)).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await applyOfferAction(kin.id, created.searchId, saved.homeId, "send")).toEqual({
      ok: false,
      code: "forbidden",
    });

    const beforeSend = mailer.sent.length;
    const sent = await applyOfferAction(buyer.id, created.searchId, saved.homeId, "send");
    expect(sent.ok).toBe(true);
    const offerMail = mailer.sent.slice(beforeSend);
    expect(offerMail.map((item) => item.to)).toEqual(["realtor@example.com"]);
    expect(offerMail.map((item) => item.to)).not.toContain("kin@example.com");
    expect(await getOfferIntent(kin.id, created.searchId, drafted.offerIntentId)).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await applyOfferAction(kin.id, created.searchId, saved.homeId, "acknowledge", {})).toEqual({
      ok: false,
      code: "forbidden",
    });
    const offers = await listSearchOffers(kin.id, created.searchId);
    expect(offers).toEqual({ ok: true, offers: [] });

    const loaded = await getHome(kin.id, created.searchId, saved.homeId);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;
    expect(loaded.home.householdNotes).toBeUndefined();
    expect(loaded.home.offerIntent).toBeNull();
    expect(loaded.home.offerHistory).toEqual([]);
    expect(loaded.home.votes.some((vote) => vote.note === voteNote && vote.role === "partner")).toBe(true);
    expect(loaded.home.comments.some((comment) => comment.body === commentBody)).toBe(true);
    expect(loaded.home.can).toMatchObject({
      editFacts: false,
      addHouseholdNote: false,
      vote: true,
      comment: true,
      createOffer: false,
      sendOffer: false,
      acknowledgeOffer: false,
    });
    const listed = await listHomes(kin.id, created.searchId);
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    const buyerHome = listed.homes.find((home) => home.id === saved.homeId);
    expect(buyerHome?.waitingOnRealtor).toBe(false);
    expect(buyerHome?.canRemove).toBe(false);
    expect(buyerHome?.priceCents).toBe(42500000);

    await signIn("kin@example.com", mailer);
    const switcher = renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve({}) }));
    expect(switcher).toContain("Family/friend · 2 homes");
    expect(switcher).not.toContain("waiting on");
    const listHtml = renderToStaticMarkup(
      await SearchPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(listHtml).not.toContain(waitingOnRealtorLabel);
    expect(listHtml).not.toContain(removeHomeLabel);
    // Adding a home is in the frame's tab bar and nav now (tests/ui/frame.spec.ts); the card
    // opens the home.
    expect(listHtml).toContain(`/s/${created.searchId}/homes/${saved.homeId}`);
    expect(listHtml).toContain("Columbus");
    const detailHtml = renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: created.searchId, homeId: saved.homeId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(detailHtml).toContain(voteNote);
    expect(detailHtml).toContain(commentBody);
    // The verdict lists the family member as "(you)", with no vote yet.
    expect(textContent(detailHtml)).toContain(`kin@example.com ${detailCopy.you} ${detailCopy.notVoted}`);
    expect(detailHtml).not.toContain(householdBody);
    expect(detailHtml).not.toContain(offerNote);
    expect(detailHtml).not.toContain(String(offerPriceCents));
    expect(detailHtml).not.toContain(formatMoney(offerPriceCents));
    expect(detailHtml).not.toContain(sendToRealtorLabel);
    expect(textContent(detailHtml)).not.toContain(detailCopy.sendTo("your realtor"));
    expect(textContent(detailHtml)).not.toContain(detailCopy.offerDisclaimer("your realtor"));
    expect(detailHtml).not.toContain(removeHomeLabel);
    expect(textContent(detailHtml)).not.toContain(detailCopy.removeThisHome);
    expect(detailHtml).not.toContain(`/homes/${saved.homeId}/edit`);
    expect(detailHtml).not.toContain("Household notes");
    await expect(
      OffersPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");

    for (let index = 0; index < 10; index += 1) {
      const person = await insertUser(`kin${index}@example.com`);
      await getDb().insert(memberships).values({
        searchId: created.searchId,
        userId: person.id,
        role: "family",
      });
    }
    expect(await inviteMember(buyer.id, created.searchId, "eleventh-pending@example.com", "family")).toMatchObject({
      ok: true,
      emailDelivered: true,
    });
    const twelfth = await insertUser("kin11@example.com");
    await getDb().insert(memberships).values({
      searchId: created.searchId,
      userId: twelfth.id,
      role: "family",
    });
    expect(await inviteMember(buyer.id, created.searchId, "overflow-kin@example.com", "family")).toEqual({
      ok: false,
      code: "role_cap",
    });
  });

  it("lists family between partner and realtor on the invite menu", async () => {
    const { mailer } = await resetApp();
    const buyer = await insertUser("buyer@example.com");
    const created = await createSearch(buyer.id, "Oak Street");
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    await signIn("buyer@example.com", mailer);
    // The invite form lives in a sheet (docs/specs/ui-overhaul.md § People), so render it directly.
    const html = renderToStaticMarkup(
      createElement(InviteForm, { searchId: created.searchId, searchName: "Oak Street", onSent: () => {} }),
    );
    const partner = html.indexOf('data-value="partner"');
    const family = html.indexOf('data-value="family"');
    const realtor = html.indexOf('data-value="realtor"');
    expect(partner).toBeGreaterThan(-1);
    expect(partner).toBeLessThan(family);
    expect(family).toBeLessThan(realtor);
    expect(html).toContain("Family/friend");
    // Partner is still the default.
    expect(html).toContain('<input type="hidden" name="role" value="partner"/>');
    const page = renderToStaticMarkup(
      await MembersPage({
        params: Promise.resolve({ searchId: created.searchId }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(page).toContain(">Invite<");
  });
});
