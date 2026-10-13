import { beforeEach, describe, expect, it, vi } from "vitest";
import { quickVoteAction } from "../../app/s/[searchId]/homes/[homeId]/actions";
import { getDb } from "../../lib/db/client";
import { memberships } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { getHome, listHomes, saveHome } from "../../lib/homes/commands";
import { setVote } from "../../lib/homes/collaborate";
import { removeMember } from "../../lib/members";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;
  let buyerId: string;
  let searchId: string;
  let homeId: string;

  beforeEach(async () => {
    cache.revalidatePath.mockClear();
    ({ mailer } = await resetApp());
    ({ userId: buyerId } = await signIn("quick-vote@example.com", mailer));
    const created = await createSearch(buyerId, "Quick vote");
    if (!created.ok) throw new Error(created.code);
    searchId = created.searchId;
    const saved = await saveHome(buyerId, searchId, { url: "https://example.com/quick-vote" });
    if (!saved.ok) throw new Error(saved.code);
    homeId = saved.homeId;
  });

  async function myVote(actor = buyerId) {
    const listed = await listHomes(actor, searchId);
    if (!listed.ok) throw new Error(listed.code);
    return listed.homes.find((home) => home.id === homeId)?.myVote;
  }

  it("votes from the list, then refreshes the list", async () => {
    expect(await quickVoteAction(searchId, homeId, "yes")).toEqual({ ok: true });
    expect(await myVote()).toBe("yes");
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`);

    expect(await quickVoteAction(searchId, homeId, "no")).toEqual({ ok: true });
    expect(await myVote()).toBe("no");
  });

  it("clears the vote with null, as Undo does", async () => {
    await quickVoteAction(searchId, homeId, "maybe");
    expect(await quickVoteAction(searchId, homeId, null)).toEqual({ ok: true });
    expect(await myVote()).toBeNull();
    expect(cache.revalidatePath).toHaveBeenCalledTimes(2);
    // Clearing a vote that isn't there is fine too.
    expect(await quickVoteAction(searchId, homeId, null)).toEqual({ ok: true });
  });

  it("keeps the vote note when only the vote changes", async () => {
    expect(await setVote(buyerId, searchId, homeId, { vote: "yes", note: "Porch faces west" })).toEqual({ ok: true });
    expect(await quickVoteAction(searchId, homeId, "maybe")).toEqual({ ok: true });
    const home = await getHome(buyerId, searchId, homeId);
    if (!home.ok) throw new Error(home.code);
    expect(home.home.myVote).toEqual({ vote: "maybe", note: "Porch faces west" });
    // An explicit null still clears it, as the vote form does.
    expect(await setVote(buyerId, searchId, homeId, { vote: "maybe", note: null })).toEqual({ ok: true });
    const cleared = await getHome(buyerId, searchId, homeId);
    expect(cleared.ok && cleared.home.myVote).toEqual({ vote: "maybe", note: null });
  });

  it("lets every role vote", async () => {
    for (const [email, role] of [
      ["quick-partner@example.com", "partner"],
      ["quick-family@example.com", "family"],
      ["quick-realtor@example.com", "realtor"],
    ] as const) {
      const person = await insertUser(email);
      await getDb().insert(memberships).values({ searchId, userId: person.id, role });
      const session = await signIn(email, mailer);
      expect(await quickVoteAction(searchId, homeId, "yes")).toEqual({ ok: true });
      expect(await myVote(session.userId)).toBe("yes");
    }
  });

  it("returns a code instead of redirecting, and refreshes nothing, when the vote can't land", async () => {
    expect(await quickVoteAction(searchId, homeId, "sure" as never)).toEqual({ ok: false, code: "validation" });
    expect(await quickVoteAction(searchId, "not-a-home", "yes")).toEqual({ ok: false, code: "not_found" });
    expect(await quickVoteAction("not-a-search", homeId, "yes")).toEqual({ ok: false, code: "not_found" });
    expect(await quickVoteAction(searchId, crypto.randomUUID(), "yes")).toEqual({ ok: false, code: "not_found" });

    // A home is not found through another search, even one the voter belongs to.
    const owner = await insertUser("quick-owner@example.com");
    const other = await createSearch(owner.id, "Other");
    if (!other.ok) throw new Error(other.code);
    await getDb().insert(memberships).values({ searchId: other.searchId, userId: buyerId, role: "partner" });
    expect(await quickVoteAction(other.searchId, homeId, "yes")).toEqual({ ok: false, code: "not_found" });

    // A stranger, and a removed member, get not_found.
    const stranger = await insertUser("quick-stranger@example.com");
    const partner = await insertUser("quick-removed@example.com");
    await getDb().insert(memberships).values({ searchId, userId: partner.id, role: "partner" });
    expect(await removeMember(buyerId, searchId, partner.id)).toMatchObject({ ok: true });
    for (const email of [stranger.email, partner.email]) {
      await signIn(email, mailer);
      expect(await quickVoteAction(searchId, homeId, "yes")).toEqual({ ok: false, code: "not_found" });
    }

    setTestRequestHeaders(new Headers());
    expect(await quickVoteAction(searchId, homeId, "yes")).toEqual({ ok: false, code: "unauthenticated" });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });
});
