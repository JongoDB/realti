import { z } from "zod";
import { pgUuidPattern } from "../../data-rights/uuid";
import { isLocalPagePath } from "../../native/bridge";
import { apiFailureSchema, apiResponseSchema } from "./common";

export const addHomeParamsSchema = z.strictObject({ searchId: z.string() });
export const addHomePreviewRequestSchema = z.strictObject({ url: z.string() });
export const addHomeImportRequestSchema = z.strictObject({ links: z.string() });

export function addHomeValidationField(issues: readonly { path: readonly PropertyKey[] }[]): string | undefined {
  const path = issues.find(issue => issue.path.length > 0)?.path;
  if (!path) return undefined;
  // Facts are a wire envelope; trait controls use the same qualified names as
  // revisedFields, keeping traits.hoa distinct from the dues field.
  return (path[0] === "facts" && path.length > 1 ? path.slice(1) : path).map(String).join(".");
}

const text = z.string().nullable().optional();
const number = z.number().nullable().optional();
const flag = z.boolean().nullable().optional();
const traitFields = {
  hvac: text, foundation: text, garageStalls: number, stories: number, neighbors: text,
  hoa: text, subdivision: flag, jurisdiction: text, carpet: text, road: text,
  outbuilding: flag, fenced: flag, finishedBasement: flag, appliances: flag,
};
const factFields = {
  addressLine: text, city: text, state: text, zip: text, priceCents: number, beds: number,
  baths: number, sqft: number, lotSqft: number, hoaMonthlyCents: number, taxAnnualCents: number,
  yearBuilt: number, daysOnMarket: number, propertyType: text, status: text,
  parkingSpaces: number, garage: flag, summary: text,
};
// Domain normalization owns ranges, enums, trimming and provenance. The wire
// boundary owns shape/types and must never coerce or silently discard input.
export const addHomeSaveRequestSchema = z.strictObject({
  url: z.string(),
  facts: z.strictObject({ ...factFields, traits: z.strictObject(traitFields).nullable().optional() }).optional(),
  imageUrl: z.unknown().optional(), photoUrls: z.unknown().optional(),
  readReceipt: z.unknown().optional(), revisedFields: z.unknown().optional(),
});
export type AddHomeSaveRequest = z.infer<typeof addHomeSaveRequestSchema>;

const uuid = z.string().regex(pgUuidPattern);
const href = z.string().refine(isLocalPagePath);
export const addHomeContextResponseSchema = apiResponseSchema(z.object({
  searchId: uuid, names: z.array(z.string()), closeHref: href,
}));
export const addHomePreviewResponseSchema = apiResponseSchema(z.discriminatedUnion("fetched", [
  z.object({ fetched: z.literal(false), message: z.string(), readReceipt: z.string().optional() }),
  z.object({
    fetched: z.literal(true), facts: z.object(factFields), traits: z.object(traitFields),
    uncertain: z.array(z.string()), missing: z.array(z.string()), matched: z.boolean(),
    imageUrl: z.string().nullable(), photoUrls: z.array(z.string()),
    notice: z.string().optional(), readReceipt: z.string().optional(),
  }),
]));
const saveTarget = z.object({ homeId: uuid, href });
const duplicate = z.object({ ok: z.literal(false), code: z.literal("duplicate_home"), homeId: uuid, href })
  .refine(value => /^\/s\/[^/]+\/homes\/[^/]+$/.test(value.href) && value.href.endsWith(`/homes/${value.homeId}`));
export const addHomeSaveResponseSchema = z.union([
  z.object({ ok: z.literal(true), data: saveTarget }), duplicate,
  apiFailureSchema.refine(value => value.code !== "duplicate_home"),
]);
export const addHomeImportResponseSchema = apiResponseSchema(z.object({
  added: z.number().int().nonnegative(), already: z.number().int().nonnegative(),
  fromLink: z.number().int().nonnegative(), unread: z.boolean(),
  skipped: z.number().int().nonnegative(), copy: z.string(), href,
  limit: z.object({ code: z.string() }).optional(),
}));
