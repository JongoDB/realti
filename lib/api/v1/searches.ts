import { z } from "zod";
import { apiResponseSchema } from "./common";
import { pgUuidPattern } from "../../data-rights/uuid";

// Keep UUID semantics in the authoritative commands (malformed target = 404).
export const searchesParamsSchema = z.strictObject({ searchId: z.string() });
export const createSearchRequestSchema = z.strictObject({ name: z.string() });
export const renameSearchRequestSchema = createSearchRequestSchema;
export const scheduleSearchDeletionRequestSchema = z.strictObject({ confirmation: z.string().max(1024), mutationId: z.string().regex(pgUuidPattern) });

const role = z.enum(["buyer", "partner", "family", "realtor"]).or(z.string());
const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const actionKey = z.enum(["open", "open-new-tab", "rename", "invite", "leave", "delete"]);
export const searchActionSchema = z.object({ key: actionKey, href: z.string().optional() });
const actions = z.preprocess(value => {
  if (!Array.isArray(value)) return value;
  return value.filter(action => {
    if (typeof action !== "object" || action === null || !("key" in action) || typeof action.key !== "string") return true;
    return actionKey.safeParse(action.key).success;
  });
}, z.array(searchActionSchema));

export const searchDeletionDataSchema = z.discriminatedUnion("buyer", [
  z.object({ buyer: z.literal(true), requestedAt: timestamp, purgeAfter: timestamp, state: z.string(),
    name: z.string().optional(), canUndo: z.boolean(), delayed: z.boolean() }),
  z.object({ buyer: z.literal(false), requestedAt: timestamp }),
]);
const rowFields = { searchId: z.string(), role, owned: z.boolean(), actions };
export const activeSearchRowSchema = z.object({ ...rowFields, deletion: z.undefined().optional(), name: z.string(),
  homeCount: count, sharedBy: z.string().nullable(), realtorName: z.string(), onDeal: z.boolean(),
  home: z.object({ street: z.string(), source: z.string(), imageUrl: z.string().nullable(), cover: z.string().nullable() }).nullable(),
  sentIntentCount: count.optional() });
export const recoverySearchRowSchema = z.object({ ...rowFields, deletion: searchDeletionDataSchema });
export const searchesListRowSchema = z.union([activeSearchRowSchema, recoverySearchRowSchema]);
export const searchesListDataSchema = z.object({ rows: z.array(searchesListRowSchema), ownedCount: count,
  ownedSearchCap: z.number().int().positive(), deletionEnabled: z.boolean(), redirectHref: z.string().nullable() });

export const searchesListResponseSchema = apiResponseSchema(searchesListDataSchema);
export const createSearchResponseSchema = apiResponseSchema(z.object({ searchId: z.string(), href: z.string() }));
export const renameSearchResponseSchema = apiResponseSchema(z.object({}));
export const leaveSearchResponseSchema = apiResponseSchema(z.object({ href: z.string() }));
export const searchDeletionStatusResponseSchema = apiResponseSchema(searchDeletionDataSchema);
export const scheduleSearchDeletionResponseSchema = apiResponseSchema(z.object({ requestedAt: timestamp, purgeAfter: timestamp }));
export const undoSearchDeletionResponseSchema = apiResponseSchema(z.object({}));
export type SearchAction = z.infer<typeof searchActionSchema>;
export type SearchDeletionData = z.infer<typeof searchDeletionDataSchema>;
export type SearchesListRow = z.infer<typeof searchesListRowSchema>;
export type SearchesListData = z.infer<typeof searchesListDataSchema>;
export type SearchesListResponse = z.infer<typeof searchesListResponseSchema>;
