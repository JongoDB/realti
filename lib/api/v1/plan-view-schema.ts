import { z } from "zod";
import { navItemsResponseSchema } from "../../native/bridge";
import { apiResponseSchema } from "./common";

const text = z.string().nullable();
const extensible = <T extends readonly [string, ...string[]]>(values: T) => z.enum(values).or(z.string());
export const planSourceSchema = z.object({
  kind: extensible(["manual", "state_rule", "document"]),
  pin: z.object({ ruleId: z.string(), ruleVersion: z.string() }).nullable(),
  originalStatus: extensible(["AI-drafted", "Confirmed"]).nullable(),
  status: extensible(["AI-drafted", "Confirmed", "needs-re-check", "retired"]).nullable(),
  authorityKind: extensible(["law", "regulation", "public_form", "custom", "explanation"]).nullable(),
  checkStatus: extensible(["pass", "mismatch", "insufficient_evidence"]).nullable(),
  effectiveOn: text, verifiedAt: text, inputAsOf: text, inputAsOfZone: text, templateVerifiedOn: text,
  available: z.boolean(), url: text, quote: text, locator: text, warnings: z.array(z.string()), askRole: text,
});
export const planDateSchema = z.object({
  kind: extensible(["none", "unresolved", "proposed", "confirmed", "manual", "legacy"]),
  on: text, zone: text, cutoff: text, computedUtc: text,
  attribution: z.object({ actor: z.string(), at: z.string() }).nullable(),
  missing: z.array(z.string()), derivation: z.array(z.object({ label: z.string(), value: text })),
});
export type PlanSourceData = z.infer<typeof planSourceSchema>;
export type PlanDateData = z.infer<typeof planDateSchema>;

function knownActions<T extends z.ZodType>(key: z.ZodType, action: T) {
  return z.preprocess(value => Array.isArray(value) ? value.filter(item => {
    if (!item || typeof item !== "object" || !("key" in item) || typeof item.key !== "string") return true;
    return key.safeParse(item.key).success;
  }) : value, z.array(action));
}
const webActionKey = z.enum(["intake", "build", "refresh", "use-home"]);
const stepActionKey = z.enum(["start", "complete", "reopen", "reset", "confirm-date", "remove"]);
const webActions = knownActions(webActionKey, z.object({ key: webActionKey, href: z.string() }));
const stepActions = knownActions(stepActionKey, z.object({ key: stepActionKey }));
const guide = z.object({ kind: z.literal("buyer-agreement"), href: z.string() });
const referenceSource = z.object({ kind: z.literal("reference"), url: text, publisher: text, locator: text,
  sourcePeriod: text, effectiveOn: text, checkedAt: text, warnings: z.array(z.string()), available: z.boolean(), askRole: text });
const assistance = z.object({
  state: text, noHome: z.boolean(), eligibilityNotice: text, agencyLabel: text.optional(),
  automation: extensible(["disabled", "overdue", "current"]).nullable(), notices: z.array(z.string()),
  county: z.object({ countyFips: z.string(), name: z.string(),
    limits: z.object({ purchasePriceLimitCents: z.number(), incomeLimitOneTwoCents: z.number(), incomeLimitThreePlusCents: z.number() }).nullable(),
    effectiveFrom: text, checkedAt: z.string(), qualifications: z.array(z.string()), sources: z.array(referenceSource) }).nullable(),
  programs: z.array(z.object({ id: z.string(), name: z.string(), kind: extensible(["mortgage", "assistance", "directory"]),
    url: z.string(), fallbackUrl: text, summary: text, publicCriteria: z.array(z.string()), stale: z.boolean(), sources: z.array(referenceSource) })),
});
const previewRow = z.object({ title: z.string(), fullText: text, reason: z.string(), phase: z.string(),
  ownerRole: text, ownerLabel: text, date: planDateSchema, source: planSourceSchema, requiredDocumentRole: text,
  guide: guide.optional(), reference: assistance.optional() });
const storedRow = z.object({ id: z.string(), title: z.string(), reason: z.string(), phase: z.string(), status: z.string(),
  ownerRole: z.string(), ownerLabel: z.string(), date: planDateSchema, source: planSourceSchema,
  readOnlyReason: text, dueState: text, actions: stepActions });
const comparisonFields = z.object({ title: z.string(), reason: z.string(), domain: z.string(), ownerRole: z.string(),
  assigned: z.boolean(), source: planSourceSchema, date: planDateSchema });
const comparison = z.object({ stepId: z.string().optional(), old: comparisonFields, proposed: comparisonFields.nullable(), causes: z.array(z.string()), notices: z.array(z.string()) });
const review = z.discriminatedUnion("state", [
  z.object({ state: z.literal("available"), changes: z.array(comparison), proposals: z.array(comparison), gaps: z.array(z.string()), warnings: z.array(z.string()), href: z.string() }),
  z.object({ state: z.literal("unavailable"), code: z.string(), href: z.string() }),
]);
const viewer = z.object({ userId: z.string(), name: z.string(), role: extensible(["buyer", "partner", "realtor"]) });
const context = z.object({ id: z.string(), address: text }).nullable();
const base = z.object({ searchId: z.string(), searchName: z.string(), viewer, nav: navItemsResponseSchema,
  allSearches: z.boolean(), phase: z.string(), context, notice: z.string(), guidance: text, reviewGaps: z.array(z.string()), actions: webActions });
const count = z.number().int().nonnegative();
export const planDataSchema = z.discriminatedUnion("mode", [
  base.extend({ mode: z.literal("preview"), preview: z.object({ steps: z.array(previewRow), later: z.array(previewRow) }) }),
  base.extend({ mode: z.literal("stored"),
    groups: z.object({ open: z.array(storedRow), afterClosing: z.array(storedRow), later: z.array(previewRow), completed: z.array(storedRow), earlier: z.array(storedRow) }),
    counts: z.object({ open: count, afterClosing: count, later: count, completed: count, earlier: count }),
    nextUp: z.object({ id: z.string(), title: z.string() }).nullable(), review }),
]);
const completion = z.object({ stepId: z.string(), title: z.string(), status: z.string(), version: z.string(),
  ownerRole: z.string(), ownerLabel: z.string(), requiresNote: z.boolean(), canChange: z.boolean(), canReset: z.boolean(), readOnlyReason: text.optional(),
  completed: z.object({ actor: z.string(), at: z.string(), ownerRole: z.string() }).nullable(),
  history: z.array(z.object({ event: z.string(), at: z.string(), actor: z.string(), ownerRole: text, note: text })) });
export const planStepDataSchema = z.object({ searchId: z.string(), searchName: z.string(), viewer, phase: z.string(), context,
  row: storedRow.extend({ fullText: text }), completion,
  documents: z.array(z.object({ title: text, available: z.boolean(), metadataOnly: z.boolean() })), requiredDocumentRole: text,
  guide: guide.optional(), reference: assistance.optional(),
  reminder: z.object({ reminders: z.boolean(), service: extensible(["available", "unavailable", "delayed"]), needsOwner: z.boolean(),
    canEnable: z.boolean(), outcome: extensible(["none", "not_sent", "accepted", "delivered"]), href: z.string() }).optional(),
});
export const planResponseSchema = apiResponseSchema(planDataSchema);
export const planStepResponseSchema = apiResponseSchema(planStepDataSchema);
export type PlanData = z.infer<typeof planDataSchema>;
export type PlanStepData = z.infer<typeof planStepDataSchema>;
export type PlanStoredRow = z.infer<typeof storedRow>;
export type PlanPreviewRowData = z.infer<typeof previewRow>;
export type PlanReviewData = z.infer<typeof review>;
