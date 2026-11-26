import { z } from "zod";
import { apiResponseSchema } from "./common";
import { navItemsResponseSchema } from "../../native/bridge";

const role = z.enum(["buyer", "partner", "family", "realtor"]).or(z.string());
const vote = z.enum(["yes", "maybe", "no"]).or(z.string());
const count = z.number().int().nonnegative();
const timestamp = z.iso.datetime({ offset: true });
const actionKey = z.enum(["vote", "comment", "household-note", "add-photo", "edit", "plan", "offer", "listing", "copy-address", "share", "remove"]);
const action = z.object({ key: actionKey, href: z.string().optional() });
const actions = z.preprocess(value => Array.isArray(value) ? value.filter(item => {
  if (!item || typeof item !== "object" || !("key" in item) || typeof item.key !== "string") return true;
  return actionKey.safeParse(item.key).success;
}) : value, z.array(action));
const thread = z.object({ id: z.string(), author: z.string(), formerMember: z.boolean(), createdAt: timestamp,
  body: z.string(), canDelete: z.boolean(), canEdit: z.boolean().optional() });
const propertyRow = z.object({ key: z.string(), label: z.string(), value: z.string().nullable(),
  source: z.object({ label: z.string(), url: z.string() }), asOf: z.string().nullable(), checkedAt: z.string().nullable(),
  followUp: z.string(), state: z.enum(["missing", "checking", "ready", "unavailable", "stale"]).or(z.string()),
  note: z.string().optional(), area: z.string().optional() });
const propertyFacts = z.object({ groups: z.array(z.object({ id: z.string(), label: z.string(), rows: z.array(propertyRow) })), checking: z.boolean() });
const fitRow = z.object({ key: z.string(), sentence: z.string(), value: z.string().nullable(),
  result: z.enum(["pass", "fail", "unknown"]).or(z.string()), field: z.string() });
const factRow = z.object({ key: z.string(), label: z.string(), value: z.string(), phoneOnly: z.boolean().optional(), wide: z.boolean().optional() });
const offer = z.object({ status: z.enum(["draft", "sent", "acknowledged", "withdrawn"]).or(z.string()), priceCents: z.number(),
  chips: z.array(z.string()), note: z.string().nullable(), ackNote: z.string().nullable(), ackBy: z.string().nullable(),
  pill: z.object({ tone: z.string(), label: z.string() }), steps: z.array(z.object({ label: z.string(), date: z.string().nullable() })).nullable(),
  draftNote: z.string().nullable(), disclaimer: z.string() });

export const homeDetailDataSchema = z.object({
  searchId: z.string(), searchName: z.string(), viewer: z.object({ userId: z.string(), name: z.string(), role }),
  nav: navItemsResponseSchema, allSearches: z.boolean(),
  home: z.object({ id: z.string(), source: z.string(), sourceUrl: z.string(), canonicalUrl: z.string(), displayHost: z.string(),
    street: z.string(), cityLine: z.string().nullable(), formattedAddress: z.string().nullable(), priceCents: z.number().nullable(), status: z.string().nullable(),
    stats: z.object({ beds: z.number().nullable(), baths: z.number().nullable(), sqft: z.number().nullable(), lotSqft: z.number().nullable(), yearBuilt: z.number().nullable(), pricePerSqftCents: z.number().nullable() }),
    added: z.object({ name: z.string(), formerMember: z.boolean(), createdAt: timestamp }) }),
  gallery: z.array(z.object({ id: z.string(), kind: z.enum(["listing", "photo"]).or(z.string()), url: z.string(), addedBy: z.string().nullable(), canDelete: z.boolean() })),
  verdict: z.object({ rows: z.array(z.object({ userId: z.string(), name: z.string(), role, you: z.boolean(), formerMember: z.boolean(), vote: vote.nullable(), note: z.string().nullable() })),
    tally: z.object({ yes: count, maybe: count, no: count, unvoted: count }), myVote: z.object({ vote, note: z.string().nullable() }).nullable() }),
  fit: z.object({ rows: z.array(fitRow), extras: z.object({ hits: z.array(z.string()), total: count }).nullable(),
    summary: z.object({ pass: count, fail: count, unknown: count, total: count }) }).nullable(),
  facts: z.object({ rows: z.array(factRow), readFrom: z.string().nullable() }),
  jurisdictions: z.object({ rows: z.array(z.object({ label: z.string(), value: z.string().nullable() })), source: z.object({ label: z.string(), url: z.string(), asOf: z.string() }).nullable() }),
  propertyFacts: propertyFacts.nullable(), comments: z.array(thread), householdNotes: z.array(thread).optional(), offer: offer.nullable().optional(), actions,
});
export const homeDetailResponseSchema = apiResponseSchema(homeDetailDataSchema);
export type HomeDetailData = z.infer<typeof homeDetailDataSchema>;
