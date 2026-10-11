"use server";

import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { saveHome, updateHome, type HomeFactsInput } from "@/lib/homes/commands";
import { completePhoto, deletePhoto } from "@/lib/photos/complete";

const searchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function textOrNull(form: FormData, name: string) {
  const value = form.get(name);
  if (value == null) return null;
  const text = String(value).trim();
  return text ? text : null;
}

function readMoney(form: FormData, name: string): number | null | "invalid" {
  const value = form.get(name);
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const cents = dollarsToCents(text);
  return cents == null ? "invalid" : cents;
}

function readWhole(form: FormData, name: string): number | null | "invalid" {
  const text = textOrNull(form, name);
  if (text == null) return null;
  if (!/^\d+$/.test(text)) return "invalid";
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : "invalid";
}

function readHalf(form: FormData, name: string): number | null | "invalid" {
  const text = textOrNull(form, name);
  if (text == null) return null;
  if (!/^\d+(\.[05])?$/.test(text)) return "invalid";
  const value = Number(text);
  return Number.isFinite(value) ? value : "invalid";
}

function readFacts(form: FormData): { ok: true; facts: HomeFactsInput } | { ok: false; field: string } {
  const facts: HomeFactsInput = {};
  const price = readMoney(form, "price");
  if (price === "invalid") return { ok: false, field: "price" };
  const hoa = readMoney(form, "hoa");
  if (hoa === "invalid") return { ok: false, field: "hoa" };
  const tax = readMoney(form, "tax");
  if (tax === "invalid") return { ok: false, field: "tax" };
  const beds = readWhole(form, "beds");
  if (beds === "invalid") return { ok: false, field: "beds" };
  const sqft = readWhole(form, "sqft");
  if (sqft === "invalid") return { ok: false, field: "sqft" };
  const lotSqft = readWhole(form, "lotSqft");
  if (lotSqft === "invalid") return { ok: false, field: "lotSqft" };
  const yearBuilt = readWhole(form, "yearBuilt");
  if (yearBuilt === "invalid") return { ok: false, field: "yearBuilt" };
  const daysOnMarket = readWhole(form, "daysOnMarket");
  if (daysOnMarket === "invalid") return { ok: false, field: "daysOnMarket" };
  const baths = readHalf(form, "baths");
  if (baths === "invalid") return { ok: false, field: "baths" };
  const parkingSpaces = readHalf(form, "parkingSpaces");
  if (parkingSpaces === "invalid") return { ok: false, field: "parkingSpaces" };
  const garageRaw = textOrNull(form, "garage");
  if (garageRaw != null && garageRaw !== "true" && garageRaw !== "false") {
    return { ok: false, field: "garage" };
  }
  facts.addressLine = textOrNull(form, "addressLine");
  facts.city = textOrNull(form, "city");
  facts.state = textOrNull(form, "state");
  facts.zip = textOrNull(form, "zip");
  facts.priceCents = price;
  facts.hoaMonthlyCents = hoa;
  facts.taxAnnualCents = tax;
  facts.beds = beds;
  facts.baths = baths;
  facts.sqft = sqft;
  facts.lotSqft = lotSqft;
  facts.yearBuilt = yearBuilt;
  facts.daysOnMarket = daysOnMarket;
  facts.parkingSpaces = parkingSpaces;
  facts.propertyType = textOrNull(form, "propertyType");
  facts.status = textOrNull(form, "status");
  facts.summary = textOrNull(form, "summary");
  facts.garage = garageRaw == null ? null : garageRaw === "true";
  return { ok: true, facts };
}

export async function saveHomeAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  if (!searchIdPattern.test(searchId)) notFound();
  const base = `/s/${searchId}/homes/new`;
  const session = await getSession();
  if (!session) redirect("/login");
  const facts = readFacts(formData);
  if (!facts.ok) redirect(`${base}?error=validation&field=${facts.field}`);
  const result = await saveHome(session?.user.id ?? null, searchId, {
    url: String(formData.get("url") ?? ""),
    facts: facts.facts,
  });
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok && result.code === "duplicate_home") {
    redirect(`/s/${searchId}/homes/${result.homeId}?duplicate=1`);
  }
  if (!result.ok) redirect(`${base}?error=${result.code}`);
  redirect(`/s/${searchId}/homes/${result.homeId}`);
}

export async function updateHomeAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const homeId = String(formData.get("homeId") ?? "");
  if (!searchIdPattern.test(searchId)) notFound();
  const base = `/s/${searchId}/homes/${homeId}/edit`;
  const session = await getSession();
  if (!session) redirect("/login");
  const facts = readFacts(formData);
  if (!facts.ok) redirect(`${base}?error=validation&field=${facts.field}`);
  const result = await updateHome(session?.user.id ?? null, searchId, homeId, facts.facts);
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${base}?error=${result.code}`);
  redirect(`/s/${searchId}/homes/${homeId}`);
}

export async function completePhotoAction(searchId: string, homeId: string, storageKey: string) {
  const session = await getSession();
  return completePhoto(session?.user.id ?? null, searchId, homeId, storageKey);
}

export async function deletePhotoAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const homeId = String(formData.get("homeId") ?? "");
  const photoId = String(formData.get("photoId") ?? "");
  if (!searchIdPattern.test(searchId)) notFound();
  const session = await getSession();
  if (!session) redirect("/login");
  const result = await deletePhoto(session.user.id, searchId, homeId, photoId);
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`/s/${searchId}/homes/${homeId}?error=${result.code}`);
  redirect(`/s/${searchId}/homes/${homeId}`);
}
