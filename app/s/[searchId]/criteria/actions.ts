"use server";

import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { saveBrief } from "@/lib/brief/commands";
import { listingStatusValues, propertyTypeValues } from "@/lib/brief/model";
import { createCriterion, deleteCriterion } from "@/lib/criteria/commands";
import { valueKind } from "@/lib/criteria/fields";

const searchIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function criteriaPath(searchId: string) {
  if (!searchIdPattern.test(searchId)) return null;
  return `/s/${searchId}/criteria`;
}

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

function readPlainNumber(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

function readNumber(field: string, raw: string): number | null {
  const kind = valueKind(field);
  if (kind === "money") return dollarsToCents(raw);
  if (kind === "number") return readPlainNumber(raw);
  return null;
}

function readInput(form: FormData) {
  const polarity = String(form.get("polarity") ?? "");
  const field = String(form.get("field") ?? "");
  const operator = String(form.get("operator") ?? "");
  if (operator === "between") {
    const min = readNumber(field, String(form.get("min") ?? ""));
    const max = readNumber(field, String(form.get("max") ?? ""));
    if (min == null || max == null) return null;
    return { polarity, field, operator, value: { min, max } };
  }
  if (operator === "in" || operator === "not_in") {
    const values = String(form.get("values") ?? "")
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);
    return { polarity, field, operator, value: { values } };
  }
  if (field === "garage") {
    const raw = String(form.get("value") ?? "");
    if (raw !== "true" && raw !== "false") return null;
    return { polarity, field, operator, value: { value: raw === "true" } };
  }
  const kind = valueKind(field);
  if (kind === "money" || kind === "number") {
    const numeric = readNumber(field, String(form.get("value") ?? ""));
    if (numeric == null) return null;
    return { polarity, field, operator, value: { value: numeric } };
  }
  return { polarity, field, operator, value: { value: String(form.get("value") ?? "") } };
}

export async function createCriterionAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = criteriaPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const input = readInput(formData);
  const result = input
    ? await createCriterion(session?.user.id ?? null, searchId, input)
    : { ok: false as const, code: "validation" as const };
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${path}?error=${result.code}&field=criterion`);
  redirect(path);
}

function allowList<T extends string>(form: FormData, name: string, allowed: readonly T[]): T[] | null {
  const picked = new Set(form.getAll(name).map(String));
  const values = allowed.filter((value) => picked.has(value));
  return values.length ? values : null;
}

function tokens(raw: string, splitter: RegExp): string[] | null {
  const text = raw.trim();
  if (!text) return null;
  const parts = text.split(splitter).map((part) => part.trim()).filter((part) => part.length > 0);
  return parts.length ? parts : null;
}

function optionalNumber(raw: string): number | null | "invalid" {
  const text = raw.trim();
  if (!text) return null;
  if (!/^\d+(\.\d+)?$/.test(text)) return "invalid";
  const value = Number(text);
  return Number.isFinite(value) ? value : "invalid";
}

function readBriefForm(form: FormData) {
  const minAcres = optionalNumber(String(form.get("minAcres") ?? ""));
  const maxAcres = optionalNumber(String(form.get("maxAcres") ?? ""));
  const minSqft = optionalNumber(String(form.get("minSqft") ?? ""));
  const maxSqft = optionalNumber(String(form.get("maxSqft") ?? ""));
  const minBeds = optionalNumber(String(form.get("minBeds") ?? ""));
  const maxBeds = optionalNumber(String(form.get("maxBeds") ?? ""));
  const minBaths = optionalNumber(String(form.get("minBaths") ?? ""));
  const maxBaths = optionalNumber(String(form.get("maxBaths") ?? ""));
  const minParkingSpaces = optionalNumber(String(form.get("minParking") ?? ""));
  const maxParkingSpaces = optionalNumber(String(form.get("maxParking") ?? ""));
  const minStories = optionalNumber(String(form.get("minStories") ?? ""));
  const maxStories = optionalNumber(String(form.get("maxStories") ?? ""));
  const minGarageStalls = optionalNumber(String(form.get("minGarageStalls") ?? ""));
  const maxGarageStalls = optionalNumber(String(form.get("maxGarageStalls") ?? ""));
  const minYearBuilt = optionalNumber(String(form.get("minYear") ?? ""));
  const maxYearBuilt = optionalNumber(String(form.get("maxYear") ?? ""));
  const minDaysOnMarket = optionalNumber(String(form.get("minDays") ?? ""));
  const maxDaysOnMarket = optionalNumber(String(form.get("maxDays") ?? ""));
  const priceText = String(form.get("maxPrice") ?? "").trim();
  const minPriceText = String(form.get("minPrice") ?? "").trim();
  const hoaText = String(form.get("maxHoa") ?? "").trim();
  const taxText = String(form.get("maxTax") ?? "").trim();
  const minPerSqftText = String(form.get("minPricePerSqft") ?? "").trim();
  const perSqftText = String(form.get("maxPricePerSqft") ?? "").trim();
  const maxPriceCents = priceText ? dollarsToCents(priceText) : null;
  const minPriceCents = minPriceText ? dollarsToCents(minPriceText) : null;
  const minPricePerSqftCents = minPerSqftText ? dollarsToCents(minPerSqftText) : null;
  const maxPricePerSqftCents = perSqftText ? dollarsToCents(perSqftText) : null;
  const maxHoaMonthlyCents = hoaText ? dollarsToCents(hoaText) : null;
  const maxTaxAnnualCents = taxText ? dollarsToCents(taxText) : null;
  if (
    minAcres === "invalid" ||
    maxAcres === "invalid" ||
    minSqft === "invalid" ||
    maxSqft === "invalid" ||
    minBeds === "invalid" ||
    maxBeds === "invalid" ||
    minBaths === "invalid" ||
    maxBaths === "invalid" ||
    minParkingSpaces === "invalid" ||
    maxParkingSpaces === "invalid" ||
    minStories === "invalid" ||
    maxStories === "invalid" ||
    minGarageStalls === "invalid" ||
    maxGarageStalls === "invalid" ||
    minYearBuilt === "invalid" ||
    maxYearBuilt === "invalid" ||
    minDaysOnMarket === "invalid" ||
    maxDaysOnMarket === "invalid" ||
    (priceText && maxPriceCents == null) ||
    (minPriceText && minPriceCents == null) ||
    (hoaText && maxHoaMonthlyCents == null) ||
    (taxText && maxTaxAnnualCents == null) ||
    (minPerSqftText && minPricePerSqftCents == null) ||
    (perSqftText && maxPricePerSqftCents == null)
  ) {
    return null;
  }
  return {
    allowedPropertyTypes: allowList(form, "allowType", propertyTypeValues),
    allowedStatuses: allowList(form, "allowStatus", listingStatusValues),
    allowedCities: tokens(String(form.get("cities") ?? ""), /,/),
    allowedStates: tokens(String(form.get("states") ?? ""), /[,\s]+/),
    allowedZips: tokens(String(form.get("zips") ?? ""), /[,\s]+/),
    minAcres,
    maxAcres,
    minSqft,
    maxSqft,
    minBeds,
    maxBeds,
    minBaths,
    maxBaths,
    minParkingSpaces,
    maxParkingSpaces,
    minStories,
    maxStories,
    minGarageStalls,
    maxGarageStalls,
    minPricePerSqftCents,
    maxPricePerSqftCents,
    minYearBuilt,
    maxYearBuilt,
    minDaysOnMarket,
    maxDaysOnMarket,
    minPriceCents,
    maxPriceCents,
    maxHoaMonthlyCents,
    maxTaxAnnualCents,
  };
}

export async function saveBriefAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = criteriaPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const input = readBriefForm(formData);
  const result = input
    ? await saveBrief(session?.user.id ?? null, searchId, input)
    : { ok: false as const, code: "validation" as const };
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${path}?error=${result.code}&field=brief`);
  redirect(path);
}

export async function deleteCriterionAction(formData: FormData) {
  const searchId = String(formData.get("searchId") ?? "");
  const path = criteriaPath(searchId);
  if (!path) notFound();
  const session = await getSession();
  const result = await deleteCriterion(session?.user.id ?? null, searchId, String(formData.get("criterionId") ?? ""));
  if (!result.ok && result.code === "unauthenticated") redirect("/login");
  if (!result.ok && result.code === "not_found") notFound();
  if (!result.ok) redirect(`${path}?error=${result.code}&field=criterion`);
  redirect(path);
}
