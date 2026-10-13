import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  inviteAction,
  removeMemberAction,
  resendInviteAction,
  revokeInviteAction,
  setDisplayNameAction,
} from "../../app/s/[searchId]/members/actions";
import { InviteForm } from "../../app/s/[searchId]/members/invite-sheet";
import MembersPage from "../../app/s/[searchId]/members/page";
import { renameSearchAction } from "../../app/s/[searchId]/settings/actions";
import SettingsPage from "../../app/s/[searchId]/settings/page";
import { getDb } from "../../lib/db/client";
import { invitations, memberships, searches, user } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { inviteMember } from "../../lib/invites";
import { setDisplayName } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { buttonNames, elements, textContent } from "../helpers/html";
import { insertUser, resetApp } from "../helpers/db";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

type Household = { searchId: string; buyer: string; partner: string; realtor: string; family: string };

async function seed(): Promise<Household> {
  const bea = await insertUser("buyer@example.com");
  const pat = await insertUser("partner@example.com");
  const rae = await insertUser("realtor@example.com");
  const gran = await insertUser("gran@example.com");
  await setDisplayName(bea.id, "Bea Lane");
  await setDisplayName(pat.id, "Pat");
  await setDisplayName(rae.id, "Rae Ortiz");
  // Gran has no display name, so her email is her name.
  const created = await createSearch(bea.id, "Lake Norman search");
  if (!created.ok) throw new Error(created.code);
  await getDb().insert(memberships).values([
    { searchId: created.searchId, userId: pat.id, role: "partner" },
    { searchId: created.searchId, userId: rae.id, role: "realtor" },
    { searchId: created.searchId, userId: gran.id, role: "family" },
  ]);
  return { searchId: created.searchId, buyer: bea.id, partner: pat.id, realtor: rae.id, family: gran.id };
}

async function renderPeople(searchId: string) {
  return renderToStaticMarkup(
    await MembersPage({ params: Promise.resolve({ searchId }), searchParams: Promise.resolve({}) }),
  );
}

async function renderSettings(searchId: string) {
  return renderToStaticMarkup(await SettingsPage({ params: Promise.resolve({ searchId }) }));
}

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;
  let home: Household;

  beforeEach(async () => {
    cache.revalidatePath.mockClear();
    ({ mailer } = await resetApp());
    home = await seed();
  });

  it("shows the buyer the roster, pending invites with expiry, Invite, and their profile", async () => {
    expect((await inviteMember(home.buyer, home.searchId, "sam@example.com", "partner")).ok).toBe(true);
    await signIn("buyer@example.com", mailer);
    const html = await renderPeople(home.searchId);
    expect(html).not.toContain('class="legacy');
    expect(elements(html, "h1")[0]?.text).toBe("People");
    expect(textContent(html)).toContain("4 people in Lake Norman search.");

    const rows = elements(html, "li").map((row) => row.name);
    expect(rows).toContainEqual(expect.stringMatching(/^Bea Lane \(you\) buyer@example\.com Buyer$/));
    expect(rows).toContainEqual(expect.stringMatching(/^Pat partner@example\.com Partner$/));
    expect(rows).toContainEqual(expect.stringMatching(/^Rae Ortiz realtor@example\.com Realtor$/));
    // No display name: the email is the name, shown once.
    expect(rows).toContainEqual(expect.stringMatching(/^gran@example\.com Family\/friend$/));
    expect(rows).toContainEqual(expect.stringMatching(/^sam@example\.com Partner · Expires [A-Z][a-z]{2} \d{1,2}$/));

    const buttons = buttonNames(html);
    expect(buttons).toContain("Invite");
    // The buyer manages everyone but themself, and each pending invite.
    expect(buttons.filter((name) => name.startsWith("More for "))).toEqual([
      "More for Pat",
      "More for gran",
      "More for Rae",
      "More for sam@example.com",
    ]);
    expect(html).not.toContain('id="rename-search"');
    expect(textContent(html)).toContain("Your profile");
    const [displayName] = elements(html, "label").filter((label) => label.text === "Display name");
    expect(displayName).toBeDefined();
    expect(html).toMatch(/<input[^>]*name="name"[^>]*value="Bea Lane"/);
  });

  it("nudges someone with no display name to add one, and only them", async () => {
    const nudge = "Add your name so people see it instead of your email.";
    await signIn("gran@example.com", mailer);
    const gran = await renderPeople(home.searchId);
    const profile = elements(gran, "section").find((section) => section.text.startsWith("Your profile"));
    expect(profile?.text).toContain(nudge);
    // Above the field.
    expect(profile?.text.indexOf(nudge)).toBeLessThan(profile?.text.indexOf("Display name") ?? -1);
    await signIn("buyer@example.com", mailer);
    expect(textContent(await renderPeople(home.searchId))).not.toContain(nudge);
  });

  it("gives the partner the roster and invites with no admin controls", async () => {
    expect((await inviteMember(home.buyer, home.searchId, "sam@example.com", "partner")).ok).toBe(true);
    await signIn("partner@example.com", mailer);
    const html = await renderPeople(home.searchId);
    const text = textContent(html);
    expect(text).toContain("Pat (you)");
    expect(text).toContain("sam@example.com");
    expect(text).toContain("Only Bea can invite or remove people.");
    expect(buttonNames(html).filter((name) => name !== "Save name")).toEqual([]);
    expect(html).not.toContain('id="invite-email"');
  });

  it("orders the invite roles Partner, Family/friend, Realtor, each with what it can see", () => {
    const html = renderToStaticMarkup(
      createElement(InviteForm, { searchId: home.searchId, searchName: "Lake Norman search", onSent: () => {} }),
    );
    const radios = elements(html, "button").filter((button) => button.attrs.role === "radio");
    expect(radios.map((radio) => radio.text)).toEqual(["Partner", "Family/friend", "Realtor"]);
    expect(radios.map((radio) => radio.attrs["data-value"])).toEqual(["partner", "family", "realtor"]);
    expect(radios[0]?.attrs["aria-checked"]).toBe("true");
    expect(textContent(html)).toContain("Sees everything you see, including household notes and offer drafts.");
    expect(html).toContain('id="invite-email"');
    expect(buttonNames(html)).toContain("Send invite");
  });

  it("invites through an action that returns the result and keeps a bad email", async () => {
    await signIn("buyer@example.com", mailer);
    const sent = await inviteAction(null, form({ searchId: home.searchId, email: "Sam@Example.com", role: "family" }));
    expect(sent).toMatchObject({ ok: true, email: "sam@example.com", emailDelivered: true });
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${home.searchId}/members`);
    const [row] = await getDb().select().from(invitations).where(eq(invitations.email, "sam@example.com"));
    expect(row?.role).toBe("family");

    expect(await inviteAction(null, form({ searchId: home.searchId, email: "not an email", role: "partner" }))).toEqual({
      ok: false,
      code: "validation",
      field: "email",
      email: "not an email",
      role: "partner",
    });
    expect(
      await inviteAction(null, form({ searchId: home.searchId, email: "partner@example.com", role: "partner" })),
    ).toMatchObject({ ok: false, code: "already_member", field: "email" });

    mailer.failNext = true;
    expect(await inviteAction(null, form({ searchId: home.searchId, email: "uma@example.com", role: "family" }))).toMatchObject({
      ok: true,
      email: "uma@example.com",
      emailDelivered: false,
    });

    await signIn("partner@example.com", mailer);
    expect(await inviteAction(null, form({ searchId: home.searchId, email: "x@example.com", role: "partner" }))).toMatchObject({
      ok: false,
      code: "forbidden",
    });
  });

  it("resends, cancels, and removes for the buyer only", async () => {
    const invited = await inviteMember(home.buyer, home.searchId, "sam@example.com", "partner");
    if (!invited.ok || !("invitationId" in invited) || typeof invited.invitationId !== "string") throw new Error("invite");

    await signIn("partner@example.com", mailer);
    expect(await resendInviteAction(home.searchId, invited.invitationId)).toEqual({ ok: false, code: "forbidden" });
    expect(await revokeInviteAction(home.searchId, invited.invitationId)).toEqual({ ok: false, code: "forbidden" });
    expect(await removeMemberAction(home.searchId, home.realtor)).toEqual({ ok: false, code: "forbidden" });

    await signIn("buyer@example.com", mailer);
    const resent = await resendInviteAction(home.searchId, invited.invitationId);
    expect(resent).toMatchObject({ ok: true, email: "sam@example.com", emailDelivered: true });
    if (!resent.ok) throw new Error("resend");
    expect(resent.invitationId).not.toBe(invited.invitationId);
    const [old] = await getDb().select().from(invitations).where(eq(invitations.id, invited.invitationId));
    expect(old?.revokedAt).not.toBeNull();
    expect(await resendInviteAction(home.searchId, invited.invitationId)).toEqual({ ok: false, code: "not_found" });

    expect(await revokeInviteAction(home.searchId, resent.invitationId)).toEqual({ ok: true });
    expect(await removeMemberAction(home.searchId, home.realtor)).toEqual({ ok: true });
    const [gone] = await getDb().select().from(memberships).where(eq(memberships.userId, home.realtor));
    expect(gone?.removedAt).not.toBeNull();
    expect(await removeMemberAction(home.searchId, home.buyer)).toEqual({ ok: false, code: "forbidden" });
  });

  it("saves the display name and keeps a too-long name", async () => {
    await signIn("partner@example.com", mailer);
    expect(await setDisplayNameAction(null, form({ searchId: home.searchId, name: "  Pat Kim " }))).toEqual({ ok: true });
    const [named] = await getDb().select().from(user).where(eq(user.id, home.partner));
    expect(named?.name).toBe("Pat Kim");
    const long = "a".repeat(81);
    expect(await setDisplayNameAction(null, form({ searchId: home.searchId, name: long }))).toEqual({
      ok: false,
      code: "validation",
      field: "name",
      name: long,
    });
  });

  it("moves the search name to Search settings, where only the buyer renames", async () => {
    await signIn("buyer@example.com", mailer);
    const buyerHtml = await renderSettings(home.searchId);
    expect(elements(buyerHtml, "h1")[0]?.text).toBe("Search settings");
    expect(buyerHtml).toMatch(/<input[^>]*id="rename-search"[^>]*value="Lake Norman search"/);
    expect(buttonNames(buyerHtml)).toContain("Rename search");

    expect(await renameSearchAction(null, form({ searchId: home.searchId, name: "  Pine Street " }))).toEqual({ ok: true });
    const [renamed] = await getDb().select().from(searches).where(eq(searches.id, home.searchId));
    expect(renamed?.name).toBe("Pine Street");
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${home.searchId}`, "layout");
    expect(await renameSearchAction(null, form({ searchId: home.searchId, name: "   " }))).toEqual({
      ok: false,
      code: "validation",
      field: "name",
      name: "   ",
    });

    await signIn("partner@example.com", mailer);
    expect(await renameSearchAction(null, form({ searchId: home.searchId, name: "Hijack" }))).toMatchObject({
      ok: false,
      code: "forbidden",
    });
    const partnerHtml = await renderSettings(home.searchId);
    expect(textContent(partnerHtml)).toContain("Pine Street");
    expect(textContent(partnerHtml)).toContain("Only Bea can rename this search.");
    expect(partnerHtml).not.toContain('id="rename-search"');
    expect(buttonNames(partnerHtml)).toEqual([]);

    await signIn("gran@example.com", mailer);
    expect(textContent(await renderSettings(home.searchId))).toContain("Pine Street");
  });

  it("keeps People and Search settings not found for strangers", async () => {
    await signIn("stranger@example.com", mailer);
    await expect(renderPeople(home.searchId)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(renderSettings(home.searchId)).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
