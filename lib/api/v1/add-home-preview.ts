import "server-only";
import type { TraitFacts } from "../../brief/model";
import { getEnv } from "../../env";
import { normalizeHomeFacts } from "../../homes/commands";
import { issueListingReceipt } from "../../homes/listing-receipt";
import { postalFromListingUrl } from "../../listings/address-match";
import type { ExtractedFacts } from "../../listings/extract";
import { parseListingUrl } from "../../listings/parse-url";
import { isListingLimitFailure, readForMember } from "../../listings/read-for-member";
import { admitAddHome, finalAddHomeAdmission } from "./add-home-admission";
import { listingFetch } from "./add-home-transports";

const factKeys = ["addressLine", "city", "state", "zip", "priceCents", "beds", "baths", "sqft", "lotSqft", "yearBuilt", "propertyType",
  "hoaMonthlyCents", "taxAnnualCents", "daysOnMarket", "status", "garage"] as const satisfies readonly (keyof ExtractedFacts)[];
const traitKeys = ["hvac", "foundation", "garageStalls", "stories", "neighbors", "hoa", "subdivision", "jurisdiction", "carpet", "road", "outbuilding", "fenced", "finishedBasement", "appliances"] as const satisfies readonly (keyof TraitFacts)[];
const publicFacts = (facts: ExtractedFacts): ExtractedFacts => Object.fromEntries(factKeys.filter(key => Object.hasOwn(facts, key) && facts[key] !== undefined).map(key => [key, facts[key]]));
const publicTraits = (traits: TraitFacts): TraitFacts => Object.fromEntries(traitKeys.filter(key => Object.hasOwn(traits, key) && traits[key] !== undefined).map(key => [key, traits[key]]));

export async function previewAddHome(actor: string | null, searchId: string, url: string) {
  const access = await admitAddHome(actor, searchId);
  if (!access.ok) return access;
  const result = await readForMember(access, { kind: "listing", url }, await listingFetch());
  if (!result.ok) return isListingLimitFailure(result) ? result : { ok: false as const, code: result.code, field: "url" };
  const current = await finalAddHomeAdmission(access.userId, searchId, access.role);
  if (!current.ok) return current;
  const parsed = parseListingUrl(url);
  let receipt: { readReceipt: string } | undefined;
  if (parsed.ok && parsed.source !== "other") {
    const supplied = result.fetched ? result.matched ? { ...result.facts, traits: result.traits } : null : postalFromListingUrl(url);
    if (supplied) {
      const normalized = normalizeHomeFacts(supplied);
      if (normalized.ok) receipt = { readReceipt: issueListingReceipt({ actorId: access.userId, searchId, canonicalUrl: parsed.canonicalUrl, facts: normalized.facts }, getEnv().AUTH_SECRET) };
    }
  }
  if (!result.fetched) return { ok: true as const, fetched: false as const, message: result.message, ...receipt };
  return { ok: true as const, fetched: true as const, facts: publicFacts(result.facts), traits: publicTraits(result.traits),
    uncertain: [...result.uncertain], missing: [...result.missing], matched: result.matched, imageUrl: result.imageUrl,
    photoUrls: [...result.photoUrls], ...(result.notice ? { notice: result.notice } : {}), ...receipt };
}
