import "server-only";
import { and, count, eq, gte, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { requireMember } from "../authz";
import { lockSearchFence } from "../data-rights/guards";
import { getDb } from "../db/client";
import { memberships, ruleCorrections, ruleSources } from "../db/schema";
import { correctionCopy } from "../copy/state-rules";
import { correctionCap } from "../limits";
import { logEvent } from "../log";
import { readPlanScreen } from "../plans/screen";
import { correctionCategories, correctionEnums, correctionFields, type CorrectionField } from "./correction-fields";

// docs/specs/state-rules.md § Owner review and Suggest a correction (RLT-40). Structured intake
// only: no prose, quote, URL, document or attachment field, no AI call and no source fetch.
const permittedRights = ["public_government", "permitted_public"];

const valueSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("number"), value: z.number().finite().min(-1e12).max(1e12) }),
  z.strictObject({ type: z.literal("boolean"), value: z.boolean() }),
  z.strictObject({ type: z.literal("date"), value: z.iso.date() }),
  z.strictObject({ type: z.literal("enum"), value: z.string().regex(/^[A-Za-z_-]{1,40}$/) }),
]);

const inputSchema = z.strictObject({
  ruleId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/),
  ruleVersion: z.string().regex(/^[1-9]\d{0,8}$/),
  homeId: z.uuid().optional(),
  category: z.enum(correctionCategories),
  field: z.enum(Object.keys(correctionFields) as [CorrectionField, ...CorrectionField[]]),
  value: valueSchema.optional(),
  sourceId: z.string().regex(/^[A-Za-z0-9._-]{1,200}$/).optional(),
  locator: z.strictObject({ kind: z.enum(["page", "section"]), value: z.number().int().min(1).max(100_000) }).optional(),
}).superRefine((input, ctx) => {
  const expected = correctionFields[input.field];
  if (!input.value) return;
  if (expected === "none" || input.value.type !== expected) ctx.addIssue({ code: "custom", message: "value" });
  else if (input.value.type === "enum" && !(correctionEnums[input.field] ?? []).includes(input.value.value)) ctx.addIssue({ code: "custom", message: "value" });
});
export type CorrectionInput = z.infer<typeof inputSchema>;

type Denied = { ok: false; code: "unauthenticated" | "not_found" | "forbidden" | "validation" | "rate_limited" };

// The agent must currently see this exact rule pin in their own identity-free Plan preview.
async function previewShowsPin(actor: string, searchId: string, pin: { ruleId: string; ruleVersion: string }, homeId?: string) {
  // Undefined means the Plan's active home, as the Plan page reads it; null would mean no home.
  const screen = await readPlanScreen(actor, searchId, homeId);
  if (!screen.ok || screen.mode !== "preview") return false;
  return [...screen.preview.steps, ...screen.preview.later].some(row =>
    row.source.kind === "state_rule" && row.source.pin?.ruleId === pin.ruleId && row.source.pin.ruleVersion === pin.ruleVersion);
}

async function agentAccess(actor: string | null, searchId: string): Promise<{ ok: true; userId: string } | Denied> {
  const access = await requireMember(actor, searchId, ["realtor"]);
  return access.ok ? { ok: true, userId: access.userId } : access;
}

// Registered, permitted public sources: title and URL only, never snapshots or notes.
export async function listCorrectionSources() {
  const rows = await getDb().select({ sourceId: ruleSources.sourceId, title: ruleSources.publisher, url: ruleSources.canonicalUrl })
    .from(ruleSources).where(inArray(ruleSources.rights, permittedRights)).orderBy(ruleSources.publisher, ruleSources.sourceId).limit(200);
  return rows.map(row => ({ sourceId: row.sourceId, title: row.title, url: row.url }));
}

export async function correctionOptions(actor: string | null, searchId: string, pin: { ruleId: string; ruleVersion: string }) {
  const access = await agentAccess(actor, searchId);
  if (!access.ok) return access;
  if (!await previewShowsPin(access.userId, searchId, pin)) return { ok: false as const, code: "not_found" as const };
  return { ok: true as const, sources: await listCorrectionSources(), fields: correctionFields, enums: correctionEnums, categories: correctionCategories };
}

function sqlState(error: unknown): string | null {
  if (typeof error !== "object" || !error) return null;
  if ("code" in error && typeof (error as { code: unknown }).code === "string") return (error as { code: string }).code;
  return "cause" in error ? sqlState((error as { cause: unknown }).cause) : null;
}

export async function submitCorrection(actor: string | null, searchId: string, raw: unknown):
  Promise<{ ok: true; receiptId: string; message: string } | Denied> {
  const access = await agentAccess(actor, searchId);
  if (!access.ok) return access;
  const parsed = inputSchema.safeParse(raw);
  // Never echo or log rejected values.
  if (!parsed.success) return { ok: false, code: "validation" };
  const input = parsed.data;
  if (!await previewShowsPin(access.userId, searchId, input, input.homeId)) return { ok: false, code: "not_found" };
  if (input.sourceId) {
    const [source] = await getDb().select({ id: ruleSources.sourceId }).from(ruleSources)
      .where(and(eq(ruleSources.sourceId, input.sourceId), inArray(ruleSources.rights, permittedRights)));
    if (!source) return { ok: false, code: "validation" };
  }
  try {
    const result = await getDb().transaction(async tx => {
      if (!await lockSearchFence(tx, access.userId, searchId)) return { ok: false as const, code: "not_found" as const };
      const [member] = await tx.select({ id: memberships.id }).from(memberships)
        .where(and(eq(memberships.searchId, searchId), eq(memberships.userId, access.userId), eq(memberships.role, "realtor"), isNull(memberships.removedAt))).for("share");
      if (!member) return { ok: false as const, code: "not_found" as const };
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('rule-correction-cap'), hashtext(${access.userId}))`);
      const [today] = await tx.select({ n: count() }).from(ruleCorrections)
        .where(and(eq(ruleCorrections.submitterId, access.userId), gte(ruleCorrections.createdAt, sql`date_trunc('day', now() at time zone 'utc') at time zone 'utc'`)));
      if (Number(today?.n ?? 0) >= correctionCap.perDay) return { ok: false as const, code: "rate_limited" as const };
      const [row] = await tx.insert(ruleCorrections).values({
        ruleId: input.ruleId, version: Number(input.ruleVersion), submitterId: access.userId, submitterAttribution: "recorded", submitterRole: "agent",
        category: input.category, field: input.field, suggestedValue: input.value ?? null, sourceId: input.sourceId ?? null, locator: input.locator ?? null,
      }).returning({ id: ruleCorrections.id });
      return { ok: true as const, receiptId: row.id };
    });
    if (!result.ok) return result;
    logEvent({ msg: "rule correction submitted", event: "rules.correction_submitted", userId: access.userId, searchId, ruleId: input.ruleId, ruleVersion: Number(input.ruleVersion) });
    return { ...result, message: correctionCopy.correctionReceived };
  } catch (error) {
    // The pinned version is not loaded in this database.
    if (sqlState(error) === "23503") return { ok: false, code: "not_found" };
    throw error;
  }
}
