import { and, eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import HomeDetailPage from "../../app/s/[searchId]/homes/[homeId]/page";
import OffersPage from "../../app/s/[searchId]/offers/page";
import {
  homeStaysCopy,
  offerVisibilityDisclaimer,
  photoHelper,
} from "../../lib/copy";
import { detailCopy } from "../../lib/copy/detail";
import { offersCopy } from "../../lib/copy/rest";
import { getDb } from "../../lib/db/client";
import { memberships, user } from "../../lib/db/schema";
import { setMailerForTests } from "../../lib/email/mailer";
import { MemoryMailer } from "../../lib/email/memory-mailer";
import { errorMessage } from "../../lib/errors";
import { getHome } from "../../lib/homes/commands";
import { shortDate } from "../../lib/homes/detail-view";
import { applyOfferAction } from "../../lib/offers/transition";
import { isSubPage, rebuiltSubPages } from "../../lib/search-nav";
import { resetApp } from "../helpers/db";
import { buttonNames, elements, links, textContent } from "../helpers/html";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { seedPhotos } from "./seed-detail";
import { seedRichHousehold } from "./session";

type Rich = Awaited<ReturnType<typeof seedRichHousehold>>;
type Role = "buyer" | "partner" | "family" | "realtor";

const disclaimer = detailCopy.offerDisclaimer("Rae");
// A request reads as it does on Offers (docs/specs/ui-overhaul.md § Offers): the realtor is "you".
const rae = { name: "Rae", you: false };
const you = { name: "you", you: true };

describe("docs/specs/ui-overhaul.md", () => {
  let rich: Rich;

  beforeEach(async () => {
    await resetApp();
    rich = await seedRichHousehold();
  });

  async function render(role: Role, home: keyof Rich["homes"], query: Record<string, string> = {}) {
    const cookie = rich.cookies[role];
    setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
    return renderToStaticMarkup(
      await HomeDetailPage({
        params: Promise.resolve({ searchId: rich.searchId, homeId: rich.homes[home] }),
        searchParams: Promise.resolve(query),
      }),
    );
  }

  function section(html: string, title: string) {
    const found = elements(html, "section").find((item) => textContent(item.html).startsWith(title));
    if (!found) throw new Error(`no section ${title}`);
    return found;
  }

  it("drops the phone frame on this page and the legacy styles", async () => {
    expect(rebuiltSubPages).toContain("detail");
    expect(isSubPage("abc", "/s/abc/homes/123")).toBe(true);
    const html = await render("buyer", "dogwood");
    expect(html).not.toMatch(/class="[^"]*\blegacy\b/);
  });

  it("heads the page with the images, the back links, status, who added it, price, and stats", async () => {
    const html = await render("buyer", "dogwood");
    const home = await getHome(rich.users.buyer, rich.searchId, rich.homes.dogwood);
    if (!home.ok) throw new Error(home.code);

    expect(elements(html, "h1").map((h1) => h1.text)).toEqual(["118 Dogwood Hollow Rd"]);
    expect(links(html)).toEqual(
      expect.arrayContaining([
        { name: detailCopy.backToHomes, href: `/s/${rich.searchId}` },
        { name: detailCopy.allHomes, href: `/s/${rich.searchId}` },
      ]),
    );
    const names = buttonNames(html);
    expect(names).toEqual(expect.arrayContaining([detailCopy.share, detailCopy.moreActions, detailCopy.copyAddress]));
    expect(names).toContain(detailCopy.allPhotos(6));
    const text = textContent(html);
    expect(text).toContain(`For sale ${detailCopy.addedOn("Pat", shortDate(home.home.added.createdAt), false)}`);
    expect(text).toContain("Mooresville, NC 28115");
    expect(text).toContain("$515,000");
    expect(text).toContain("$162 per sqft");
    // StatGrid puts each label before its number in the markup and shows the number on top.
    expect(text).toContain("beds 4 baths 3 sqft 3,180 acres 2.1 built 1962");
    // The listing's six photos: a counter on the phone hero and the credit.
    expect(text).toContain(detailCopy.photoCount(1, 6));
    expect(text).toContain("Image via Zillow");
    const open = elements(html, "a").filter((link) => link.name === "Open on Zillow");
    expect(open.length).toBeGreaterThan(0);
    for (const link of open) {
      expect(link.attrs.href).toBe(home.home.canonicalUrl);
      expect(link.attrs.target).toBe("_blank");
      expect(link.attrs.rel).toBe("noopener noreferrer");
    }
  });

  // Old Mill has no image. Its page has Add photos for the household, so its placeholder asks.
  it("says there's no photo yet, and asks the household for one", async () => {
    for (const role of ["buyer", "partner"] as const) {
      expect(textContent(await render(role, "mill")), role).toContain("No photo yet. Add a photo you took.");
    }
    for (const role of ["realtor", "family"] as const) {
      const text = textContent(await render(role, "mill"));
      expect(text, role).toContain("No photo yet.");
      expect(text, role).not.toContain("Add a photo you took.");
    }
  });

  // docs/specs/listing-gallery.md: the listing's photos come first, then the household's.
  it("counts the listing photos, then uploaded photos", async () => {
    await seedPhotos(rich.homes.dogwood, rich.users.partner, 3);
    const html = await render("family", "dogwood");
    expect(textContent(html)).toContain(detailCopy.photoCount(1, 9));
    expect(buttonNames(html)).toContain(detailCopy.allPhotos(9));
    expect(buttonNames(html)).toContain(detailCopy.openPhoto(9, 9));
  });

  it("lists the household verdict, with who hasn't voted", async () => {
    const verdict = section(await render("buyer", "dogwood"), detailCopy.verdictTitle);
    expect(verdict.text).toContain("Household verdict 2 yes, 1 maybe");
    expect(verdict.text).toContain("Bea (you) Yes The barn could be Pat's shop. Porch faces west.");
    expect(verdict.text).toContain("Pat partner Yes Best layout we've seen. Kitchen needs work.");
    expect(verdict.text).toContain(`Gran family/friend ${detailCopy.notVoted}`);
    expect(verdict.text).toContain("Rae buyer's agent Maybe Sold comps on this road run lower. Ask about the well.");
    expect(verdict.text.indexOf("Bea")).toBeLessThan(verdict.text.indexOf("Pat partner"));
    expect(verdict.text.indexOf("Gran")).toBeLessThan(verdict.text.indexOf("Rae buyer's agent"));
    const partner = section(await render("partner", "dogwood"), detailCopy.verdictTitle);
    expect(partner.text).toContain("Bea buyer Yes");
    expect(partner.text).toContain("Pat (you) Yes");
  });

  it("names people by first name, or by the email's local part when they have no display name", async () => {
    await getDb().update(user).set({ name: null, email: "pat.kim@example.com" }).where(eq(user.id, rich.users.partner));
    await getDb().update(user).set({ name: "Rae Ortiz" }).where(eq(user.id, rich.users.realtor));
    const html = await render("buyer", "dogwood");
    const text = textContent(html);
    expect(text).toMatch(/Added by pat\.kim on [A-Z][a-z]{2} \d{1,2}/);
    expect(section(html, detailCopy.verdictTitle).text).toContain("pat.kim partner Yes");
    expect(text).toMatch(/pat\.kim (2h ago|yesterday) Saturday works\./);
    expect(text).toContain(offersCopy.status.sent(rae));
    expect(text).not.toContain("@example.com");
    expect(text).not.toContain("Ortiz");
  });

  it("speaks to the viewer as you, never by their own name", async () => {
    const realtor = await render("realtor", "dogwood");
    expect(realtor).toContain(`placeholder="${detailCopy.commentEveryone}"`);
    expect(realtor).toContain(`<span class="sr-only">${detailCopy.commentEveryone}</span>`);
    expect(textContent(realtor)).not.toMatch(/Rae can see|visible to Rae|including Rae/);

    // Pat added Dogwood.
    expect(textContent(await render("partner", "dogwood"))).toMatch(/Added by you on [A-Z][a-z]{2} \d{1,2}/);
    expect(textContent(await render("buyer", "dogwood"))).toMatch(/Added by Pat on [A-Z][a-z]{2} \d{1,2}/);

    // Saddle Creek's draft is for the buyer and the partner: each reads the other's name and "you".
    expect(textContent(await render("buyer", "saddle"))).toContain("Only you and Pat can see a draft.");
    expect(textContent(await render("partner", "saddle"))).toContain("Only you and Bea can see a draft.");

    // Rae's note on her confirm reads as hers to her, and as Rae's to the household.
    setMailerForTests(new MemoryMailer());
    try {
      const confirmed = await applyOfferAction(rich.users.realtor, rich.searchId, rich.homes.dogwood, "acknowledge", {
        ackNote: "I'll call the listing agent.",
      });
      expect(confirmed.ok).toBe(true);
    } finally {
      setMailerForTests(null);
    }
    expect(textContent(await render("realtor", "dogwood"))).toContain("You: I'll call the listing agent.");
    expect(textContent(await render("buyer", "dogwood"))).toContain("Rae: I'll call the listing agent.");
  });

  it("reads the brief's rules with failed ones first, and links an unknown one to Edit facts", async () => {
    const dogwood = section(await render("buyer", "dogwood"), detailCopy.fitTitle);
    expect(dogwood.text).toContain("Fits your brief 7 of 7");
    expect(dogwood.text).toContain("Price up to $600,000 $515,000");
    expect(dogwood.text).toContain("3 or more beds 4");
    expect(dogwood.text).toContain("Lot of 1 acre or more 2.1 ac");

    const mill = section(await render("buyer", "mill"), detailCopy.fitTitle);
    expect(mill.text).toContain("Fits your brief 5 of 7");
    expect(mill.text.indexOf("Lot of 1 acre or more 0.6 ac")).toBeLessThan(mill.text.indexOf("2-car garage or more"));
    expect(mill.text.indexOf("2-car garage or more")).toBeLessThan(mill.text.indexOf("Price up to $600,000"));
    const edit = `/s/${rich.searchId}/homes/${rich.homes.mill}/edit?focus=garageStalls#garageStalls`;
    expect(links(mill.html)).toContainEqual({ name: detailCopy.addFactLabel("2-car garage or more"), href: edit });

    for (const role of ["realtor", "family"] as const) {
      const fit = section(await render(role, "mill"), detailCopy.fitTitle);
      expect(fit.text).toContain(`2-car garage or more ${detailCopy.unknownFact}`);
      expect(links(fit.html)).toEqual([]);
    }
  });

  it("formats the facts, and offers Edit facts to the household only", async () => {
    const buyer = section(await render("buyer", "dogwood"), detailCopy.factsTitle);
    const pairs = elements(buyer.html, "dt").map((dt, index) => [dt.text, elements(buyer.html, "dd")[index]?.text]);
    expect(pairs).toEqual([
      ["Year built", "1962"],
      ["Home type", "Single family"],
      ["HOA", "None"],
      ["Property tax", "$1,887 a year"],
      ["Garage", "2 stalls"],
      ["Days on market", "12"],
      ["Price per sqft", "$162"],
      ["Lot", "2.1 acres"],
      ["Outbuilding", "Yes"],
      ["Summary", "Farmhouse on two acres with a barn and a west-facing porch."],
    ]);
    const home = await getHome(rich.users.buyer, rich.searchId, rich.homes.dogwood);
    if (!home.ok) throw new Error(home.code);
    expect(buyer.text).toContain(detailCopy.readFrom("Zillow", shortDate(home.home.added.createdAt)));
    const editLink = { name: detailCopy.editFacts, href: `/s/${rich.searchId}/homes/${rich.homes.dogwood}/edit` };
    expect(links(buyer.html)).toContainEqual(editLink);
    expect(links(section(await render("partner", "dogwood"), detailCopy.factsTitle).html)).toContainEqual(editLink);
    for (const role of ["realtor", "family"] as const) {
      const html = await render(role, "dogwood");
      expect(links(section(html, detailCopy.factsTitle).html)).toEqual([]);
      expect(html).not.toContain(`/homes/${rich.homes.dogwood}/edit`);
    }
  });

  it("shows comments to everyone and household notes to the household only", async () => {
    const notes = ["We could go to $505,000 if the inspection is clean.", "Let's hear what Rae finds out"];
    for (const role of ["buyer", "partner"] as const) {
      const html = await render(role, "dogwood");
      const tabs = elements(html, "button").filter((button) => button.attrs.role === "tab");
      expect(tabs.map((tab) => tab.name)).toEqual([detailCopy.commentsTab(4), detailCopy.notesTab(2)]);
      expect(tabs[0]?.attrs["aria-selected"]).toBe("true");
      for (const note of notes) expect(html).toContain(note.replaceAll("'", "&#x27;"));
      expect(textContent(html)).toContain(detailCopy.notesHelper("Rae"));
      expect(html).toContain(`placeholder="${detailCopy.commentPlaceholder("Rae")}"`);
      expect(html).toContain(`placeholder="${detailCopy.notePlaceholder}"`);
    }
    for (const role of ["realtor", "family"] as const) {
      const html = await render(role, "dogwood");
      const tabs = elements(html, "button").filter((button) => button.attrs.role === "tab");
      expect(tabs.map((tab) => tab.name)).toEqual([detailCopy.commentsTab(4)]);
      expect(html).not.toContain("Household notes");
      expect(html).not.toContain(detailCopy.notesHelper("Rae"));
      for (const note of notes) expect(textContent(html)).not.toContain(note);
      expect(textContent(html)).toContain("Listing agent says two showings this weekend.");
      // Rae reads her own composer as everyone's, never as "Rae can see this".
      expect(html).toContain(
        `placeholder="${role === "realtor" ? detailCopy.commentEveryone : detailCopy.commentPlaceholder("Rae")}"`,
      );
    }
    // A thread row: the author, when, and what they wrote.
    const comments = textContent(await render("buyer", "dogwood"));
    // Seeded 26 and 2 hours ago; just after midnight in New York those read as dates instead.
    expect(comments).toMatch(/Rae (yesterday|[A-Z][a-z]{2} \d{1,2}) Listing agent says two showings this weekend\./);
    expect(comments).toMatch(/Pat (2h ago|yesterday) Saturday works\./);
  });

  it("offers the buyer an offer request, and shows a request's status to who may see it", async () => {
    const ask = detailCopy.askToWrite("Rae");
    const brantley = await render("buyer", "brantley");
    expect(textContent(brantley)).toContain(`${detailCopy.offerTitle} ${detailCopy.offerBody("Rae")}`);
    expect(buttonNames(brantley).filter((name) => name === ask)).toHaveLength(2);
    expect(textContent(brantley)).toContain(disclaimer);
    for (const role of ["partner", "realtor", "family"] as const) {
      const html = await render(role, "brantley");
      expect(html).not.toContain(ask);
      expect(html).not.toContain(detailCopy.offerTitle);
      expect(textContent(html)).not.toContain(disclaimer);
    }

    // Dogwood's request was sent to Rae.
    const buyerSent = textContent(await render("buyer", "dogwood"));
    expect(buyerSent).toContain(offersCopy.status.sent(rae));
    expect(buyerSent).toMatch(/Saved [A-Z][a-z]{2} \d{1,2} Sent to Rae [A-Z][a-z]{2} \d{1,2} Rae confirms Not yet/);
    expect(buyerSent).not.toContain("Acknowledge");
    expect(buyerSent).toContain("$505,000");
    expect(buyerSent).toContain(disclaimer);
    expect(buyerSent).toContain(offersCopy.withdraw);
    expect(buyerSent).not.toContain(ask);
    expect(buyerSent).not.toContain(offerVisibilityDisclaimer);
    const partnerSent = textContent(await render("partner", "dogwood"));
    expect(partnerSent).toContain(offersCopy.status.sent(rae));
    expect(partnerSent).not.toContain(offersCopy.withdraw);
    const realtorSent = textContent(await render("realtor", "dogwood"));
    expect(realtorSent).toContain("Ask about the well before we go higher.");
    expect(realtorSent).toContain(offersCopy.status.sent(you));
    expect(realtorSent).toMatch(/Sent to you [A-Z][a-z]{2} \d{1,2} You confirm Not yet/);
    expect(realtorSent).toContain(detailCopy.offerDisclaimer("you"));
    expect(realtorSent).toContain(offersCopy.confirmNote("Bea"));
    expect(realtorSent).toContain(detailCopy.confirmNoteLabel("Bea"));
    expect(buttonNames(await render("realtor", "dogwood"))).toContain(offersCopy.confirm);
    expect(realtorSent).not.toContain("Acknowledg");
    const familySent = textContent(await render("family", "dogwood"));
    expect(familySent).not.toContain("$505,000");
    expect(familySent).not.toContain(disclaimer);
    expect(familySent).not.toContain(offersCopy.status.sent(rae));

    // Saddle Creek has a draft: the buyer can edit or send it, the partner reads it, and the
    // realtor doesn't learn it exists.
    const buyerDraft = await render("buyer", "saddle");
    expect(textContent(buyerDraft)).toContain(offersCopy.status.draft);
    expect(textContent(buyerDraft)).toContain("Only you and Pat can see a draft.");
    expect(textContent(buyerDraft)).not.toContain(offersCopy.progress);
    expect(textContent(buyerDraft)).toContain(offerVisibilityDisclaimer);
    expect(buttonNames(buyerDraft)).toEqual(expect.arrayContaining([offersCopy.edit, offersCopy.send(rae)]));
    const partnerDraft = await render("partner", "saddle");
    expect(textContent(partnerDraft)).toContain("$475,000");
    expect(buttonNames(partnerDraft)).not.toContain(offersCopy.send(rae));
    expect(buttonNames(partnerDraft)).not.toContain(offersCopy.edit);
    const realtorDraft = textContent(await render("realtor", "saddle"));
    expect(realtorDraft).not.toContain("$475,000");
    expect(realtorDraft).not.toContain(offersCopy.status.draft);
    expect(realtorDraft).not.toContain(disclaimer);
  });

  // docs/specs/ui-overhaul.md § Home detail: with no realtor in the search, a request can't go
  // anywhere, so the buyer is asked to invite one and can only start a draft.
  it("asks the buyer to invite a realtor when the search has none", async () => {
    await getDb()
      .update(memberships)
      .set({ removedAt: new Date() })
      .where(and(eq(memberships.searchId, rich.searchId), eq(memberships.userId, rich.users.realtor)));
    const brantley = await render("buyer", "brantley");
    const text = textContent(brantley);
    expect(text).toContain(detailCopy.inviteRealtorBody);
    expect(text).not.toContain("Ask your buyer's agent to write an offer");
    const invite = { name: detailCopy.inviteRealtor, href: `/s/${rich.searchId}/members?invite=realtor` };
    // The phone card and the desktop panel.
    expect(links(brantley).filter((link) => link.name === invite.name)).toEqual([invite, invite]);
    expect(buttonNames(brantley).filter((name) => name === detailCopy.startDraft)).toHaveLength(2);

    // A saved draft can't be sent until there is a realtor.
    const saddle = section(await render("buyer", "saddle"), detailCopy.requestTitle);
    const send = elements(saddle.html, "button").find((button) => button.name === offersCopy.send({ name: "your buyer's agent", you: false }));
    expect(send?.attrs.disabled).toBeDefined();
    expect(saddle.text).toContain(offersCopy.inviteBeforeSending);

    // The partner can't invite, so the ask isn't theirs.
    expect(textContent(await render("partner", "brantley"))).not.toContain(detailCopy.inviteRealtorBody);
  });

  it("gives a request the Offers screen's chips and actions", async () => {
    const cookie = rich.cookies.buyer;
    setTestRequestHeaders(new Headers({ cookie: `${cookie.name}=${cookie.value}` }));
    const offers = renderToStaticMarkup(
      await OffersPage({ params: Promise.resolve({ searchId: rich.searchId }), searchParams: Promise.resolve({}) }),
    );
    const offerCard = (street: string) => {
      const found = elements(offers, "article").find((item) => item.text.includes(street));
      if (!found) throw new Error(`no offer card for ${street}`);
      return found.html;
    };
    const request = (html: string) => section(html, detailCopy.requestTitle).html;
    const chip = (html: string, label: string) => elements(html, "li").find((item) => item.text === label)?.attrs.class;
    const button = (html: string, name: string) => elements(html, "button").find((item) => item.name === name);

    // Sent: the same chips, and Withdraw as the same red text button.
    const sentHome = request(await render("buyer", "dogwood"));
    const sentCard = offerCard("118 Dogwood Hollow Rd");
    expect(chip(sentHome, "Inspection")).toBeDefined();
    expect(chip(sentHome, "Inspection")).toBe(chip(sentCard, "Inspection"));
    expect(chip(sentHome, "Inspection")).toContain("rounded-[8px]");
    expect(button(sentHome, offersCopy.withdraw)?.attrs.class).toBe(button(sentCard, offersCopy.withdraw)?.attrs.class);
    expect(button(sentHome, offersCopy.withdraw)?.attrs.class).toContain("text-no-text");
    expect(button(sentHome, offersCopy.withdraw)?.attrs["aria-haspopup"]).toBe("dialog");

    // Draft: Send to Rae and Edit, as on Offers. Delete draft is inside Edit, as on Offers.
    const draftHome = request(await render("buyer", "saddle"));
    const draftCard = offerCard("42 Saddle Creek Ln");
    expect(buttonNames(draftHome)).toEqual(buttonNames(draftCard));
    expect(buttonNames(draftHome)).toEqual([offersCopy.send(rae), offersCopy.edit]);
    for (const name of buttonNames(draftHome)) {
      expect(button(draftHome, name)?.attrs.class, name).toBe(button(draftCard, name)?.attrs.class);
    }
  });

  it("puts Remove this home at the bottom for the household, or says why the home stays", async () => {
    for (const role of ["buyer", "partner"] as const) {
      const html = await render(role, "brantley");
      expect(buttonNames(html)).toContain(detailCopy.removeThisHome);
      expect(textContent(html).lastIndexOf(detailCopy.removeThisHome)).toBeGreaterThan(
        textContent(html).lastIndexOf(detailCopy.commentsTab(0)),
      );
      const kept = textContent(await render(role, "dogwood"));
      expect(kept).toContain(homeStaysCopy);
      expect(kept).not.toContain(detailCopy.removeThisHome);
    }
    for (const role of ["realtor", "family"] as const) {
      const html = await render(role, "brantley");
      expect(textContent(html)).not.toContain(detailCopy.removeThisHome);
      expect(textContent(html)).not.toContain(homeStaysCopy);
    }
  });

  it("gives every role the vote control, pressed for their vote, and a note button once they vote", async () => {
    const html = await render("buyer", "dogwood");
    const groups = elements(html, "div").filter((div) => div.attrs.role === "group" && div.attrs["aria-label"] === detailCopy.yourVote);
    expect(groups.length).toBeGreaterThan(0);
    const votes = elements(html, "button").filter((button) => ["Yes", "Maybe", "No"].includes(button.name));
    expect(votes.filter((button) => button.attrs["aria-pressed"] === "true").map((button) => button.name)).toContain("Yes");
    expect(buttonNames(html)).toEqual(expect.arrayContaining([detailCopy.editVoteNote, detailCopy.editYourVoteNote]));

    const unvoted = await render("family", "brantley");
    const pressed = elements(unvoted, "button").filter((button) => button.attrs["aria-pressed"] === "true");
    expect(pressed).toEqual([]);
    expect(buttonNames(unvoted)).not.toContain(detailCopy.editVoteNote);
    expect(buttonNames(unvoted).filter((name) => name === "Yes").length).toBeGreaterThan(0);
  });

  it("keeps the photo helper with Add photos for the household only", async () => {
    for (const role of ["buyer", "partner"] as const) {
      expect(buttonNames(await render(role, "mill"))).toContain(detailCopy.addPhotos);
    }
    for (const role of ["realtor", "family"] as const) {
      const html = await render(role, "mill");
      expect(buttonNames(html)).not.toContain(detailCopy.addPhotos);
      expect(html).not.toContain(photoHelper);
    }
  });

  // Remove home on the list lands here with ?error= when the home can't go (deleteHomeAction). Offer
  // steps report in toasts, so nothing sends ?offerEmail= any more and the page ignores it.
  it("says why it came back here, in words and not codes", async () => {
    expect(textContent(await render("buyer", "dogwood", { offerEmail: "failed" }))).not.toContain(
      offersCopy.toast.emailFailed,
    );
    const failed = await render("buyer", "dogwood", { error: "offer_history_exists" });
    expect(textContent(failed)).toContain(errorMessage("offer_history_exists"));
    expect(failed).not.toContain("offer_history_exists");
  });
});
