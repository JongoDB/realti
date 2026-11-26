import { z } from "zod";
import { apiResponseSchema } from "./common";

// Path syntax belongs to the commands: malformed UUIDs retain their not_found result.
export const homesParamsSchema = z.object({ searchId: z.string() });
export const homeParamsSchema = homesParamsSchema.extend({ homeId: z.string() });
export const homesListQuerySchema = z.record(z.string(), z.union([z.string(), z.array(z.string())]));

const roleSchema = z.enum(["buyer", "partner", "family", "realtor"]);
const voteSchema = z.enum(["yes", "maybe", "no"]);
const countSchema = z.number().int().nonnegative();
const personSchema = z.object({ userId: z.string(), name: z.string(), role: roleSchema });
const homeActionSchema = z.object({
  key: z.enum(["open", "open-new-tab", "listing", "copy-address", "edit", "select", "remove"]),
  href: z.string().optional(),
});

export const homeCardSchema = z.object({
  id: z.string(),
  city: z.string().nullable(),
  state: z.string().nullable(),
  addressLine: z.string().nullable(),
  zip: z.string().nullable(),
  priceCents: z.number().nullable(),
  beds: z.number().nullable(),
  baths: z.number().nullable(),
  sqft: z.number().nullable(),
  lotSqft: z.number().nullable(),
  status: z.string().nullable(),
  source: z.enum(["zillow", "redfin", "realtor", "other"]),
  canonicalUrl: z.string(),
  displayHost: z.string(),
  imageUrl: z.string().nullable(),
  listingPhotoUrls: z.array(z.string()).max(12),
  listingPhotoCount: countSchema,
  missingListingPhotos: z.boolean(),
  uploadedPhotos: z.array(z.object({ id: z.string(), url: z.string(), addedBy: z.string(), mine: z.boolean() })),
  uploadedPhotoCount: countSchema,
  coverPhotoUrl: z.string().nullable(),
  matchOverall: z.enum(["pass", "fail", "unknown", "unevaluated"]),
  firstFailLabel: z.string().nullable(),
  pile: z.enum(["worth", "check", "ruled", "unscored"]).nullable(),
  fitLabel: z.string().nullable(),
  bonusLabel: z.string().nullable(),
  briefFailLabel: z.string().nullable(),
  briefFailLabels: z.array(z.string()),
  tally: z.object({ yes: countSchema, maybe: countSchema, no: countSchema, unvoted: countSchema }),
  myVote: voteSchema.nullable(),
  voters: z.array(personSchema.extend({ vote: voteSchema })),
  fit: z.object({ pass: countSchema, fail: countSchema, unknown: countSchema, total: countSchema }).nullable(),
  missLabel: z.string().nullable(),
  commentCount: countSchema,
  waitingOnRealtor: z.boolean(),
  canRemove: z.boolean(),
  addedByUserId: z.string(),
  addedByName: z.string(),
  formerMember: z.boolean(),
  createdAt: z.string(),
  propertyType: z.string().nullable(),
  actions: z.array(homeActionSchema),
});

export const homesListStateSchema = z.object({
  q: z.string(),
  view: z.enum(["all", "turn", "worth", "check", "ruled"]),
  sort: z.enum(["fit", "new", "price-asc", "price-desc"]),
  group: z.string(),
  filters: z.object({
    myVote: z.string(), status: z.string(), propertyType: z.string(), site: z.string(),
    addedBy: z.string(), minBeds: z.string(), minBaths: z.string(), maxPrice: z.string(),
    addedFrom: z.string(), addedThrough: z.string(),
  }),
});

export const homesListDataSchema = z.object({
  searchId: z.string(),
  searchName: z.string(),
  viewer: personSchema,
  state: homesListStateSchema,
  homes: z.array(homeCardSchema),
  groups: z.array(z.object({ key: z.string(), title: z.string(), homeIds: z.array(z.string()) })),
  savers: z.array(z.object({ userId: z.string(), name: z.string(), formerMember: z.boolean() })),
  counts: z.object({ all: countSchema, turn: countSchema, worth: countSchema, check: countSchema, ruled: countSchema }),
  briefActive: z.boolean(),
  briefSaved: z.boolean(),
  briefChips: z.array(z.string()),
  buyerName: z.string().nullable(),
  householdRail: z.object({ homeCount: countSchema, members: z.array(personSchema.extend({ toVote: countSchema })) }),
});

export const homesListResponseSchema = apiResponseSchema(homesListDataSchema);
export const voteRequestSchema = z.strictObject({ vote: voteSchema });
export const voteResponseSchema = apiResponseSchema(z.strictObject({}));
export const removeHomeResponseSchema = apiResponseSchema(z.object({ homeId: z.string() }));
export const removeHomesRequestSchema = z.object({ homeIds: z.array(z.string()) });
export const removeHomesResponseSchema = apiResponseSchema(z.object({
  removed: z.array(z.string()), kept: z.array(z.string()), missing: z.array(z.string()),
}));

export type HomesListData = z.infer<typeof homesListDataSchema>;
export type HomesListResponse = z.infer<typeof homesListResponseSchema>;
