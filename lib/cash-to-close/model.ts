// Internal calculation for already-authorized server input; no user path calls
// this module until RLT-48 PR2. These DTOs are not persisted intake wrappers.
import "server-only";
import { z } from "zod";
import { costCategoryKeys } from "./categories";
import type { Evaluation } from "../state-rules/evaluate";
import type { StatePack } from "../state-rules/model";
import type { CostPayerMap } from "../cost-payers/model";

const money = z.number().int().min(0).max(10_000_000_000);
const plain = z.string().min(1).max(100).refine(value => !/[\p{Cc}\p{Cf}<>]|\{\{|\$\{/u.test(value), "Plain text required");
const id = z.string().regex(/^[A-Za-z0-9._-]{1,200}$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const category = z.enum(costCategoryKeys);
// Reject explicit identifier forms only; this does not infer personal names or
// establish that arbitrary free text is free of private information.
const organizationLabelSchema = plain.refine(value => ![
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i,
  /(?:^|[^\d])(?:\+?1[ .-]?)?(?:\(\d{3}\)|\d{3})[ .-]?\d{3}[ .-]?\d{4}(?!\d)/,
  /\b\d{3}[ -]\d{2}[ -]\d{4}\b|\b\d{9}\b/,
  /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/i,
  /\b(?:account|acct|loan|routing|ssn)\s*(?:#|number\b|no\.?\b|:)\s*[a-z0-9-]+/i,
  /\b(?:account|acct|loan|routing|ssn)\s+[a-z0-9-]*\d[a-z0-9-]*/i,
  /\b(?:https?:\/\/|www\.)/i,
].some(pattern => pattern.test(value)), "Organization name only; omit contact and account identifiers");
const sourceRefSchema = z.strictObject({
  kind: z.enum(["household", "loan_estimate", "provider_quote", "professional_report"]),
  sourceDate: z.iso.date().nullable(), leSection: plain.nullable(), leItem: plain.nullable(),
  organizationLabel: organizationLabelSchema.optional(),
  providerRole: z.enum(["agent", "attorney", "title", "lender", "inspector", "insurance"]).optional(),
});
const priceSchema = z.strictObject({
  kind: z.enum(["entered", "home", "offer"]), amountCents: money, sourceRef: sourceRefSchema, basisHash: hash,
  needsConfirmation: z.boolean().optional(),
});
const downPaymentSchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("cents"), value: money }),
  z.strictObject({ mode: z.literal("bps"), value: z.number().int().min(0).max(10_000) }),
]);
const unique = <T>(values: T[]) => new Set(values).size === values.length;
const costSchema = z.strictObject({
  id: z.uuid(), category, label: plain, lowCents: money, highCents: money,
  timing: z.enum(["settlement", "before_closing", "already_paid", "unknown"]),
  sourceRef: sourceRefSchema, basisHash: hash, needsConfirmation: z.boolean().optional(),
  creditConfirmation: z.strictObject({ role: z.enum(["title", "attorney"]), confirmedOn: z.iso.date(), notAlreadyIncluded: z.literal(true) }).optional(),
  includedCreditIds: z.array(z.uuid()).max(20).refine(unique, "Duplicate credit reference").optional(),
  ruleBinding: z.strictObject({ ruleId: id, version: z.number().int().min(1).max(2_147_483_647) }).optional(),
  covers: z.strictObject({
    componentIds: z.array(id).max(256).refine(unique, "Duplicate component reference"),
    categories: z.array(category).max(costCategoryKeys.length).refine(unique, "Duplicate category reference"),
    confirmed: z.boolean(),
  }).optional(),
}).refine(value => value.lowCents <= value.highCents, "Cost range endpoints are inverted")
  .refine(value => value.sourceRef.kind !== "loan_estimate" || value.lowCents === value.highCents, "Loan Estimate entries require an exact amount")
  .refine(value => value.lowCents === value.highCents || ["provider_quote", "professional_report"].includes(value.sourceRef.kind), "Cost ranges require a provider source");
const paymentShape = {
  id: z.uuid(), amountCents: money, sourceRef: sourceRefSchema, basisHash: hash,
  confirmation: z.strictObject({ role: z.enum(["lender", "title", "attorney"]), confirmedOn: z.iso.date(), notAlreadyIncluded: z.literal(true) }).optional(),
  needsConfirmation: z.boolean().optional(),
};
const depositSchema = z.strictObject({ ...paymentShape, kind: z.enum(["deposit", "purchase_funds"]).optional() });
const creditSchema = z.strictObject({ ...paymentShape, kind: z.enum(["lender", "assistance", "settlement"]).optional() });
const titleCoverageSchema = z.strictObject({
  policies: z.enum(["owner", "lender", "both", "unknown"]),
  search: z.enum(["yes", "no", "unknown"]), settlement: z.enum(["yes", "no", "unknown"]), addOns: z.enum(["yes", "no", "unknown"]),
});
const titleLayoutSchema = z.enum(["quote", "loan_estimate", "unknown"]);
const displayTotalSchema = z.strictObject({ kind: z.enum(["closing_costs", "cash_to_close"]), amountCents: money, sourceRef: sourceRefSchema });

export const costInputSchema = z.strictObject({
  calculatedAt: z.iso.datetime(), price: priceSchema.nullable(), financing: z.enum(["cash", "conventional", "fha", "va", "usda", "other"]).nullable(),
  downPayment: downPaymentSchema.nullable(), costs: z.array(costSchema).max(50),
  notApplicable: z.array(category).max(costCategoryKeys.length).refine(unique, "Duplicate not-applicable category"),
  deposits: z.array(depositSchema).max(20), credits: z.array(creditSchema).max(20),
  noDeposits: z.boolean(), noCredits: z.boolean(), noAdditionalCosts: z.boolean(),
  titleLayout: titleLayoutSchema.optional(), titleCoverage: titleCoverageSchema.optional(),
  displayTotals: z.array(displayTotalSchema).max(2).optional(),
}).superRefine((value, ctx) => {
  if (value.deposits.length + value.credits.length > 20) ctx.addIssue({ code: "custom", message: "Too many deposit and credit entries" });
  const ids = [...value.costs, ...value.deposits, ...value.credits].map(entry => entry.id);
  if (!unique(ids)) ctx.addIssue({ code: "custom", message: "Duplicate entry ID" });
  const sourceItems = new Set<string>();
  const normalize = (part: string) => part.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
  for (const entry of [...value.costs, ...value.deposits, ...value.credits]) {
    const source = entry.sourceRef;
    if (source.kind !== "loan_estimate" || source.leSection === null || source.leItem === null) continue;
    const section = normalize(source.leSection), item = normalize(source.leItem);
    if (!section || !item) continue;
    // Date changes do not select a revision of a disclosed item. Display-only
    // document totals are intentionally outside these additive/deductible rows.
    const key = JSON.stringify([section, item]);
    if (sourceItems.has(key)) ctx.addIssue({ code: "custom", message: "Duplicate Loan Estimate source item" });
    sourceItems.add(key);
  }
});

export type SourceRef = z.infer<typeof sourceRefSchema>;
export type PriceSelection = z.infer<typeof priceSchema>;
export type DownPayment = z.infer<typeof downPaymentSchema>;
export type CostEntry = z.infer<typeof costSchema>;
export type DepositEntry = z.infer<typeof depositSchema>;
export type CreditEntry = z.infer<typeof creditSchema>;
export type TitleCoverage = z.infer<typeof titleCoverageSchema>;
export type TitleLayout = z.infer<typeof titleLayoutSchema>;
export type DisplayTotal = z.infer<typeof displayTotalSchema>;
export type EstimateInput = z.infer<typeof costInputSchema>;
export type CostPrecision = "Exact entered figure" | "Calculated estimate" | "Entered range" | "Not applicable" | "Not on file";
export type GuidanceInput = { evaluation: Evaluation | null; packs: StatePack[]; monetaryGuidanceAllowed: boolean; payerMap: CostPayerMap | null };

export function parseCostInput(input: unknown): EstimateInput {
  const parsed = costInputSchema.safeParse(input);
  if (!parsed.success) throw new Error("Invalid cash-to-close input");
  return parsed.data;
}
