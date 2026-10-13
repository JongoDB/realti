"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { saveBrief } from "@/lib/brief/commands";
import type { BuyerBrief } from "@/lib/brief/model";
import { parseBrief } from "@/lib/brief/parse";
import { createCriterion, deleteCriterion } from "@/lib/criteria/commands";
import { valueKind } from "@/lib/criteria/fields";
import type { ErrorCode } from "@/lib/errors";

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

export type SaveBriefState =
  | { status: "idle" }
  | { status: "saved"; brief: BuyerBrief; at: number }
  | { status: "error"; code: ErrorCode; at: number };

function readBriefJson(raw: FormDataEntryValue | null): unknown {
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// The brief editor's Save brief (docs/specs/ui-overhaul.md § Forms, feedback, and errors). The form
// sends the whole brief as JSON in its stored shape; saveBrief parses it exactly as before. The
// result goes back to the form through useActionState, so a refusal keeps every change on screen.
export async function saveBriefAction(_previous: SaveBriefState, formData: FormData): Promise<SaveBriefState> {
  const at = Date.now();
  const searchId = String(formData.get("searchId") ?? "");
  if (!criteriaPath(searchId)) return { status: "error", code: "not_found", at };
  const session = await getSession();
  if (!session) return { status: "error", code: "unauthenticated", at };
  const input = readBriefJson(formData.get("brief"));
  const result = await saveBrief(session.user.id, searchId, input);
  if (!result.ok) return { status: "error", code: result.code, at };
  const parsed = parseBrief(input);
  if (!parsed.ok) return { status: "error", code: "validation", at };
  revalidatePath(`/s/${searchId}`, "layout");
  return { status: "saved", brief: parsed.brief, at };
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
