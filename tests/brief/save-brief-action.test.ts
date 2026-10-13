import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveBriefAction, type SaveBriefState } from "../../app/s/[searchId]/criteria/actions";
import { readBrief } from "../../lib/brief/commands";
import { blankBrief, starterBrief } from "../../lib/brief/model";
import { getDb } from "../../lib/db/client";
import { memberships, searches } from "../../lib/db/schema";
import type { MemoryMailer } from "../../lib/email/memory-mailer";
import { errorMessage } from "../../lib/errors";
import { createSearch } from "../../lib/searches/create-search";
import { insertUser, resetApp } from "../helpers/db";
import { setTestRequestHeaders } from "../helpers/request-headers";
import { signIn } from "../helpers/session";

const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("next/cache", () => cache);

const idle: SaveBriefState = { status: "idle" };

function form(searchId: string, brief: unknown) {
  const data = new FormData();
  data.set("searchId", searchId);
  data.set("brief", typeof brief === "string" ? brief : JSON.stringify(brief));
  return data;
}

describe("docs/specs/ui-overhaul.md", () => {
  let mailer: MemoryMailer;
  let searchId: string;

  beforeEach(async () => {
    cache.revalidatePath.mockClear();
    ({ mailer } = await resetApp());
    const buyer = await insertUser("buyer@example.com");
    const partner = await insertUser("partner@example.com");
    const created = await createSearch(buyer.id, "Brief search");
    if (!created.ok) throw new Error(created.code);
    searchId = created.searchId;
    await getDb().insert(memberships).values({ searchId, userId: partner.id, role: "partner" });
  });

  it("saves the buyer's brief through saveBrief and returns what was stored, for useActionState", async () => {
    await signIn("buyer@example.com", mailer);
    const brief = { ...starterBrief, minBeds: 4, allowedCities: ["Mooresville"], quietRoad: true };
    const result = await saveBriefAction(idle, form(searchId, brief));
    expect(result).toMatchObject({ status: "saved", brief });
    expect(await readBrief(searchId)).toEqual(brief);
    // Scores change on the list and every home, so the whole search refreshes.
    expect(cache.revalidatePath).toHaveBeenCalledWith(`/s/${searchId}`, "layout");
  });

  it("returns a code instead of redirecting, and stores nothing, when the brief can't be saved", async () => {
    await signIn("buyer@example.com", mailer);
    for (const bad of ["{not json", JSON.stringify([1]), JSON.stringify({ ...blankBrief, minBeds: -1 })]) {
      const result = await saveBriefAction(idle, form(searchId, bad));
      expect(result).toMatchObject({ status: "error", code: "validation" });
    }
    const [row] = await getDb().select({ brief: searches.brief }).from(searches).where(eq(searches.id, searchId));
    expect(row?.brief).toBeNull();
    expect(await saveBriefAction(idle, form("not-a-search", starterBrief))).toMatchObject({
      status: "error",
      code: "not_found",
    });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("refuses a partner and a signed-out visitor with a message the screen can show", async () => {
    await signIn("partner@example.com", mailer);
    const partner = await saveBriefAction(idle, form(searchId, starterBrief));
    expect(partner).toMatchObject({ status: "error", code: "forbidden" });
    if (partner.status !== "error") throw new Error("partner saved");
    expect(errorMessage(partner.code)).toBe("Your role in this search can't do that.");

    setTestRequestHeaders(new Headers());
    expect(await saveBriefAction(idle, form(searchId, starterBrief))).toMatchObject({
      status: "error",
      code: "unauthenticated",
    });
    expect(await readBrief(searchId)).toBeNull();
  });
});
