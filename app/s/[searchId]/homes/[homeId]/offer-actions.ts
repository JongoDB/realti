"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getHome } from "@/lib/homes/commands";
import { applyOfferAction, type OfferActionResult } from "@/lib/offers/transition";

const idPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function dollarsToCents(raw: string): number | null {
  const text = raw.trim();
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(text)) return null;
  const [wholeRaw, frac = ""] = text.replaceAll(",", "").split(".");
  const whole = Number(wholeRaw);
  const fraction = Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(whole) || !Number.isSafeInteger(fraction)) return null;
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

function routeOf(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const homeId = String(formData.get("homeId") ?? "");
  if (!idPattern.test(searchId) || !idPattern.test(homeId)) return null;
  return { searchId, homeId, back: `/s/${searchId}/homes/${homeId}` };
}

function textField(formData: FormData, name: string) {
  const value = formData.get(name);
  return typeof value === "string" ? value : null;
}

function checked(formData: FormData, name: string) {
  return formData.get(name) === "on";
}

async function actorId() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session.user.id;
}

function finish(result: OfferActionResult, back: string): never {
  if (result.ok && !result.emailDelivered) redirect(`${back}?offerEmail=failed`);
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${back}?error=${result.code}`);
  redirect(back);
}

export async function createOfferAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  const price = dollarsToCents(String(formData.get("offerPrice") ?? ""));
  if (price == null) redirect(`${route.back}?error=validation`);
  finish(
    await applyOfferAction(userId, route.searchId, route.homeId, "create", {
      offerPriceCents: price,
      inspection: checked(formData, "inspection"),
      financing: checked(formData, "financing"),
      appraisal: checked(formData, "appraisal"),
      saleOfCurrentHome: checked(formData, "saleOfCurrentHome"),
      contingencyOther: textField(formData, "contingencyOther"),
      note: textField(formData, "note"),
    }),
    route.back,
  );
}

export async function updateOfferAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  const price = dollarsToCents(String(formData.get("offerPrice") ?? ""));
  if (price == null) redirect(`${route.back}?error=validation`);
  finish(
    await applyOfferAction(userId, route.searchId, route.homeId, "update", {
      offerPriceCents: price,
      inspection: checked(formData, "inspection"),
      financing: checked(formData, "financing"),
      appraisal: checked(formData, "appraisal"),
      saleOfCurrentHome: checked(formData, "saleOfCurrentHome"),
      contingencyOther: textField(formData, "contingencyOther"),
      note: textField(formData, "note"),
    }),
    route.back,
  );
}

export async function deleteOfferAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(await applyOfferAction(userId, route.searchId, route.homeId, "delete"), route.back);
}

export async function sendOfferAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(await applyOfferAction(userId, route.searchId, route.homeId, "send"), route.back);
}

export async function withdrawOfferAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(await applyOfferAction(userId, route.searchId, route.homeId, "withdraw"), route.back);
}

export async function acknowledgeOfferAction(formData: FormData) {
  const route = routeOf(formData);
  if (!route) notFound();
  const userId = await actorId();
  finish(
    await applyOfferAction(userId, route.searchId, route.homeId, "acknowledge", {
      ackNote: textField(formData, "ackNote"),
    }),
    route.back,
  );
}

// The home page's offer request actions (docs/specs/ui-overhaul.md § Forms, feedback, and errors).
// They return a result instead of redirecting, so the sheet keeps what was typed and shows
// errorMessage(code) under the price. The redirecting actions above stay for other callers.

export type OfferRequestResult =
  | { ok: true; status: "draft" | "sent" | "acknowledged" | "withdrawn" | null; emailDelivered: boolean }
  | { ok: false; code: string; field?: string };

export type OfferRequestState = OfferRequestResult | null;

function idsOf(searchId: string, homeId: string) {
  return idPattern.test(searchId) && idPattern.test(homeId);
}

function refreshOffer(searchId: string, homeId: string) {
  revalidatePath(`/s/${searchId}/homes/${homeId}`);
  revalidatePath(`/s/${searchId}`);
  revalidatePath(`/s/${searchId}/offers`);
}

function settle(result: OfferActionResult, searchId: string, homeId: string): OfferRequestResult {
  if (!result.ok) return { ok: false, code: result.code };
  refreshOffer(searchId, homeId);
  return { ok: true, status: result.status, emailDelivered: result.emailDelivered };
}

async function viewerId() {
  const session = await getSession();
  return session?.user.id ?? null;
}

// The offer sheet: Save draft (intent "save") or Send to <realtor> (intent "send", which saves
// the terms first). A home with a draft updates it; one without creates it.
export async function saveOfferRequestAction(_state: OfferRequestState, formData: FormData): Promise<OfferRequestState> {
  const route = routeOf(formData);
  if (!route) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  const price = dollarsToCents(String(formData.get("offerPrice") ?? ""));
  if (price == null) return { ok: false, code: "validation", field: "offerPrice" };
  const loaded = await getHome(userId, route.searchId, route.homeId);
  if (!loaded.ok) return { ok: false, code: loaded.code };
  const terms = {
    offerPriceCents: price,
    inspection: checked(formData, "inspection"),
    financing: checked(formData, "financing"),
    appraisal: checked(formData, "appraisal"),
    saleOfCurrentHome: checked(formData, "saleOfCurrentHome"),
    contingencyOther: textField(formData, "contingencyOther"),
    note: textField(formData, "note"),
  };
  const draft = loaded.home.offerIntent?.status === "draft";
  const saved = await applyOfferAction(userId, route.searchId, route.homeId, draft ? "update" : "create", terms);
  if (!saved.ok) {
    return saved.code === "validation" ? { ok: false, code: "validation", field: "offerPrice" } : { ok: false, code: saved.code };
  }
  if (formData.get("intent") !== "send") return settle(saved, route.searchId, route.homeId);
  return settle(await applyOfferAction(userId, route.searchId, route.homeId, "send"), route.searchId, route.homeId);
}

async function transition(searchId: string, homeId: string, action: "send" | "withdraw" | "delete") {
  if (!idsOf(searchId, homeId)) return { ok: false as const, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false as const, code: "unauthenticated" };
  return settle(await applyOfferAction(userId, searchId, homeId, action), searchId, homeId);
}

export async function sendOfferRequestAction(searchId: string, homeId: string): Promise<OfferRequestResult> {
  return transition(searchId, homeId, "send");
}

export async function withdrawOfferRequestAction(searchId: string, homeId: string): Promise<OfferRequestResult> {
  return transition(searchId, homeId, "withdraw");
}

export async function deleteOfferRequestAction(searchId: string, homeId: string): Promise<OfferRequestResult> {
  return transition(searchId, homeId, "delete");
}

export async function acknowledgeOfferRequestAction(
  _state: OfferRequestState,
  formData: FormData,
): Promise<OfferRequestState> {
  const route = routeOf(formData);
  if (!route) return { ok: false, code: "not_found" };
  const userId = await viewerId();
  if (!userId) return { ok: false, code: "unauthenticated" };
  const result = await applyOfferAction(userId, route.searchId, route.homeId, "acknowledge", {
    ackNote: textField(formData, "ackNote"),
  });
  if (!result.ok && result.code === "validation") return { ok: false, code: "validation", field: "ackNote" };
  return settle(result, route.searchId, route.homeId);
}
