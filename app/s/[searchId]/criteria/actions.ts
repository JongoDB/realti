"use server";

import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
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
