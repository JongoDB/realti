"use server";

import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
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
