"use server";

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { dollarsToCents } from "@/lib/homes/filter-list";
import { applyOfferAction, type OfferAction, type OfferActionResult, type OfferPayload } from "@/lib/offers/transition";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type FailCode = Extract<OfferActionResult, { ok: false }>["code"];

export type OfferStepResult = { ok: true; emailDelivered: boolean } | { ok: false; code: FailCode };

export type DraftFormResult = { ok: true } | { ok: false; code: FailCode; field?: "offerPrice" };

// The Offers screen, the home it's about, and the frame's Offers badge (the realtor's waiting
// count) all read these rows. The layout path refreshes every page in the search.
function refresh(searchId: string) {
  revalidatePath(`/s/${searchId}`, "layout");
}

async function run(
  searchId: string,
  homeId: string,
  action: OfferAction,
  payload?: OfferPayload,
): Promise<OfferActionResult> {
  if (!idPattern.test(searchId) || !idPattern.test(homeId)) return { ok: false, code: "not_found" };
  const session = await getSession();
  if (!session) return { ok: false, code: "unauthenticated" };
  const result = await applyOfferAction(session.user.id, searchId, homeId, action, payload);
  if (result.ok) refresh(searchId);
  return result;
}

async function step(searchId: string, homeId: string, action: OfferAction): Promise<OfferStepResult> {
  const result = await run(searchId, homeId, action);
  if (!result.ok) return { ok: false, code: result.code };
  return { ok: true, emailDelivered: result.emailDelivered };
}

export async function sendOfferAction(searchId: string, homeId: string) {
  return step(searchId, homeId, "send");
}

export async function withdrawOfferAction(searchId: string, homeId: string) {
  return step(searchId, homeId, "withdraw");
}

// The realtor's Confirm is the state machine's acknowledge (docs/specs/shared-search.md § Offer
// intent state machine), relabelled by docs/specs/ui-overhaul.md § Offers.
export async function confirmOfferAction(searchId: string, homeId: string) {
  return step(searchId, homeId, "acknowledge");
}

export async function deleteDraftAction(searchId: string, homeId: string): Promise<DraftFormResult> {
  const result = await run(searchId, homeId, "delete");
  return result.ok ? { ok: true } : { ok: false, code: result.code };
}

function text(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : null;
}

// The draft sheet's Save draft. The sheet keeps its fields in state, so an error leaves them as typed.
export async function saveDraftAction(_previous: DraftFormResult | null, formData: FormData): Promise<DraftFormResult> {
  const searchId = text(formData, "searchId") ?? "";
  const homeId = text(formData, "homeId") ?? "";
  const price = dollarsToCents((text(formData, "offerPrice") ?? "").replace(/^\s*\$/, ""));
  if (price == null || price <= 0) {
    if (!idPattern.test(searchId) || !idPattern.test(homeId)) return { ok: false, code: "not_found" };
    return { ok: false, code: "validation", field: "offerPrice" };
  }
  const result = await run(searchId, homeId, "update", {
    offerPriceCents: price,
    inspection: formData.get("inspection") === "on",
    financing: formData.get("financing") === "on",
    appraisal: formData.get("appraisal") === "on",
    saleOfCurrentHome: formData.get("saleOfCurrentHome") === "on",
    contingencyOther: text(formData, "contingencyOther"),
    note: text(formData, "note"),
  });
  return result.ok ? { ok: true } : { ok: false, code: result.code };
}
