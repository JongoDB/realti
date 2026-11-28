import { sql } from "drizzle-orm";
import type { DigestAccessBaselineV1 } from "../notifications/digest-access";
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { planEventNames, type Intake, type PlanEventName, type PlanEventPayload } from "../plans/model";
import type { Lookup } from "../jurisdictions/model";
import type { BuyerBrief, TraitFacts } from "../brief/model";
import type { CriterionValue } from "../criteria/fields";

// NOTIFY's JSON columns contain typed references/counts only, never mail bodies.
export type NotificationAccessEpoch = {
  membershipId: string | null;
  inviteEpoch: string | null;
  grantedAt: string;
  participants: { id: string; dealId: string; grantedAt: string }[];
};

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull(),
});

// App-owned limiter storage, separate from Better Auth's schema models.
export const authRateLimits = pgTable(
  "auth_rate_limits",
  {
    keyHash: text("key_hash").primaryKey(),
    count: integer("count").notNull(),
    lastAcceptedAt: timestamp("last_accepted_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("auth_rate_limits_expires_at_idx").on(table.expiresAt)],
);

export const requestLimitEvents = pgTable(
  "request_limit_events",
  {
    id: uuid("id").primaryKey(),
    scope: text("scope").notNull(),
    subjectKey: text("subject_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("request_limit_events_scope_subject_created_idx").on(table.scope, table.subjectKey, table.createdAt),
    // Cleanup spans all subjects within a scope, so its timestamp needs a separate prefix.
    index("request_limit_events_retention_idx").on(table.scope, table.createdAt),
  ],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at", { mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { mode: "date" }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { mode: "date" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull(),
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { mode: "date" }).notNull(),
    createdAt: timestamp("created_at", { mode: "date" }).notNull(),
    updatedAt: timestamp("updated_at", { mode: "date" }).notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

// Better Auth's passkey plugin (docs/specs/sign-in-and-account.md § Data). Its Drizzle adapter
// looks fields up by these JS names, so they match the plugin's exactly, credentialID included.
export const passkey = pgTable(
  "passkey",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull().unique(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: boolean("backed_up").notNull(),
    transports: text("transports"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).defaultNow(),
    aaguid: text("aaguid"),
  },
  (table) => [index("passkey_user_id_idx").on(table.userId)],
);

export const authSchema = { user, session, account, verification, passkey };

export const searches = pgTable(
  "searches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id),
    name: text("name").notNull(),
    brief: jsonb("brief").$type<BuyerBrief>(),
    deletionRequestId: uuid("deletion_request_id"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("searches_owner_user_id_idx").on(table.ownerUserId),
    check("searches_name_len", sql`char_length(${table.name}) between 1 and 80`),
    check("searches_brief_chk", sql`${table.brief} is null or jsonb_typeof(${table.brief}) = 'object'`),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    searchId: uuid("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    uniqueIndex("memberships_search_user_uidx").on(table.searchId, table.userId),
    uniqueIndex("memberships_one_buyer_uidx")
      .on(table.searchId)
      .where(sql`${table.role} = 'buyer' and ${table.removedAt} is null`),
    check("memberships_role_chk", sql`${table.role} in ('buyer', 'partner', 'family', 'realtor')`),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    searchId: uuid("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: text("role").notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedByUserId: text("invited_by_user_id")
      .notNull()
      .references(() => user.id),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true, mode: "date" }),
    revokedAt: timestamp("revoked_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("invitations_role_chk", sql`${table.role} in ('partner', 'family', 'realtor')`),
    check("invitations_email_lower_chk", sql`${table.email} = lower(${table.email})`),
    uniqueIndex("invitations_one_pending_uidx")
      .on(table.searchId, table.email)
      .where(sql`${table.acceptedAt} is null and ${table.revokedAt} is null`),
    index("invitations_search_created_idx").on(table.searchId, table.createdAt),
    index("invitations_inviter_created_idx").on(table.invitedByUserId, table.createdAt),
    index("invitations_email_idx").on(table.email),
  ],
);

export const emailDispatches = pgTable(
  "email_dispatches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    email: text("email").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [index("email_dispatches_kind_email_created_idx").on(table.kind, table.email, table.createdAt)],
);

const propertyTypes = "'single_family', 'condo', 'townhouse', 'multi_family', 'manufactured', 'land', 'other'";
const homeStatuses = "'active', 'pending', 'contingent', 'sold', 'off_market', 'unsure'";
const uspsStates =
  "'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'";

export const homes = pgTable(
  "homes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    searchId: uuid("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    sourceListingId: text("source_listing_id"),
    sourceUrl: text("source_url").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    addressLine: text("address_line"),
    city: text("city"),
    state: text("state"),
    zip: text("zip"),
    geocodeLatitude: doublePrecision("geocode_latitude"),
    geocodeLongitude: doublePrecision("geocode_longitude"),
    jurisdictionState: text("jurisdiction_state"),
    stateFips: text("state_fips"),
    countyFips: text("county_fips"),
    countyName: text("county_name"),
    countySubdivisionGeoid: text("county_subdivision_geoid"),
    countySubdivisionName: text("county_subdivision_name"),
    countySubdivisionLsadc: text("county_subdivision_lsadc"),
    countySubdivisionFuncstat: text("county_subdivision_funcstat"),
    placeGeoid: text("place_geoid"),
    placeName: text("place_name"),
    placeKind: text("place_kind"),
    unifiedSchoolDistrictGeoid: text("unified_school_district_geoid"),
    unifiedSchoolDistrictName: text("unified_school_district_name"),
    elementarySchoolDistrictGeoid: text("elementary_school_district_geoid"),
    elementarySchoolDistrictName: text("elementary_school_district_name"),
    secondarySchoolDistrictGeoid: text("secondary_school_district_geoid"),
    secondarySchoolDistrictName: text("secondary_school_district_name"),
    censusTractGeoid: text("census_tract_geoid"),
    censusTractName: text("census_tract_name"),
    jurisdictionAddressKey: text("jurisdiction_address_key"),
    jurisdictionLookup: jsonb("jurisdiction_lookup").$type<Lookup>(),
    priceCents: bigint("price_cents", { mode: "number" }),
    beds: numeric("beds", { precision: 4, scale: 1, mode: "number" }),
    baths: numeric("baths", { precision: 4, scale: 1, mode: "number" }),
    sqft: integer("sqft"),
    lotSqft: integer("lot_sqft"),
    hoaMonthlyCents: bigint("hoa_monthly_cents", { mode: "number" }),
    taxAnnualCents: bigint("tax_annual_cents", { mode: "number" }),
    yearBuilt: integer("year_built"),
    daysOnMarket: integer("days_on_market"),
    propertyType: text("property_type"),
    status: text("status"),
    parkingSpaces: numeric("parking_spaces", { precision: 4, scale: 1, mode: "number" }),
    garage: boolean("garage"),
    summary: text("summary"),
    imageUrl: text("image_url"),
    // The listing's photos in site order (docs/specs/listing-gallery.md § Store). null until a read
    // of the listing page stored them, and {} when that page had none.
    listingPhotoUrls: text("listing_photo_urls").array(),
    traitFacts: jsonb("trait_facts").$type<TraitFacts>().notNull().default({}),
    fieldProvenance: jsonb("field_provenance").$type<Record<string, "user" | "listing">>().notNull().default({}),
    savedByUserId: text("saved_by_user_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("homes_search_canonical_uidx").on(table.searchId, table.canonicalUrl),
    uniqueIndex("homes_source_listing_uidx")
      .on(table.searchId, table.source, table.sourceListingId)
      .where(sql`${table.sourceListingId} is not null`),
    index("homes_search_created_idx").on(table.searchId, table.createdAt.desc()),
    check("homes_geocode_point_chk", sql`(${table.geocodeLatitude} is null and ${table.geocodeLongitude} is null) or (${table.geocodeLatitude} is not null and ${table.geocodeLongitude} is not null and ${table.geocodeLatitude} between -90 and 90 and ${table.geocodeLongitude} between -180 and 180)`),
    check("homes_state_fips_chk", sql`(${table.stateFips} is null and ${table.jurisdictionState} is null) or (${table.stateFips} is not null and ${table.jurisdictionState} is not null and ${table.stateFips} ~ '^[0-9]{2}$' and char_length(${table.jurisdictionState}) between 1 and 200)`),
    check("homes_county_fips_chk", sql`(${table.countyFips} is null and ${table.countyName} is null) or (${table.countyFips} is not null and ${table.countyName} is not null and ${table.countyFips} ~ '^[0-9]{5}$' and char_length(${table.countyName}) between 1 and 200 and ${table.stateFips} is not null and left(${table.countyFips}, 2) = ${table.stateFips})`),
    check("homes_county_subdivision_geoid_chk", sql`(${table.countySubdivisionGeoid} is null and ${table.countySubdivisionName} is null) or (${table.countySubdivisionGeoid} is not null and ${table.countySubdivisionName} is not null and ${table.countySubdivisionGeoid} ~ '^[0-9]{10}$' and char_length(${table.countySubdivisionName}) between 1 and 200 and ${table.stateFips} is not null and left(${table.countySubdivisionGeoid}, 2) = ${table.stateFips} and (${table.countyFips} is null or left(${table.countySubdivisionGeoid}, 5) = ${table.countyFips}))`),
    check("homes_place_geoid_chk", sql`(${table.placeGeoid} is null and ${table.placeName} is null) or (${table.placeGeoid} is not null and ${table.placeName} is not null and ${table.placeGeoid} ~ '^[0-9]{7}$' and char_length(${table.placeName}) between 1 and 200 and ${table.stateFips} is not null and left(${table.placeGeoid}, 2) = ${table.stateFips})`),
    check("homes_unified_school_district_geoid_chk", sql`(${table.unifiedSchoolDistrictGeoid} is null and ${table.unifiedSchoolDistrictName} is null) or (${table.unifiedSchoolDistrictGeoid} is not null and ${table.unifiedSchoolDistrictName} is not null and ${table.unifiedSchoolDistrictGeoid} ~ '^[0-9]{7}$' and char_length(${table.unifiedSchoolDistrictName}) between 1 and 200 and ${table.stateFips} is not null and left(${table.unifiedSchoolDistrictGeoid}, 2) = ${table.stateFips})`),
    check("homes_elementary_school_district_geoid_chk", sql`(${table.elementarySchoolDistrictGeoid} is null and ${table.elementarySchoolDistrictName} is null) or (${table.elementarySchoolDistrictGeoid} is not null and ${table.elementarySchoolDistrictName} is not null and ${table.elementarySchoolDistrictGeoid} ~ '^[0-9]{7}$' and char_length(${table.elementarySchoolDistrictName}) between 1 and 200 and ${table.stateFips} is not null and left(${table.elementarySchoolDistrictGeoid}, 2) = ${table.stateFips})`),
    check("homes_secondary_school_district_geoid_chk", sql`(${table.secondarySchoolDistrictGeoid} is null and ${table.secondarySchoolDistrictName} is null) or (${table.secondarySchoolDistrictGeoid} is not null and ${table.secondarySchoolDistrictName} is not null and ${table.secondarySchoolDistrictGeoid} ~ '^[0-9]{7}$' and char_length(${table.secondarySchoolDistrictName}) between 1 and 200 and ${table.stateFips} is not null and left(${table.secondarySchoolDistrictGeoid}, 2) = ${table.stateFips})`),
    check("homes_census_tract_geoid_chk", sql`(${table.censusTractGeoid} is null and ${table.censusTractName} is null) or (${table.censusTractGeoid} is not null and ${table.censusTractName} is not null and ${table.censusTractGeoid} ~ '^[0-9]{11}$' and char_length(${table.censusTractName}) between 1 and 200 and ${table.stateFips} is not null and left(${table.censusTractGeoid}, 2) = ${table.stateFips} and (${table.countyFips} is null or left(${table.censusTractGeoid}, 5) = ${table.countyFips}))`),
    check("homes_jurisdiction_state_chk", sql`${table.jurisdictionState} is null or ${table.jurisdictionState} in (${sql.raw(uspsStates)})`),
    check("homes_subdivision_codes_chk", sql`(${table.countySubdivisionLsadc} is null or (${table.countySubdivisionGeoid} is not null and ${table.countySubdivisionLsadc} ~ '^[0-9]{2}$')) and (${table.countySubdivisionFuncstat} is null or (${table.countySubdivisionGeoid} is not null and ${table.countySubdivisionFuncstat} ~ '^[A-Z]$'))`),
    check("homes_place_kind_chk", sql`(${table.placeGeoid} is null and ${table.placeKind} is null) or (${table.placeGeoid} is not null and ${table.placeKind} is not null and ${table.placeKind} in ('incorporated', 'census_designated'))`),
    check("homes_jurisdiction_key_chk", sql`${table.jurisdictionAddressKey} is null or ${table.jurisdictionAddressKey} ~ '^[0-9a-f]{64}$'`),
    check("homes_jurisdiction_lookup_chk", sql`${table.jurisdictionLookup} is null or (jsonb_typeof(${table.jurisdictionLookup}) = 'object' and ${table.jurisdictionLookup}->>'version' = '1' and ${table.jurisdictionLookup}->>'status' in ('pending', 'resolved', 'partial', 'no_match', 'ambiguous', 'unavailable', 'insufficient_address') and ${table.jurisdictionLookup}->>'placeStatus' in ('present', 'not_in_place', 'unavailable')) is true`),
    check("homes_source_chk", sql`${table.source} in ('zillow', 'redfin', 'realtor', 'other')`),
    check("homes_source_url_chk", sql`char_length(${table.sourceUrl}) between 1 and 2000`),
    check("homes_canonical_chk", sql`char_length(${table.canonicalUrl}) between 1 and 2000`),
    check(
      "homes_listing_id_chk",
      sql`${table.sourceListingId} is null or char_length(${table.sourceListingId}) between 1 and 64`,
    ),
    check("homes_address_chk", sql`${table.addressLine} is null or char_length(${table.addressLine}) <= 200`),
    check("homes_city_chk", sql`${table.city} is null or char_length(${table.city}) <= 80`),
    check("homes_state_chk", sql`${table.state} is null or ${table.state} in (${sql.raw(uspsStates)})`),
    check("homes_zip_chk", sql`${table.zip} is null or ${table.zip} ~ '^[0-9]{5}(-[0-9]{4})?$'`),
    check(
      "homes_price_chk",
      sql`${table.priceCents} is null or (${table.priceCents} > 0 and ${table.priceCents} <= 10000000000)`,
    ),
    check(
      "homes_beds_chk",
      sql`${table.beds} is null or (${table.beds} >= 0 and ${table.beds} <= 99 and ${table.beds} = trunc(${table.beds}))`,
    ),
    check(
      "homes_baths_chk",
      sql`${table.baths} is null or (${table.baths} >= 0 and ${table.baths} <= 99 and ${table.baths} * 2 = trunc(${table.baths} * 2))`,
    ),
    check("homes_sqft_chk", sql`${table.sqft} is null or ${table.sqft} between 1 and 1000000`),
    check("homes_lot_chk", sql`${table.lotSqft} is null or ${table.lotSqft} between 1 and 1000000`),
    check(
      "homes_hoa_chk",
      sql`${table.hoaMonthlyCents} is null or (${table.hoaMonthlyCents} >= 0 and ${table.hoaMonthlyCents} <= 10000000000)`,
    ),
    check(
      "homes_tax_chk",
      sql`${table.taxAnnualCents} is null or (${table.taxAnnualCents} >= 0 and ${table.taxAnnualCents} <= 10000000000)`,
    ),
    check("homes_year_chk", sql`${table.yearBuilt} is null or ${table.yearBuilt} between 1700 and 2100`),
    check("homes_dom_chk", sql`${table.daysOnMarket} is null or ${table.daysOnMarket} between 0 and 100000`),
    check("homes_property_chk", sql`${table.propertyType} is null or ${table.propertyType} in (${sql.raw(propertyTypes)})`),
    check("homes_status_chk", sql`${table.status} is null or ${table.status} in (${sql.raw(homeStatuses)})`),
    check(
      "homes_parking_chk",
      sql`${table.parkingSpaces} is null or (${table.parkingSpaces} >= 0 and ${table.parkingSpaces} <= 99 and ${table.parkingSpaces} * 2 = trunc(${table.parkingSpaces} * 2))`,
    ),
    check("homes_summary_chk", sql`${table.summary} is null or char_length(${table.summary}) <= 500`),
    check("homes_trait_facts_chk", sql`jsonb_typeof(${table.traitFacts}) = 'object'`),
    check(
      "homes_image_url_chk",
      sql`${table.imageUrl} is null or (char_length(${table.imageUrl}) <= 2000 and ${table.imageUrl} like 'https://%')`,
    ),
    check(
      "homes_listing_photo_urls_chk",
      sql`${table.listingPhotoUrls} is null or cardinality(${table.listingPhotoUrls}) <= 100`,
    ),
  ],
);

export const photos = pgTable(
  "photos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    homeId: uuid("home_id")
      .notNull()
      .references(() => homes.id, { onDelete: "cascade" }),
    storageKey: text("storage_key").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    position: smallint("position").notNull(),
    uploadedByUserId: text("uploaded_by_user_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("photos_home_position_uidx").on(table.homeId, table.position),
    check("photos_position_chk", sql`${table.position} between 0 and 7`),
    check("photos_type_chk", sql`${table.contentType} = 'image/webp'`),
    check("photos_size_chk", sql`${table.byteSize} between 1 and 4000000`),
  ],
);

export const criteria = pgTable(
  "criteria",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    searchId: uuid("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    polarity: text("polarity").notNull(),
    field: text("field").notNull(),
    operator: text("operator").notNull(),
    value: jsonb("value").$type<CriterionValue>().notNull(),
    position: integer("position").notNull(),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("criteria_search_position_idx").on(table.searchId, table.position),
    check("criteria_polarity_chk", sql`${table.polarity} in ('must_have', 'must_not')`),
    check(
      "criteria_field_chk",
      sql`${table.field} in ('price', 'beds', 'baths', 'sqft', 'lot_sqft', 'hoa_monthly', 'tax_annual', 'year_built', 'days_on_market', 'property_type', 'status', 'city', 'state', 'zip', 'parking_spaces', 'garage')`,
    ),
    check("criteria_operator_chk", sql`${table.operator} in ('eq', 'gte', 'lte', 'between', 'in', 'not_in')`),
    check("criteria_position_chk", sql`${table.position} >= 0`),
  ],
);

export const votes = pgTable(
  "votes",
  {
    homeId: uuid("home_id")
      .notNull()
      .references(() => homes.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id),
    vote: text("vote").notNull(),
    note: text("note"),
    voterRole: text("voter_role").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.homeId, table.userId] }),
    check("votes_vote_chk", sql`${table.vote} in ('yes', 'maybe', 'no')`),
    check("votes_note_chk", sql`${table.note} is null or char_length(${table.note}) between 1 and 500`),
    check("votes_role_chk", sql`${table.voterRole} in ('buyer', 'partner', 'family', 'realtor')`),
  ],
);

export const householdNotes = pgTable(
  "household_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    homeId: uuid("home_id")
      .notNull()
      .references(() => homes.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id),
    authorRole: text("author_role").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    index("household_notes_home_created_idx").on(table.homeId, table.createdAt),
    check("household_notes_body_chk", sql`char_length(${table.body}) between 1 and 2000`),
    check("household_notes_role_chk", sql`${table.authorRole} in ('buyer', 'partner', 'realtor')`),
  ],
);

export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    homeId: uuid("home_id")
      .notNull()
      .references(() => homes.id, { onDelete: "cascade" }),
    authorUserId: text("author_user_id")
      .notNull()
      .references(() => user.id),
    authorRole: text("author_role").notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [
    index("comments_home_created_idx").on(table.homeId, table.createdAt),
    index("comments_author_created_idx").on(table.authorUserId, table.createdAt),
    check("comments_body_chk", sql`char_length(${table.body}) between 1 and 2000`),
    check("comments_role_chk", sql`${table.authorRole} in ('buyer', 'partner', 'family', 'realtor')`),
  ],
);

export const offerIntents = pgTable(
  "offer_intents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    homeId: uuid("home_id")
      .notNull()
      .references(() => homes.id, { onDelete: "cascade" }),
    searchId: uuid("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id),
    offerPriceCents: bigint("offer_price_cents", { mode: "number" }).notNull(),
    inspection: boolean("inspection").notNull().default(false),
    financing: boolean("financing").notNull().default(false),
    appraisal: boolean("appraisal").notNull().default(false),
    saleOfCurrentHome: boolean("sale_of_current_home").notNull().default(false),
    contingencyOther: text("contingency_other"),
    note: text("note"),
    ackNote: text("ack_note"),
    status: text("status").notNull(),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true, mode: "date" }),
    acknowledgedByUserId: text("acknowledged_by_user_id").references(() => user.id),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true, mode: "date" }),
    withdrawnByUserId: text("withdrawn_by_user_id").references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("offer_intents_one_open_uidx")
      .on(table.homeId)
      .where(sql`${table.status} in ('draft', 'sent', 'acknowledged')`),
    check(
      "offer_intents_price_chk",
      sql`${table.offerPriceCents} > 0 and ${table.offerPriceCents} <= 10000000000`,
    ),
    check(
      "offer_intents_status_chk",
      sql`${table.status} in ('draft', 'sent', 'acknowledged', 'withdrawn')`,
    ),
    check(
      "offer_intents_other_chk",
      sql`${table.contingencyOther} is null or char_length(${table.contingencyOther}) between 1 and 500`,
    ),
    check(
      "offer_intents_note_chk",
      sql`${table.note} is null or char_length(${table.note}) between 1 and 2000`,
    ),
    check(
      "offer_intents_ack_chk",
      sql`${table.ackNote} is null or char_length(${table.ackNote}) between 1 and 2000`,
    ),
  ],
);

export const offerIntentEvents = pgTable(
  "offer_intent_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    offerIntentId: uuid("offer_intent_id")
      .notNull()
      .references(() => offerIntents.id, { onDelete: "cascade" }),
    fromStatus: text("from_status"),
    toStatus: text("to_status").notNull(),
    action: text("action").notNull(),
    actorUserId: text("actor_user_id")
      .notNull()
      .references(() => user.id),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "offer_intent_events_from_chk",
      sql`${table.fromStatus} is null or ${table.fromStatus} in ('draft', 'sent', 'acknowledged', 'withdrawn')`,
    ),
    check(
      "offer_intent_events_to_chk",
      sql`${table.toStatus} in ('draft', 'sent', 'acknowledged', 'withdrawn')`,
    ),
    check(
      "offer_intent_events_action_chk",
      sql`${table.action} in ('create', 'send', 'acknowledge', 'withdraw')`,
    ),
  ],
);

export const photoUploads = pgTable(
  "photo_uploads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    homeId: uuid("home_id")
      .notNull()
      .references(() => homes.id, { onDelete: "cascade" }),
    uploadedByUserId: text("uploaded_by_user_id")
      .notNull()
      .references(() => user.id),
    storageKey: text("storage_key").notNull().unique(),
    declaredContentType: text("declared_content_type").notNull(),
    declaredByteSize: integer("declared_byte_size").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
  },
  (table) => [index("photo_uploads_home_idx").on(table.homeId)],
);

// Operational Census client cooldown, independent of mutable/deletable household homes.
export const censusCooldown = pgTable("census_cooldown", {
  key: text("key").primaryKey(),
  retryAfter: timestamp("retry_after", { withTimezone: true, mode: "date" }).notNull(),
}, table => [check("census_cooldown_key_chk", sql`${table.key} = 'geocoder'`)]);

// docs/specs/deal-model.md: additive foundation; scope/enrollment rules live in 34b commands.
const dealTimestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow(),
});

export type PlanFacts = {
  intake?: Intake;
  financing_type?:
    | "cash"
    | "conventional"
    | "fha"
    | "va"
    | "usda"
    | "other"
    | null;
  first_time_buyer?: boolean | null;
  home_to_sell?: boolean | null;
  hoa_or_condo?: boolean | null;
  well?: boolean | null;
  septic?: boolean | null;
};

export const plans = pgTable(
  "plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    searchId: uuid("search_id")
      .notNull()
      .references(() => searches.id, { onDelete: "cascade" }),
    facts: jsonb("facts").$type<PlanFacts>().notNull().default({}),
    ...dealTimestamps(),
  },
  (t) => [
    uniqueIndex("plans_search_uidx").on(t.searchId),
    check("plans_facts_object_chk", sql`jsonb_typeof(${t.facts}) = 'object'`),
    check(
      "plans_financing_type_chk",
      sql`${t.facts}->'financing_type' is null or ${t.facts}->'financing_type' = 'null'::jsonb or ${t.facts}->'financing_type' in ('"cash"'::jsonb, '"conventional"'::jsonb, '"fha"'::jsonb, '"va"'::jsonb, '"usda"'::jsonb, '"other"'::jsonb)`,
    ),
    ...[
      "first_time_buyer",
      "home_to_sell",
      "hoa_or_condo",
      "well",
      "septic",
    ].map((key) =>
      check(
        `plans_${key}_chk`,
        sql`${t.facts}->${sql.raw("'" + key + "'")} is null or jsonb_typeof(${t.facts}->${sql.raw("'" + key + "'")}) in ('boolean', 'null')`,
      ),
    ),
  ],
);

export const deals = pgTable(
  "deals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    homeId: uuid("home_id").references(() => homes.id, {
      onDelete: "set null",
    }),
    homeSnapshot: jsonb("home_snapshot")
      .$type<{
        addressLine: string | null;
        city: string | null;
        state: string | null;
        zip: string | null;
      }>()
      .notNull(),
    originOfferIntentId: uuid("origin_offer_intent_id").references(
      () => offerIntents.id,
      { onDelete: "set null" },
    ),
    status: text("status").notNull(),
    effectiveOn: date("effective_on").notNull(),
    closedOn: date("closed_on"),
    terminatedOn: date("terminated_on"),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    ...dealTimestamps(),
  },
  (t) => [
    index("deals_plan_idx").on(t.planId),
    index("deals_home_idx").on(t.homeId),
    index("deals_offer_idx").on(t.originOfferIntentId),
    index("deals_creator_idx").on(t.createdByUserId),
    uniqueIndex("deals_one_active_uidx")
      .on(t.planId)
      .where(sql`${t.status} = 'under_contract'`),
    check(
      "deals_status_chk",
      sql`${t.status} in ('under_contract', 'closed', 'terminated')`,
    ),
    check(
      "deals_dates_chk",
      sql`(${t.status} = 'under_contract' and ${t.closedOn} is null and ${t.terminatedOn} is null) or (${t.status} = 'closed' and ${t.closedOn} is not null and ${t.closedOn} >= ${t.effectiveOn} and ${t.terminatedOn} is null) or (${t.status} = 'terminated' and ${t.terminatedOn} is not null and ${t.terminatedOn} >= ${t.effectiveOn} and ${t.closedOn} is null)`,
    ),
    check(
      "deals_snapshot_object_chk",
      sql`jsonb_typeof(${t.homeSnapshot}) = 'object' and ${t.homeSnapshot} ?& array['addressLine','city','state','zip'] and ${t.homeSnapshot} - array['addressLine','city','state','zip'] = '{}'::jsonb`,
    ),
    ...["addressLine", "city", "state", "zip"].map((key) =>
      check(
        `deals_snapshot_${key}_chk`,
        sql`jsonb_typeof(${t.homeSnapshot}->${sql.raw("'" + key + "'")}) in ('string','null')`,
      ),
    ),
  ],
);

export const participants = pgTable(
  "participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    dealId: uuid("deal_id")
      .notNull()
      .references(() => deals.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    invitedByUserId: text("invited_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    // Snapshot, not an FK: DELETE revocation must stay inside the contained Plan-first trigger.
    legacyMembershipId: uuid("legacy_membership_id"),
    legacyInviteEpoch: uuid("legacy_invite_epoch"),
    removedAt: timestamp("removed_at", { withTimezone: true, mode: "date" }),
    ...dealTimestamps(),
  },
  (t) => [
    uniqueIndex("participants_active_user_uidx")
      .on(t.dealId, t.userId)
      .where(sql`${t.removedAt} is null`),
    index("participants_deal_idx").on(t.dealId),
    index("participants_user_idx").on(t.userId),
    index("participants_inviter_idx").on(t.invitedByUserId),
    index("participants_membership_idx").on(t.legacyMembershipId),
    check(
      "participants_role_chk",
      sql`${t.role} in ('agent','lender','title','attorney','inspector','insurance')`,
    ),
    check(
      "participants_membership_role_chk",
      sql`(${t.role} = 'agent' and ${t.legacyMembershipId} is not null) or (${t.role} <> 'agent' and ${t.legacyMembershipId} is null)`,
    ),
  ],
);

export const documents = pgTable(
  "documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    uploadedByUserId: text("uploaded_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    storageRef: text("storage_ref"),
    mimeType: text("mime_type"),
    byteSize: bigint("byte_size", { mode: "bigint" }),
    contentSha256: text("content_sha256"),
    deletedAt: timestamp("deleted_at", { withTimezone: true, mode: "date" }),
    ...dealTimestamps(),
  },
  (t) => [
    index("documents_plan_idx").on(t.planId),
    index("documents_deal_idx").on(t.dealId),
    index("documents_uploader_idx").on(t.uploadedByUserId),
    check(
      "documents_type_chk",
      sql`${t.type} in ('preapproval_letter','buyer_agreement','purchase_contract','disclosure','hoa_package','condo_package','inspection_report','loan_estimate','closing_disclosure')`,
    ),
    check(
      "documents_title_chk",
      sql`char_length(${t.title}) between 1 and 200`,
    ),
    check(
      "documents_size_chk",
      sql`${t.byteSize} is null or ${t.byteSize} > 0`,
    ),
    check(
      "documents_hash_chk",
      sql`${t.contentSha256} is null or ${t.contentSha256} ~ '^[0-9a-fA-F]{64}$'`,
    ),
  ],
);

export const steps = pgTable(
  "steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => plans.id, { onDelete: "cascade" }),
    dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    domain: text("domain").notNull(),
    ownerRole: text("owner_role").notNull(),
    assignedUserId: text("assigned_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("todo"),
    dueOn: date("due_on"),
    sourceKind: text("source_kind").notNull(),
    sourceUrl: text("source_url"),
    sourceQuote: text("source_quote"),
    sourceDocumentId: uuid("source_document_id").references(
      () => documents.id,
      { onDelete: "set null" },
    ),
    sourceLocator: text("source_locator"),
    sourceRuleKey: text("source_rule_key"),
    sourceRuleVersion: text("source_rule_version"),
    countsFromKey: text("counts_from_key"),
    countsFromOn: date("counts_from_on"),
    periodDays: integer("period_days"),
    dayBasis: text("day_basis"),
    countingConvention: jsonb("counting_convention").$type<
      Record<string, unknown>
    >(),
    completedAt: timestamp("completed_at", {
      withTimezone: true,
      mode: "date",
    }),
    completedByUserId: text("completed_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    completedActorErased: boolean("completed_actor_erased")
      .notNull()
      .default(false),
    createdByUserId: text("created_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    ...dealTimestamps(),
  },
  (t) => [
    index("steps_scope_status_due_idx").on(
      t.planId,
      t.dealId,
      t.status,
      t.dueOn,
    ),
    index("steps_deal_idx").on(t.dealId),
    index("steps_assignee_idx").on(t.assignedUserId),
    index("steps_source_document_idx").on(t.sourceDocumentId),
    index("steps_completer_idx").on(t.completedByUserId),
    index("steps_creator_idx").on(t.createdByUserId),
    check("steps_title_chk", sql`char_length(${t.title}) between 1 and 200`),
    check("steps_reason_chk", sql`char_length(${t.reason}) between 1 and 4000`),
    check(
      "steps_domain_chk",
      sql`${t.domain} in ('general','financing','title','inspection','insurance')`,
    ),
    check(
      "steps_owner_role_chk",
      sql`${t.ownerRole} in ('buyer','partner','agent','lender','title','attorney','inspector','insurance')`,
    ),
    check(
      "steps_status_chk",
      sql`${t.status} in ('todo','in_progress','done')`,
    ),
    check(
      "steps_completion_chk",
      sql`(${t.status} = 'done' and ${t.completedAt} is not null and ((${t.completedByUserId} is not null and not ${t.completedActorErased}) or ${t.completedActorErased})) or (${t.status} <> 'done' and ${t.completedAt} is null and ${t.completedByUserId} is null and not ${t.completedActorErased})`,
    ),
    check(
      "steps_source_kind_chk",
      sql`${t.sourceKind} in ('manual','state_rule','document')`,
    ),
    check(
      "steps_source_url_chk",
      sql`${t.sourceUrl} is null or (char_length(${t.sourceUrl}) <= 2000 and ${t.sourceUrl} ~ '^https://[^[:space:]]+$')`,
    ),
    check(
      "steps_source_quote_chk",
      sql`${t.sourceQuote} is null or char_length(${t.sourceQuote}) <= 20000`,
    ),
    check(
      "steps_source_locator_chk",
      sql`${t.sourceLocator} is null or char_length(${t.sourceLocator}) <= 500`,
    ),
    check(
      "steps_source_rule_key_chk",
      sql`${t.sourceRuleKey} is null or char_length(${t.sourceRuleKey}) <= 200`,
    ),
    check(
      "steps_source_rule_version_chk",
      sql`${t.sourceRuleVersion} is null or char_length(${t.sourceRuleVersion}) <= 200`,
    ),
    // A document link can become null on deletion; creation requires it in the command.
    check(
      "steps_source_fields_chk",
      sql`(${t.sourceKind} = 'manual' and (${t.sourceUrl} is null) = (${t.sourceQuote} is null) and ${t.sourceDocumentId} is null and ${t.sourceRuleKey} is null and ${t.sourceRuleVersion} is null) or (${t.sourceKind} = 'state_rule' and ${t.sourceUrl} is not null and ${t.sourceQuote} is not null and ${t.sourceRuleKey} is not null and ${t.sourceRuleVersion} is not null and ${t.sourceDocumentId} is null) or (${t.sourceKind} = 'document' and ${t.sourceQuote} is not null and ${t.sourceUrl} is null and ${t.sourceRuleKey} is null and ${t.sourceRuleVersion} is null)`,
    ),
    check(
      "steps_counts_from_key_chk",
      sql`${t.countsFromKey} is null or char_length(${t.countsFromKey}) <= 200`,
    ),
    check(
      "steps_period_days_chk",
      sql`${t.periodDays} is null or ${t.periodDays} between 0 and 3660`,
    ),
    check(
      "steps_day_basis_chk",
      sql`${t.dayBasis} is null or ${t.dayBasis} in ('calendar','business')`,
    ),
    check(
      "steps_period_fields_chk",
      sql`(${t.periodDays} is null and ${t.dayBasis} is null and ${t.countsFromKey} is null) or (${t.periodDays} is not null and ${t.dayBasis} is not null and ${t.countsFromKey} is not null)`,
    ),
    check(
      "steps_counting_convention_chk",
      sql`${t.countingConvention} is null or jsonb_typeof(${t.countingConvention}) = 'object'`,
    ),
  ],
);

export const stepDocuments = pgTable(
  "step_documents",
  {
    stepId: uuid("step_id")
      .notNull()
      .references(() => steps.id, { onDelete: "cascade" }),
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    sharedWithParticipantId: uuid("shared_with_participant_id").references(
      () => participants.id,
      { onDelete: "set null" },
    ),
  },
  (t) => [
    primaryKey({ columns: [t.stepId, t.documentId] }),
    index("step_documents_document_idx").on(t.documentId),
    index("step_documents_participant_idx").on(t.sharedWithParticipantId),
  ],
);

export const documentGrants = pgTable(
  "document_grants",
  {
    documentId: uuid("document_id")
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    participantId: uuid("participant_id")
      .notNull()
      .references(() => participants.id, { onDelete: "cascade" }),
    grantedByUserId: text("granted_by_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.documentId, t.participantId] }),
    index("document_grants_participant_idx").on(t.participantId),
    index("document_grants_granter_idx").on(t.grantedByUserId),
  ],
);

// docs/specs/state-rules.md — additive storage; runtime review/status arrives in RLT-38.
const rulesTime = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });
export const statePackReleases = pgTable(
  "state_pack_releases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    state: text("state").notNull(),
    release: integer("release").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    fixtureOnly: boolean("fixture_only").notNull(),
    pack: jsonb("pack").notNull(),
    contentHash: text("content_hash").notNull(),
    importedBy: text("imported_by").references(() => user.id, {
      onDelete: "set null",
    }),
    attribution: text("attribution").notNull().default("not_recorded"),
    importedAt: rulesTime("imported_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("state_pack_releases_state_release_idx").on(t.state, t.release),
    check(
      "state_pack_releases_valid",
      sql`${t.release}>0 AND ${t.schemaVersion}=1 AND NOT ${t.fixtureOnly} AND ${t.state} ~ '^[A-Z]{2}$' AND ${t.contentHash} ~ '^[a-f0-9]{64}$'`,
    ),
    check(
      "state_pack_releases_attribution",
      sql`${t.attribution} IN ('recorded','erased','not_recorded')`,
    ),
  ],
);
export const stateRules = pgTable(
  "state_rules",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ruleId: text("rule_id").notNull(),
    effectiveAt: jsonb("effective_at").notNull(),
    createdAt: rulesTime("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("state_rules_rule_id_idx").on(t.ruleId),
    check("state_rules_id_valid", sql`${t.ruleId} ~ '^[A-Za-z0-9._-]{1,200}$'`),
  ],
);
export const stateRuleVersions = pgTable(
  "state_rule_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ruleId: text("rule_id")
      .notNull()
      .references(() => stateRules.ruleId),
    version: integer("version").notNull(),
    envelope: jsonb("envelope").notNull(),
    createdInTransaction: text("created_in_transaction").notNull().default(sql`pg_current_xact_id()::text`),
    contentHash: text("content_hash").notNull(),
    packId: uuid("pack_id").references(() => statePackReleases.id),
    origin: text("origin").notNull(),
    createdAt: rulesTime("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("state_rule_versions_rule_version_idx").on(t.ruleId, t.version),
    check(
      "state_rule_versions_valid",
      sql`${t.version}>0 AND ${t.contentHash} ~ '^[a-f0-9]{64}$' AND ${t.origin} IN ('import','ai','human')`,
    ),
  ],
);
export const ruleSources = pgTable(
  "rule_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: text("source_id").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    publisher: text("publisher").notNull(),
    rights: text("rights").notNull(),
    permissionNotes: text("permission_notes").notNull(),
    allowedHost: text("allowed_host").notNull(),
    allowedPath: text("allowed_path").notNull(),
    maxPdfPages: integer("max_pdf_pages"),
    intervalDays: integer("interval_days").notNull().default(30),
    nextDueAt: rulesTime("next_due_at").notNull().defaultNow(),
    lastAttemptAt: rulesTime("last_attempt_at"),
    lastSuccessAt: rulesTime("last_success_at"),
    health: text("health").notNull().default("unknown"),
  },
  (t) => [
    unique("rule_sources_source_id_idx").on(t.sourceId),
    check(
      "rule_sources_rights",
      sql`${t.rights} IN ('public_government','permitted_public','members_only','unknown')`,
    ),
    check(
      "rule_sources_health",
      sql`${t.health} IN ('unknown','healthy','overdue','failed','blocked')`,
    ),
    check(
      "rule_sources_limits",
      sql`${t.intervalDays} BETWEEN 1 AND 365 AND (${t.maxPdfPages} IS NULL OR ${t.maxPdfPages}>0)`,
    ),
  ],
);
export const ruleSourceSnapshots = pgTable(
  "rule_source_snapshots",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: text("source_id")
      .notNull()
      .references(() => ruleSources.sourceId),
    hash: text("hash").notNull(),
    normalizedText: text("normalized_text").notNull(),
    finalUrl: text("final_url"),
    fetchedAt: rulesTime("fetched_at").notNull(),
    providerVersion: text("provider_version"),
    parserVersion: text("parser_version"),
    normalizationVersion: integer("normalization_version").notNull().default(1),
    pageMap: jsonb("page_map").notNull(),
  },
  (t) => [
    unique("rule_source_snapshots_source_hash_idx").on(t.sourceId, t.hash),
    check("rule_source_snapshots_hash", sql`${t.hash} ~ '^[a-f0-9]{64}$'`),
  ],
);
export const ruleSourceObservations = pgTable(
  "rule_source_observations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    sourceId: text("source_id")
      .notNull()
      .references(() => ruleSources.sourceId),
    snapshotHash: text("snapshot_hash"),
    packId: uuid("pack_id").references(() => statePackReleases.id),
    attemptedAt: rulesTime("attempted_at").notNull(),
    retrievedAt: rulesTime("retrieved_at"),
    status: text("status").notNull(),
    robotsDecision: text("robots_decision").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.sourceId, t.snapshotHash],
      foreignColumns: [ruleSourceSnapshots.sourceId, ruleSourceSnapshots.hash],
    }),
    check(
      "rule_source_observations_status",
      sql`${t.status} IN ('imported','success','failure')`,
    ),
    check(
      "rule_source_observations_robots",
      sql`${t.robotsDecision} IN ('not_checked','allowed','denied','unavailable')`,
    ),
    index("rule_source_observations_source_idx").on(t.sourceId),
  ],
);
export const ruleVersionSources = pgTable(
  "rule_version_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ruleId: text("rule_id").notNull(),
    version: integer("version").notNull(),
    sourceId: text("source_id").notNull(),
    snapshotHash: text("snapshot_hash").notNull(),
    quote: text("quote").notNull(),
    locator: jsonb("locator").notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.ruleId, t.version],
      foreignColumns: [stateRuleVersions.ruleId, stateRuleVersions.version],
    }),
    foreignKey({
      columns: [t.sourceId, t.snapshotHash],
      foreignColumns: [ruleSourceSnapshots.sourceId, ruleSourceSnapshots.hash],
    }),
    index("rule_version_sources_evidence_idx").on(t.sourceId, t.snapshotHash),
  ],
);
export const ruleVersionCalendars = pgTable(
  "rule_version_calendars",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ruleId: text("rule_id").notNull(),
    version: integer("version").notNull(),
    calendarId: text("calendar_id").notNull(),
    calendarVersion: integer("calendar_version").notNull(),
    packId: uuid("pack_id")
      .notNull()
      .references(() => statePackReleases.id),
  },
  (t) => [
    foreignKey({
      columns: [t.ruleId, t.version],
      foreignColumns: [stateRuleVersions.ruleId, stateRuleVersions.version],
    }),
    uniqueIndex("rule_version_calendars_rule_calendar_idx").on(
      t.ruleId,
      t.version,
      t.calendarId,
    ),
    index("rule_version_calendars_calendar_idx").on(
      t.calendarId,
      t.calendarVersion,
    ),
    check("rule_version_calendars_version", sql`${t.calendarVersion}>0`),
  ],
);
export const ruleCoverage = pgTable(
  "rule_coverage",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    packId: uuid("pack_id")
      .notNull()
      .references(() => statePackReleases.id),
    kind: text("kind").notNull(),
    scope: jsonb("scope").notNull(),
    evidence: jsonb("evidence").notNull(),
  },
  (t) => [
    check("rule_coverage_kind", sql`${t.kind} IN ('topic','tax')`),
    index("rule_coverage_pack_idx").on(t.packId),
  ],
);
export const stateReadiness = pgTable(
  "state_readiness",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    packId: uuid("pack_id")
      .notNull()
      .references(() => statePackReleases.id),
    key: text("key").notNull(),
    evidence: jsonb("evidence").notNull(),
  },
  (t) => [
    uniqueIndex("state_readiness_pack_key_idx").on(t.packId, t.key),
    check(
      "state_readiness_key",
      sql`${t.key} IN ('rules','local_costs','assistance','enrichment','mls','comps','legal','buyer_agreement')`,
    ),
  ],
);

// docs/specs/property-facts.md. Adapter/read boundaries validate positive fact schemas;
// these checks bound the persisted container without coupling CORE to the adapters.
export const propertyFactSources = pgTable(
  "property_fact_sources",
  {
    homeId: uuid("home_id").notNull().references(() => homes.id, { onDelete: "cascade" }),
    sourceId: text("source_id").notNull(),
    schemaVersion: integer("schema_version").notNull(),
    inputKey: text("input_key").notNull(),
    status: text("status", { enum: ["pending", "ready", "partial", "missing", "unavailable", "disabled"] }).notNull(),
    attemptId: uuid("attempt_id"),
    leaseUntil: timestamp("lease_until", { withTimezone: true, mode: "date" }),
    attemptedAt: timestamp("attempted_at", { withTimezone: true, mode: "date" }),
    retryAfter: timestamp("retry_after", { withTimezone: true, mode: "date" }),
    checkedAt: timestamp("checked_at", { withTimezone: true, mode: "date" }),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    reason: text("reason", { enum: ["no_context", "no_match", "ambiguous", "disabled", "no_dataset", "timeout", "rate_limit", "bad_response", "source_error"] }),
    facts: jsonb("facts").$type<Record<string, unknown>>().notNull().default({}),
  },
  table => [
    primaryKey({ columns: [table.homeId, table.sourceId] }),
    check("property_fact_sources_source_id_chk", sql`char_length(${table.sourceId}) between 1 and 100`),
    check("property_fact_sources_schema_version_chk", sql`${table.schemaVersion} > 0`),
    check("property_fact_sources_input_key_chk", sql`${table.inputKey} ~ '^[0-9a-f]{64}$'`),
    check("property_fact_sources_status_chk", sql`${table.status} in ('pending', 'ready', 'partial', 'missing', 'unavailable', 'disabled')`),
    check("property_fact_sources_reason_chk", sql`${table.reason} is null or ${table.reason} in ('no_context', 'no_match', 'ambiguous', 'disabled', 'no_dataset', 'timeout', 'rate_limit', 'bad_response', 'source_error')`),
    check("property_fact_sources_facts_chk", sql`jsonb_typeof(${table.facts}) = 'object' and octet_length(${table.facts}::text) <= 32768`),
  ],
);

// The RLT-51 importer/request writer enforces the shared 16 MiB cap under its
// import lock, including pending metadata. This table bounds each active cell.
export const propertyFactAreaData = pgTable(
  "property_fact_area_data",
  {
    sourceId: text("source_id", { enum: ["fcc.fixed.hex8", "fcc.mobile.hex9"] }).notNull(),
    areaKey: text("area_key").notNull(),
    resolution: smallint("resolution").notNull(),
    firstRequestedAt: timestamp("first_requested_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lastRequestedAt: timestamp("last_requested_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    manifest: jsonb("manifest").$type<Record<string, unknown>>(),
    checkedAt: timestamp("checked_at", { withTimezone: true, mode: "date" }),
    byteSize: integer("byte_size").notNull().default(0),
  },
  table => [
    primaryKey({ columns: [table.sourceId, table.areaKey] }),
    check("property_fact_area_data_cell_chk", sql`(${table.sourceId} = 'fcc.fixed.hex8' and ${table.resolution} = 8 and ${table.areaKey} ~ '^88[0-9a-f]{13}$') or (${table.sourceId} = 'fcc.mobile.hex9' and ${table.resolution} = 9 and ${table.areaKey} ~ '^89[0-9a-f]{13}$')`),
    check("property_fact_area_data_release_chk", sql`(${table.payload} is null and ${table.manifest} is null and ${table.checkedAt} is null) or (${table.payload} is not null and ${table.manifest} is not null and ${table.checkedAt} is not null and jsonb_typeof(${table.payload}) = 'object' and jsonb_typeof(${table.manifest}) = 'object')`),
    check("property_fact_area_data_bytes_chk", sql`${table.byteSize} between 0 and 32768 and octet_length(coalesce(${table.payload}::text, '')) + octet_length(coalesce(${table.manifest}::text, '')) <= ${table.byteSize}`),
  ],
);
// RLT-37: append operational jobs and shared monthly provider reservations.
export const ruleJobs = pgTable("rule_jobs", {
  id: uuid("id").defaultRandom().primaryKey(),
  jobType: text("job_type").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  sourceId: text("source_id").references(() => ruleSources.sourceId),
  state: text("state").notNull().default("pending"),
  attempts: integer("attempts").notNull().default(0),
  cursor: text("cursor"),
  leaseUntil: rulesTime("lease_until"),
  startedAt: rulesTime("started_at"),
  finishedAt: rulesTime("finished_at"),
  errorCode: text("error_code"),
  createdAt: rulesTime("created_at").notNull().defaultNow(),
}, (t) => [
  unique("rule_jobs_idempotency_idx").on(t.jobType, t.idempotencyKey),
  index("rule_jobs_source_idx").on(t.sourceId),
  check("rule_jobs_state", sql`${t.state} IN ('pending','leased','succeeded','failed','postponed','uncertain')`),
  check("rule_jobs_attempts", sql`${t.attempts} BETWEEN 0 AND 3`),
]);
export const ruleUsage = pgTable("rule_usage", {
  id: uuid("id").defaultRandom().primaryKey(),
  jobId: uuid("job_id").notNull().references(() => ruleJobs.id),
  provider: text("provider").notNull(),
  budgetBucket: text("budget_bucket").notNull(),
  period: text("period").notNull(),
  reservedCredits: integer("reserved_credits").notNull().default(0),
  actualCredits: integer("actual_credits"),
  reservedInputTokens: integer("reserved_input_tokens").notNull().default(0),
  reservedOutputTokens: integer("reserved_output_tokens").notNull().default(0),
  actualInputTokens: integer("actual_input_tokens"),
  actualOutputTokens: integer("actual_output_tokens"),
  reservedCostMicros: bigint("reserved_cost_micros", { mode: "number" }).notNull().default(0),
  actualCostMicros: bigint("actual_cost_micros", { mode: "number" }),
  reservedAt: rulesTime("reserved_at").notNull().defaultNow(),
  settledAt: rulesTime("settled_at"),
}, (t) => [
  unique("rule_usage_job_idx").on(t.jobId),
  index("rule_usage_budget_idx").on(t.provider, t.budgetBucket, t.period),
  check("rule_usage_nonnegative", sql`${t.reservedCredits} >= 0 AND ${t.actualCredits} >= 0 AND ${t.reservedInputTokens} >= 0 AND ${t.reservedOutputTokens} >= 0 AND ${t.actualInputTokens} >= 0 AND ${t.actualOutputTokens} >= 0 AND ${t.reservedCostMicros} >= 0 AND ${t.actualCostMicros} >= 0`),
]);


// PLAN storage is additive. CORE's plans.facts CHECKs deliberately stay unchanged.
export const planEvents = pgTable("plan_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
  stepId: uuid("step_id").references(() => steps.id, { onDelete: "set null" }),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "cascade" }),
  actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  actorRole: text("actor_role").notNull(),
  actorErased: boolean("actor_erased").notNull().default(false),
  event: text("event").$type<PlanEventName>().notNull(),
  payload: jsonb("payload").$type<PlanEventPayload>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  mutationId: uuid("mutation_id"),
  parentEventId: uuid("parent_event_id"),
}, t => [
  foreignKey({ columns: [t.parentEventId], foreignColumns: [t.id], name: "plan_events_parent_fk" }).onDelete("set null"),
  index("plan_events_plan_time_idx").on(t.planId, t.createdAt, t.id),
  index("plan_events_step_time_idx").on(t.stepId, t.createdAt, t.id),
  index("plan_events_deal_idx").on(t.dealId),
  index("plan_events_actor_idx").on(t.actorUserId),
  index("plan_events_parent_idx").on(t.parentEventId),
  uniqueIndex("plan_events_mutation_uidx").on(t.planId, t.mutationId),
  check("plan_events_event_chk", sql`${t.event} in (${sql.raw(planEventNames.map(name => "'" + name + "'").join(", "))})`),
  check("plan_events_role_chk", sql`${t.actorRole} in ('buyer','partner','agent','lender','title','attorney','inspector','insurance')`),
  check("plan_events_payload_chk", sql`jsonb_typeof(${t.payload}) = 'object'`),
  check("plan_events_mutation_parent_chk", sql`${t.mutationId} is null or ${t.parentEventId} is null`),
]);

// docs/specs/plan.md (RLT-45a): immutable generation evidence beside CORE Steps.
export const planStepOrigins = pgTable("plan_step_origins", {
  stepId: uuid("step_id").primaryKey().references(() => steps.id, { onDelete: "cascade" }),
  planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
  contextKey: text("context_key").notNull(),
  originKind: text("origin_kind").$type<"national" | "rule" | "gap">().notNull(),
  semanticKey: text("semantic_key").notNull(),
  originVersion: text("origin_version"),
  phase: text("phase").$type<import("../plans/origins").Phase>().notNull(),
  inputHash: text("input_hash").notNull(),
  generatedFields: jsonb("generated_fields").$type<import("../plans/origins").GeneratedFields>().notNull(),
  dateProposal: jsonb("date_proposal").$type<import("../plans/origins").DateProposal>(),
  reviewedProposalHash: text("reviewed_proposal_hash"),
  supersededAt: timestamp("superseded_at", { withTimezone: true, mode: "date" }),
  earlierAt: timestamp("earlier_at", { withTimezone: true, mode: "date" }),
  dismissedAt: timestamp("dismissed_at", { withTimezone: true, mode: "date" }),
  supersededByStepId: uuid("superseded_by_step_id").references(() => steps.id, { onDelete: "set null" }),
  ...dealTimestamps(),
}, t => [
  index("plan_step_origins_plan_idx").on(t.planId),
  index("plan_step_origins_successor_idx").on(t.supersededByStepId),
  uniqueIndex("plan_step_origins_active_uidx").on(t.planId, t.contextKey, t.semanticKey)
    .where(sql`${t.supersededAt} is null and ${t.earlierAt} is null and ${t.dismissedAt} is null`),
  check("plan_step_origins_kind_chk", sql`${t.originKind} in ('national','rule','gap')`),
  check("plan_step_origins_phase_chk", sql`${t.phase} in ('pre_offer','under_contract','closing','post_close')`),
  check("plan_step_origins_context_chk", sql`${t.contextKey} = 'household' or ${t.contextKey} ~ '^home:[0-9a-f-]{36}:[a-f0-9]{64}$'`),
  check("plan_step_origins_key_chk", sql`length(${t.semanticKey}) between 1 and 200`),
  check("plan_step_origins_hash_chk", sql`${t.inputHash} ~ '^[a-f0-9]{64}$' and (${t.reviewedProposalHash} is null or ${t.reviewedProposalHash} ~ '^[a-f0-9]{64}$')`),
  check("plan_step_origins_generated_chk", sql`jsonb_typeof(${t.generatedFields}) = 'object' and not (${t.generatedFields} ? 'dateProposal') and not (${t.generatedFields} ? 'date_proposal')`),
  check("plan_step_origins_proposal_chk", sql`${t.dateProposal} is null or jsonb_typeof(${t.dateProposal}) = 'object'`),
]);
// docs/specs/notifications.md — additive delivery foundations (55a).
const mailTime = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
export const notificationRuntime = pgTable("notification_runtime", {
  id: integer("id").primaryKey().default(1),
  senderOrigin: text("sender_origin"),
  projectId: text("project_id"),
  generation: integer("generation").notNull().default(0),
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: mailTime("lease_expires_at"),
  runStartedAt: mailTime("run_started_at"),
  lastSuccessAt: mailTime("last_success_at"),
  cursor: uuid("cursor"),
  batchOn: date("batch_on"),
  captureStartedAt: mailTime("capture_started_at"),
  captureProtocol: integer("capture_protocol"),
  captureGeneration: integer("capture_generation"),
  digestFooterReady: boolean("digest_footer_ready"),
  nextAttemptAt: mailTime("next_attempt_at"),
  mailLeaseToken: uuid("mail_lease_token"),
  mailLeaseExpiresAt: mailTime("mail_lease_expires_at"),
  pausedUntil: mailTime("paused_until"),
  pauseReason: text("pause_reason"),
  hashKeyChecks: jsonb("hash_key_checks").$type<Record<string, string>>().notNull().default({}),
}, t => [check("notification_runtime_key_checks", sql`jsonb_typeof(${t.hashKeyChecks}) = 'object'`),
  check("notification_runtime_singleton", sql`${t.id} = 1`),
  check("notification_runtime_generation", sql`${t.generation} >= 0`),
  check("notification_runtime_capture_protocol", sql`${t.captureProtocol} is null or ${t.captureProtocol} = 1`),
  check("notification_runtime_capture_generation", sql`${t.captureGeneration} is null or ${t.captureGeneration} >= 1`),
  check("notification_runtime_capture_state", sql`${t.captureProtocol} is null or (${t.captureGeneration} is not null and ${t.captureGeneration} >= 1 and ${t.captureStartedAt} is not null)`),
  check("notification_runtime_pause_reason", sql`${t.pauseReason} in ('daily_quota','monthly_quota','configuration','payload_mismatch')`)]);

export const notificationUsers = pgTable("notification_users", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  stopAll: boolean("stop_all").notNull().default(false),
  revision: integer("revision").notNull().default(0),
  disabledAt: mailTime("disabled_at"),
});
export const notificationPreferences = pgTable("notification_preferences", {
  id: uuid("id").primaryKey().defaultRandom(),
  searchId: uuid("search_id").notNull().references(() => searches.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  reminders: boolean("reminders").notNull().default(false),
  digest: boolean("digest").notNull().default(false),
  copies: boolean("copies").notNull().default(false),
  remindersEnabledAt: mailTime("reminders_enabled_at"),
  digestEnabledAt: mailTime("digest_enabled_at"),
  reminderCopyVersion: integer("reminder_copy_version"),
  digestCopyVersion: integer("digest_copy_version"),
  revision: integer("revision").notNull().default(0),
  accessEpoch: jsonb("access_epoch").$type<NotificationAccessEpoch>(),
  digestAccessBaseline: jsonb("digest_access_baseline").$type<DigestAccessBaselineV1>(),
}, t => [unique("notification_preferences_search_user").on(t.searchId, t.userId),
  index("notification_preferences_user").on(t.userId),
  check("notification_preferences_digest_baseline", sql`${t.digestAccessBaseline} is null or coalesce((
    jsonb_typeof(${t.digestAccessBaseline}) = 'object'
    and ${t.digestAccessBaseline}->'version' = '1'::jsonb
    and jsonb_typeof(${t.digestAccessBaseline}->'captureGeneration') = 'number'
    and (${t.digestAccessBaseline}->>'captureGeneration') ~ '^[1-9][0-9]*$'
    and jsonb_typeof(${t.digestAccessBaseline}->'observedAt') = 'string'
    and jsonb_typeof(${t.digestAccessBaseline}->'membership') in ('object','null')
    and case when jsonb_typeof(${t.digestAccessBaseline}->'participants') = 'array'
      then jsonb_array_length(${t.digestAccessBaseline}->'participants') <= 500
        and not jsonb_path_exists(${t.digestAccessBaseline}, '$.participants[*] ? (@.type() != "object")') else false end
    and case when jsonb_typeof(${t.digestAccessBaseline}->'assignments') = 'array'
      then jsonb_array_length(${t.digestAccessBaseline}->'assignments') <= 2000
        and not jsonb_path_exists(${t.digestAccessBaseline}, '$.assignments[*] ? (@.type() != "object")') else false end
  ),false)`),
  check("notification_preferences_copies", sql`not ${t.copies} or ${t.reminders}`),
  check("notification_preferences_consent", sql`(not ${t.reminders} or (${t.remindersEnabledAt} is not null and ${t.reminderCopyVersion} is not null)) and (not ${t.digest} or (${t.digestEnabledAt} is not null and ${t.digestCopyVersion} is not null))`)]);

export type NotificationDigestCounts = { homes: number; votes: number; comments: number; steps: number; dates: number; warnings: number };
export type NotificationCounts = { threeDays: number; tomorrow: number; today: number; coordinator: number; warnings: number; digest?: NotificationDigestCounts; digestEarlier?: NotificationDigestCounts; digestPartial?: boolean };
export const notificationDeliveries = pgTable("notification_deliveries", {
  id: uuid("id").primaryKey().defaultRandom(),
  searchId: uuid("search_id").notNull().references(() => searches.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  batchOn: date("batch_on").notNull(),
  reminders: boolean("reminders").notNull().default(false),
  digest: boolean("digest").notNull().default(false),
  counts: jsonb("counts").$type<NotificationCounts>(),
  fingerprint: text("fingerprint"),
  preferenceRevision: integer("preference_revision"),
  userRevision: integer("user_revision"),
  templateVersion: integer("template_version").notNull().default(1),
  state: text("state").notNull().default("pending"),
  attemptCount: integer("attempt_count").notNull().default(0),
  firstAttemptAt: mailTime("first_attempt_at"),
  signingIssuedAt: mailTime("signing_issued_at"),
  signingKeyVersion: text("signing_key_version"),
  senderFingerprint: text("sender_fingerprint"),
  recipientHash: text("recipient_hash"),
  hashKeyVersion: text("hash_key_version"),
  evaluatedAt: mailTime("evaluated_at"),
  retryAt: mailTime("retry_at"),
  expiresAt: mailTime("expires_at").notNull(),
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: mailTime("lease_expires_at"),
  runtimeGeneration: integer("runtime_generation"),
  providerId: text("provider_id"),
  reason: text("reason"),
}, t => [unique("notification_deliveries_daily").on(t.searchId, t.userId, t.batchOn),
  index("notification_deliveries_user").on(t.userId),
  index("notification_deliveries_due").on(t.state, t.retryAt),
  index("notification_deliveries_payload_expiry").on(t.expiresAt).where(sql`${t.counts} is not null`),
  index("notification_deliveries_provider").on(t.providerId),
  check("notification_deliveries_state", sql`${t.state} in ('pending','claimed','accepted','delivered','skipped','failed','unknown')`),
  check("notification_deliveries_attempts", sql`${t.attemptCount} between 0 and 3`),
  check("notification_deliveries_reason", sql`${t.reason} in ('ineligible','suppressed','expired','attempt_limit','retry_window','transport','timeout','server','concurrent','rate_limit','daily_quota','monthly_quota','configuration','payload_mismatch','recipient','schema','bounced','complained','failed','suppressed_by_provider')`)]);

export const notificationOpportunities = pgTable("notification_opportunities", {
  id: uuid("id").primaryKey().defaultRandom(),
  searchId: uuid("search_id").notNull().references(() => searches.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  stepId: uuid("step_id").references(() => steps.id, { onDelete: "cascade" }),
  dueOn: date("due_on"),
  lead: integer("lead"),
  zone: text("zone"),
  cutoff: mailTime("cutoff"),
  windowStart: mailTime("window_start"),
  windowEnd: mailTime("window_end"),
  reportingFrom: mailTime("reporting_from"),
  expiresAt: mailTime("expires_at").notNull(),
  fingerprint: text("fingerprint").notNull(),
  coordinator: boolean("coordinator").notNull().default(false),
  warning: boolean("warning").notNull().default(false),
  state: text("state").notNull().default("pending"),
  attemptedAt: mailTime("attempted_at"),
  envelopeId: uuid("envelope_id").references(() => notificationDeliveries.id, { onDelete: "set null" }),
}, t => [unique("notification_opportunities_step").on(t.stepId, t.userId, t.dueOn, t.lead),
  unique("notification_opportunities_week").on(t.searchId, t.userId, t.windowEnd),
  index("notification_opportunities_user").on(t.userId),
  index("notification_opportunities_search_state").on(t.searchId, t.state, t.expiresAt),
  index("notification_opportunities_envelope").on(t.envelopeId),
  check("notification_opportunities_state", sql`${t.state} in ('pending','selected','accepted','delivered','skipped','failed','unknown')`),
  check("notification_opportunities_kind", sql`(${t.kind} = 'reminder' and ${t.stepId} is not null and ${t.dueOn} is not null and ${t.lead} is not null and ${t.lead} in (0,1,3) and ${t.windowStart} is null and ${t.windowEnd} is null and ${t.reportingFrom} is null) or (${t.kind} = 'digest' and ${t.stepId} is null and ${t.dueOn} is null and ${t.lead} is null and ${t.zone} is null and ${t.cutoff} is null and ${t.windowStart} is not null and ${t.windowEnd} is not null and ${t.windowEnd} > ${t.windowStart} and ${t.reportingFrom} is not null)`)]);

// docs/specs/notifications.md — RLT-56 content-free capture and selection identities.
export const searchChanges = pgTable("search_changes", {
  id: uuid("id").primaryKey().defaultRandom(),
  searchId: uuid("search_id").notNull().references(() => searches.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  occurredAt: mailTime("occurred_at").notNull().default(sql`clock_timestamp()`),
  captureGeneration: integer("capture_generation").notNull(),
  actorUserId: text("actor_user_id").references(() => user.id, { onDelete: "set null" }),
  originId: uuid("origin_id").notNull(),
  homeId: uuid("home_id").references(() => homes.id, { onDelete: "cascade" }),
  commentId: uuid("comment_id").references(() => comments.id, { onDelete: "cascade" }),
  stepId: uuid("step_id").references(() => steps.id, { onDelete: "cascade" }),
  voteSubjectKey: uuid("vote_subject_key"),
  warningKind: text("warning_kind"),
}, t => [
  uniqueIndex("search_changes_origin_uidx").on(t.searchId, t.kind, t.originId),
  index("search_changes_search_time_idx").on(t.searchId, t.occurredAt, t.id),
  index("search_changes_time_idx").on(t.occurredAt, t.id),
  index("search_changes_home_idx").on(t.homeId).where(sql`${t.homeId} is not null`),
  index("search_changes_comment_idx").on(t.commentId).where(sql`${t.commentId} is not null`),
  index("search_changes_step_idx").on(t.stepId).where(sql`${t.stepId} is not null`),
  index("search_changes_actor_idx").on(t.actorUserId).where(sql`${t.actorUserId} is not null`),
  index("search_changes_vote_pair_idx").on(t.homeId, t.actorUserId, t.occurredAt.desc()).where(sql`${t.kind} = 'vote.changed'`),
  check("search_changes_kind", sql`${t.kind} in ('home.added','home.updated','vote.changed','comment.added','step.created','warning.added','warning.removed')`),
  check("search_changes_generation", sql`${t.captureGeneration} >= 1`),
  check("search_changes_warning", sql`${t.warningKind} is null or ${t.warningKind} in ('needs_recheck','rule_updated','retired','source_check_overdue')`),
  check("search_changes_resource", sql`(
    (${t.kind} in ('home.added','home.updated') and ${t.homeId} is not null and ${t.commentId} is null and ${t.stepId} is null and ${t.voteSubjectKey} is null and ${t.warningKind} is null)
    or (${t.kind} = 'vote.changed' and ${t.homeId} is not null and ${t.voteSubjectKey} is not null and ${t.commentId} is null and ${t.stepId} is null and ${t.warningKind} is null)
    or (${t.kind} = 'comment.added' and ${t.homeId} is not null and ${t.commentId} is not null and ${t.stepId} is null and ${t.voteSubjectKey} is null and ${t.warningKind} is null)
    or (${t.kind} = 'step.created' and ${t.stepId} is not null and ${t.homeId} is null and ${t.commentId} is null and ${t.voteSubjectKey} is null and ${t.warningKind} is null)
    or (${t.kind} in ('warning.added','warning.removed') and ${t.stepId} is not null and ${t.warningKind} is not null and ${t.homeId} is null and ${t.commentId} is null and ${t.voteSubjectKey} is null)
  )`),
]);

export const notificationWarningObservations = pgTable("notification_warning_observations", {
  stepId: uuid("step_id").notNull().references(() => steps.id, { onDelete: "cascade" }),
  warningKind: text("warning_kind").notNull(),
  present: boolean("present").notNull(),
  evidenceRevision: text("evidence_revision").notNull(),
  captureGeneration: integer("capture_generation").notNull(),
  revision: bigint("revision", { mode: "number" }).notNull().default(0),
  firstObservedAt: mailTime("first_observed_at").notNull(),
  observedAt: mailTime("observed_at").notNull(),
}, t => [
  primaryKey({ columns: [t.stepId, t.warningKind] }),
  index("notification_warning_observations_time_idx").on(t.observedAt, t.stepId, t.warningKind),
  index("notification_warning_observations_generation_idx").on(t.captureGeneration, t.stepId),
  check("notification_warning_observations_valid", sql`${t.warningKind} in ('needs_recheck','rule_updated','retired','source_check_overdue') and ${t.evidenceRevision} ~ '^[a-f0-9]{64}$' and ${t.captureGeneration} >= 1 and ${t.revision} >= 0`),
]);

export const notificationDigestItems = pgTable("notification_digest_items", {
  searchId: uuid("search_id").notNull().references(() => searches.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  source: text("source").notNull(),
  eventId: uuid("event_id").notNull(),
  opportunityId: uuid("opportunity_id").notNull().references(() => notificationOpportunities.id, { onDelete: "cascade" }),
  envelopeId: uuid("envelope_id").notNull().references(() => notificationDeliveries.id, { onDelete: "cascade" }),
  occurredAt: mailTime("occurred_at"),
  selectedAt: mailTime("selected_at").notNull().default(sql`clock_timestamp()`),
  attemptedAt: mailTime("attempted_at"),
  outcome: text("outcome").notNull().default("selected"),
}, t => [
  primaryKey({ columns: [t.searchId, t.userId, t.source, t.eventId] }),
  index("notification_digest_items_user_idx").on(t.userId),
  index("notification_digest_items_opportunity_idx").on(t.opportunityId),
  index("notification_digest_items_envelope_idx").on(t.envelopeId),
  check("notification_digest_items_source", sql`${t.source} in ('plan_events','search_changes')`),
  check("notification_digest_items_outcome", sql`${t.outcome} in ('selected','attempted','accepted','delivered','failed','unknown')`),
  check("notification_digest_items_attempt", sql`(${t.outcome} = 'selected' and ${t.attemptedAt} is null) or (${t.outcome} <> 'selected' and ${t.attemptedAt} is not null)`),
]);

export const mailAttempts = pgTable("mail_attempts", {
  id: uuid("id").primaryKey().defaultRandom(),
  envelopeId: uuid("envelope_id").references(() => notificationDeliveries.id, { onDelete: "set null" }),
  kind: text("kind").notNull(),
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  recipientHash: text("recipient_hash").notNull(),
  hashKeyVersion: text("hash_key_version").notNull(),
  reservedAt: mailTime("reserved_at").notNull().defaultNow(),
  nextAttemptAt: mailTime("next_attempt_at"),
  outcome: text("outcome").notNull().default("reserved"),
  providerId: text("provider_id"),
}, t => [index("mail_attempts_time").on(t.reservedAt),
  index("mail_attempts_recipient").on(t.hashKeyVersion, t.recipientHash, t.reservedAt),
  index("mail_attempts_envelope").on(t.envelopeId), index("mail_attempts_user").on(t.userId),
  index("mail_attempts_provider").on(t.providerId),
  check("mail_attempts_kind", sql`${t.kind} in ('magic_link','invitation','offer','notification','security_notice')`),
  check("mail_attempts_outcome", sql`${t.outcome} in ('reserved','accepted','delivered','delayed','failed','unknown','bounced','complained','suppressed')`)]);
export const mailSuppressions = pgTable("mail_suppressions", {
  recipientHash: text("recipient_hash").notNull(),
  hashKeyVersion: text("hash_key_version").notNull(),
  reason: text("reason").notNull(),
  createdAt: mailTime("created_at").notNull().defaultNow(),
}, t => [primaryKey({ columns: [t.hashKeyVersion, t.recipientHash] }),
  check("mail_suppressions_reason", sql`${t.reason} in ('bounced','complained','suppressed')`)]);
export const mailWebhookReceipts = pgTable("mail_webhook_receipts", {
  eventId: text("event_id").primaryKey(),
  providerId: text("provider_id").notNull(),
  recipientHash: text("recipient_hash"),
  hashKeyVersion: text("hash_key_version"),
  processedAt: mailTime("processed_at").notNull().defaultNow(),
  status: text("status").notNull(),
}, t => [index("mail_webhook_receipts_time").on(t.processedAt), index("mail_webhook_receipts_provider").on(t.providerId),
  check("mail_webhook_receipts_status", sql`${t.status} in ('sent','delivered','delayed','failed','bounced','complained','suppressed')`)]);

// docs/specs/data-rights.md, search-management.md: search-only interim erasure.
const rightsTime = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
export const dataDeletionRequests = pgTable("data_deletion_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  targetKind: text("target_kind").$type<"search">().notNull().default("search"),
  searchId: uuid("search_id").references(() => searches.id, { onDelete: "set null" }),
  searchIdSnapshot: uuid("search_id_snapshot").notNull(),
  requesterUserId: text("requester_user_id").references(() => user.id, { onDelete: "set null" }),
  requesterUserIdSnapshot: text("requester_user_id_snapshot"),
  mutationId: uuid("mutation_id").notNull(),
  requestedAt: rightsTime("requested_at").notNull().defaultNow(),
  purgeAfter: rightsTime("purge_after").notNull(),
  copyVersion: text("copy_version").notNull(),
  parentRequestId: uuid("parent_request_id"),
  state: text("state").$type<"pending" | "erasing" | "cleanup_pending" | "cancelled" | "completed">().notNull().default("pending"),
  stage: text("stage").notNull().default("adopt_output_manifests"),
  cursor: text("cursor"),
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: rightsTime("lease_expires_at"),
  generation: integer("generation").notNull().default(0),
  cancelledAt: rightsTime("cancelled_at"),
  completedAt: rightsTime("completed_at"),
  databaseErasedAt: rightsTime("database_erased_at"),
  lastError: text("last_error"),
  securityNoticeState: text("security_notice_state").$type<"not_applicable">().notNull().default("not_applicable"),
}, t => [
  index("data_deletion_requests_search_idx").on(t.searchId),
  index("data_deletion_requests_requester_idx").on(t.requesterUserId),
  index("data_deletion_requests_parent_idx").on(t.parentRequestId),
  index("data_deletion_requests_due_idx").on(t.state, t.purgeAfter, t.id),
  uniqueIndex("data_deletion_requests_mutation_uidx").on(t.searchIdSnapshot, t.mutationId),
  uniqueIndex("data_deletion_requests_active_uidx").on(t.searchIdSnapshot).where(sql`${t.state} in ('pending','erasing','cleanup_pending')`),
  check("data_deletion_requests_target_chk", sql`${t.targetKind} = 'search'`),
  check("data_deletion_requests_state_chk", sql`${t.state} in ('pending','erasing','cleanup_pending','cancelled','completed')`),
  check("data_deletion_requests_notice_chk", sql`${t.securityNoticeState} = 'not_applicable'`),
  check("data_deletion_requests_generation_chk", sql`${t.generation} >= 0`),
  check("data_deletion_requests_stage_chk", sql`length(${t.stage}) between 1 and 80`),
  check("data_deletion_requests_error_chk", sql`${t.lastError} is null or ${t.lastError} in ('database','configuration','lease_lost','inventory')`),
  check("data_deletion_requests_lease_chk", sql`(${t.leaseToken} is null) = (${t.leaseExpiresAt} is null)`),
]);

export const dataRightsRuntime = pgTable("data_rights_runtime", {
  id: integer("id").primaryKey().default(1),
  workerOrigin: text("worker_origin"),
  projectId: text("project_id"),
  generation: integer("generation").notNull().default(0),
  leaseToken: uuid("lease_token"),
  leaseExpiresAt: rightsTime("lease_expires_at"),
  cursor: uuid("cursor"),
  lastSuccessAt: rightsTime("last_success_at"),
  verifiedPlan: text("verified_plan"),
  restoreWindowHours: integer("restore_window_hours"),
  retentionCheckedAt: rightsTime("retention_checked_at"),
  replayLedgerHash: text("replay_ledger_hash"),
  replayCursor: uuid("replay_cursor"),
  replayGeneration: integer("replay_generation"),
}, t => [
  check("data_rights_runtime_replay_chk", sql`(${t.replayLedgerHash} is null and ${t.replayCursor} is null and ${t.replayGeneration} is null) or (${t.replayLedgerHash} is not null and ${t.replayLedgerHash} ~ '^[a-f0-9]{64}$' and ${t.replayGeneration} is not null and ${t.replayGeneration} >= 0)`),
  check("data_rights_runtime_singleton_chk", sql`${t.id} = 1`),
  check("data_rights_runtime_generation_chk", sql`${t.generation} >= 0`),
  check("data_rights_runtime_window_chk", sql`${t.restoreWindowHours} is null or ${t.restoreWindowHours} between 0 and 840`),
  check("data_rights_runtime_lease_chk", sql`(${t.leaseToken} is null) = (${t.leaseExpiresAt} is null)`),
]);

export const dataRightsCleanupObjects = pgTable("data_rights_cleanup_objects", {
  id: uuid("id").primaryKey().defaultRandom(),
  requestId: uuid("request_id").references(() => dataDeletionRequests.id),
  searchIdSnapshot: uuid("search_id_snapshot").notNull(),
  providerKind: text("provider_kind").$type<"photo" | "photo_upload" | "document">().notNull(),
  objectId: uuid("object_id").notNull(),
  locator: text("locator"),
  earliestSafeDelete: rightsTime("earliest_safe_delete").notNull(),
  state: text("state").$type<"cleanup_pending" | "completed">().notNull().default("cleanup_pending"),
  retryAt: rightsTime("retry_at"),
  reservation: jsonb("reservation").$type<Record<string, never>>().notNull().default({}),
  createdAt: rightsTime("created_at").notNull().defaultNow(),
  completedAt: rightsTime("completed_at"),
}, t => [
  uniqueIndex("data_rights_cleanup_objects_object_uidx").on(t.requestId, t.providerKind, t.objectId),
  uniqueIndex("data_rights_cleanup_objects_scope_object_uidx").on(t.searchIdSnapshot, t.providerKind, t.objectId),
  index("data_rights_cleanup_objects_unscoped_idx").on(t.searchIdSnapshot,t.id).where(sql`${t.requestId} is null and ${t.state} = 'cleanup_pending'`),
  index("data_rights_cleanup_objects_due_idx").on(t.state, t.retryAt),
  check("data_rights_cleanup_objects_kind_chk", sql`${t.providerKind} in ('photo','photo_upload','document')`),
  check("data_rights_cleanup_objects_state_chk", sql`${t.state} in ('cleanup_pending','completed')`),
  check("data_rights_cleanup_objects_reservation_chk", sql`${t.reservation} = '{}'::jsonb`),
  check("data_rights_cleanup_objects_locator_chk", sql`${t.locator} is null or octet_length(${t.locator}) <= 8192`),
]);

// RLT-38 / docs/specs/state-rules.md. Unpublished candidates live only in review
// items; only status history/projection and corrections reference loaded versions.
export const ruleReviewItems = pgTable("rule_review_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  ruleId: text("rule_id").notNull(),
  version: integer("version").notNull(),
  cause: text("cause").notNull(),
  state: text("state").notNull().default("pending"),
  dedupeKey: text("dedupe_key").notNull(),
  candidate: jsonb("candidate"),
  context: jsonb("context").notNull().default({}),
  snapshotHash: text("snapshot_hash"),
  contentHash: text("content_hash"),
  evidenceHash: text("evidence_hash"),
  findings: jsonb("findings").notNull().default([]),
  sourceDiffIds: jsonb("source_diff_ids").notNull().default([]),
  revision: integer("revision").notNull().default(1),
  resolvedBy: text("resolved_by").references(() => user.id, { onDelete: "set null" }),
  resolvedAttribution: text("resolved_attribution").notNull().default("not_recorded"),
  resolvedAt: rulesTime("resolved_at"),
  dispositionReason: text("disposition_reason"),
  createdAt: rulesTime("created_at").notNull().defaultNow(),
  updatedAt: rulesTime("updated_at").notNull().defaultNow(),
}, t => [
  unique("rule_review_items_dedupe_idx").on(t.dedupeKey),
  index("rule_review_items_queue_idx").on(t.state, t.createdAt),
  index("rule_review_items_rule_idx").on(t.ruleId, t.version),
  check("rule_review_items_valid", sql`${t.version}>0 AND ${t.revision}>0 AND ${t.state} IN ('pending','resolved','dismissed') AND ${t.resolvedAttribution} IN ('recorded','erased','not_recorded') AND jsonb_typeof(${t.context})='object' AND (${t.candidate} IS NULL OR jsonb_typeof(${t.candidate})='object') AND jsonb_typeof(${t.findings})='array' AND jsonb_typeof(${t.sourceDiffIds})='array'`),
  check("rule_review_items_hashes", sql`(${t.snapshotHash} IS NULL OR ${t.snapshotHash} ~ '^[a-f0-9]{64}$') AND (${t.contentHash} IS NULL OR ${t.contentHash} ~ '^[a-f0-9]{64}$') AND (${t.evidenceHash} IS NULL OR ${t.evidenceHash} ~ '^[a-f0-9]{64}$')`),
]);
export const ruleChecks = pgTable("rule_checks", {
  id: uuid("id").defaultRandom().primaryKey(),
  reviewItemId: uuid("review_item_id").references(() => ruleReviewItems.id),
  jobId: uuid("job_id").references(() => ruleJobs.id),
  ruleId: text("rule_id").notNull(),
  version: integer("version").notNull(),
  stage: text("stage").notNull(),
  contentHash: text("content_hash").notNull(),
  evidenceHash: text("evidence_hash").notNull(),
  result: text("result").notNull(),
  findings: jsonb("findings").notNull().default([]),
  provider: text("provider"),
  requestedModel: text("requested_model"),
  returnedModel: text("returned_model"),
  promptVersion: text("prompt_version"),
  promptHash: text("prompt_hash"),
  schemaVersion: integer("schema_version"),
  inputHash: text("input_hash"),
  inputTokens: integer("input_tokens"),
  outputTokens: integer("output_tokens"),
  effort: text("effort"),
  requestId: text("request_id"),
  retentionEvidence: jsonb("retention_evidence"),
  checkedAt: rulesTime("checked_at").notNull().defaultNow(),
}, t => [
  index("rule_checks_rule_idx").on(t.ruleId, t.version, t.checkedAt),
  index("rule_checks_review_idx").on(t.reviewItemId),
  check("rule_checks_valid", sql`${t.version}>0 AND ${t.stage} IN ('draft','check') AND ${t.result} IN ('drafted','pass','mismatch','insufficient_evidence','refusal','max_tokens','invalid_output','failure') AND jsonb_typeof(${t.findings})='array' AND (${t.schemaVersion} IS NULL OR ${t.schemaVersion}>0) AND (${t.inputTokens} IS NULL OR ${t.inputTokens}>=0) AND (${t.outputTokens} IS NULL OR ${t.outputTokens}>=0)`),
  check("rule_checks_hashes", sql`${t.contentHash} ~ '^[a-f0-9]{64}$' AND ${t.evidenceHash} ~ '^[a-f0-9]{64}$' AND (${t.promptHash} IS NULL OR ${t.promptHash} ~ '^[a-f0-9]{64}$') AND (${t.inputHash} IS NULL OR ${t.inputHash} ~ '^[a-f0-9]{64}$')`),
]);
export const ruleStatusEvents = pgTable("rule_status_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  ruleId: text("rule_id").notNull(),
  version: integer("version").notNull(),
  previousStatus: text("previous_status"),
  nextStatus: text("next_status").notNull(),
  actorKind: text("actor_kind").notNull(),
  actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
  attribution: text("attribution").notNull().default("not_recorded"),
  reason: text("reason").notNull(),
  contentHash: text("content_hash"),
  evidenceHash: text("evidence_hash"),
  checkHash: text("check_hash"),
  revision: integer("revision").notNull().default(1),
  createdAt: rulesTime("created_at").notNull().defaultNow(),
}, t => [
  foreignKey({ columns: [t.ruleId, t.version], foreignColumns: [stateRuleVersions.ruleId, stateRuleVersions.version] }),
  unique("rule_status_events_revision_idx").on(t.ruleId, t.version, t.revision),
  check("rule_status_events_valid", sql`${t.revision}>0 AND (${t.previousStatus} IS NULL OR ${t.previousStatus} IN ('AI-drafted','Confirmed','needs-re-check','retired')) AND ${t.nextStatus} IN ('AI-drafted','Confirmed','needs-re-check','retired') AND ${t.actorKind} IN ('owner','system','import') AND ${t.attribution} IN ('recorded','erased','not_recorded')`),
  check("rule_status_events_hashes", sql`(${t.contentHash} IS NULL OR ${t.contentHash} ~ '^[a-f0-9]{64}$') AND (${t.evidenceHash} IS NULL OR ${t.evidenceHash} ~ '^[a-f0-9]{64}$') AND (${t.checkHash} IS NULL OR ${t.checkHash} ~ '^[a-f0-9]{64}$')`),
]);
export const ruleStatusProjection = pgTable("rule_status_projection", {
  ruleId: text("rule_id").notNull(),
  version: integer("version").notNull(),
  status: text("status").notNull().default("AI-drafted"),
  verificationBadge: text("verification_badge").notNull().default("AI-drafted"),
  revision: integer("revision").notNull().default(1),
  lastCheckId: uuid("last_check_id").references(() => ruleChecks.id),
  lastVerifiedAt: rulesTime("last_verified_at"),
  confirmedBy: text("confirmed_by").references(() => user.id, { onDelete: "set null" }),
  attribution: text("attribution").notNull().default("not_recorded"),
  confirmedAt: rulesTime("confirmed_at"),
  basis: text("basis"),
  contentHash: text("content_hash"),
  evidenceHash: text("evidence_hash"),
}, t => [
  primaryKey({ columns: [t.ruleId, t.version] }),
  foreignKey({ columns: [t.ruleId, t.version], foreignColumns: [stateRuleVersions.ruleId, stateRuleVersions.version] }),
  check("rule_status_projection_valid", sql`${t.revision}>0 AND ${t.status} IN ('AI-drafted','Confirmed','needs-re-check','retired') AND ${t.verificationBadge} IN ('AI-drafted','Confirmed') AND ${t.attribution} IN ('recorded','erased','not_recorded')`),
  check("rule_status_projection_hashes", sql`(${t.contentHash} IS NULL OR ${t.contentHash} ~ '^[a-f0-9]{64}$') AND (${t.evidenceHash} IS NULL OR ${t.evidenceHash} ~ '^[a-f0-9]{64}$')`),
]);
export const ruleCorrections = pgTable("rule_corrections", {
  id: uuid("id").defaultRandom().primaryKey(),
  ruleId: text("rule_id").notNull(),
  version: integer("version").notNull(),
  submitterId: text("submitter_id").references(() => user.id, { onDelete: "set null" }),
  submitterAttribution: text("submitter_attribution").notNull().default("not_recorded"),
  submitterRole: text("submitter_role"),
  category: text("category").notNull(),
  field: text("field"),
  suggestedValue: jsonb("suggested_value"),
  sourceId: text("source_id").references(() => ruleSources.sourceId),
  locator: jsonb("locator"),
  state: text("state").notNull().default("pending"),
  dispositionReason: text("disposition_reason"),
  resolvedBy: text("resolved_by").references(() => user.id, { onDelete: "set null" }),
  resolvedAttribution: text("resolved_attribution").notNull().default("not_recorded"),
  resolvedAt: rulesTime("resolved_at"),
  revision: integer("revision").notNull().default(1),
  createdAt: rulesTime("created_at").notNull().defaultNow(),
}, t => [
  foreignKey({ columns: [t.ruleId, t.version], foreignColumns: [stateRuleVersions.ruleId, stateRuleVersions.version] }),
  index("rule_corrections_queue_idx").on(t.state, t.createdAt),
  index("rule_corrections_submitter_idx").on(t.submitterId, t.createdAt),
  check("rule_corrections_valid", sql`${t.revision}>0 AND (${t.submitterAttribution}='erased' OR (${t.submitterRole} IS NOT NULL AND ${t.field} IS NOT NULL)) AND ${t.submitterRole} IN ('realtor','agent','attorney','owner') AND ${t.category} IN ('wording','applicability','deadline','tax_or_fee','source_or_status') AND ${t.state} IN ('pending','resolved','dismissed') AND ${t.submitterAttribution} IN ('recorded','erased','not_recorded') AND ${t.resolvedAttribution} IN ('recorded','erased','not_recorded')`),
]);

// docs/specs/documents.md § Data, disposal and TRUST seams (RLT-60a). Upload intents, stored
// objects, file references and the DOCS storage ledger. Plan and scope are snapshots, not cascading
// keys, so disposal data survives a parent's deletion. No filenames, content or credentials.
const documentCategories = sql`('preapproval_letter','buyer_agreement','purchase_contract','disclosure','hoa_package','condo_package','inspection_report','loan_estimate','closing_disclosure')`;
export const documentUploadStates = ["prepared", "token_issued", "uploaded", "checking", "available", "rejected", "expired"] as const;
export const documentUploads = pgTable("document_uploads", {
  id: uuid("id").primaryKey(),
  documentId: uuid("document_id").references(() => documents.id, { onDelete: "set null" }),
  planId: uuid("plan_id").notNull(),
  dealId: uuid("deal_id"),
  uploaderUserId: text("uploader_user_id").references(() => user.id, { onDelete: "set null" }),
  objectPath: text("object_path").notNull(),
  declaredSize: integer("declared_size").notNull(),
  category: text("category").notNull(),
  confirmationVersion: text("confirmation_version").notNull(),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true, mode: "date" }).notNull(),
  state: text("state").notNull(),
  tokenIssuedAt: timestamp("token_issued_at", { withTimezone: true, mode: "date" }),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true, mode: "date" }),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true, mode: "date" }),
  leaseUntil: timestamp("lease_until", { withTimezone: true, mode: "date" }),
  attemptId: uuid("attempt_id"),
  outcome: text("outcome"),
  completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, t => [
  uniqueIndex("document_uploads_path_uidx").on(t.objectPath),
  uniqueIndex("document_uploads_one_active_uidx").on(t.documentId).where(sql`${t.state} in ('prepared','token_issued','uploaded','checking')`),
  index("document_uploads_plan_idx").on(t.planId),
  check("document_uploads_state_chk", sql`${t.state} in ('prepared','token_issued','uploaded','checking','available','rejected','expired')`),
  check("document_uploads_category_chk", sql`${t.category} in ${documentCategories}`),
  check("document_uploads_size_chk", sql`${t.declaredSize} between 1 and 20971520`),
  check("document_uploads_path_chk", sql`${t.objectPath} ~ '^documents/[0-9a-f-]{36}/[0-9a-f-]{36}\\.pdf$'`),
  check("document_uploads_outcome_chk", sql`${t.outcome} is null or char_length(${t.outcome}) <= 64`),
]);

export const documentObjects = pgTable("document_objects", {
  id: uuid("id").primaryKey(),
  planId: uuid("plan_id").notNull(),
  locator: text("locator").notNull(),
  uploadId: uuid("upload_id").notNull(),
  uploadedAt: timestamp("uploaded_at", { withTimezone: true, mode: "date" }).notNull(),
  sha256: text("sha256"),
  mimeType: text("mime_type"),
  byteSize: bigint("byte_size", { mode: "number" }),
  pageCount: integer("page_count"),
  checkVersion: text("check_version"),
  verifiedAt: timestamp("verified_at", { withTimezone: true, mode: "date" }),
  state: text("state").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, t => [
  uniqueIndex("document_objects_locator_uidx").on(t.locator),
  uniqueIndex("document_objects_upload_uidx").on(t.uploadId),
  index("document_objects_plan_idx").on(t.planId),
  check("document_objects_state_chk", sql`${t.state} in ('quarantined','available','disposal_pending','deleting','disposed')`),
  check("document_objects_sha_chk", sql`${t.sha256} is null or ${t.sha256} ~ '^[0-9a-f]{64}$'`),
  check("document_objects_available_chk", sql`${t.state} <> 'available' or (${t.sha256} is not null and ${t.mimeType} = 'application/pdf' and ${t.byteSize} > 0 and ${t.pageCount} between 1 and 200 and ${t.verifiedAt} is not null)`),
]);

export const documentFiles = pgTable("document_files", {
  documentId: uuid("document_id").primaryKey().references(() => documents.id, { onDelete: "cascade" }),
  objectId: uuid("object_id").notNull().references(() => documentObjects.id),
  sourceDocumentId: uuid("source_document_id"),
  dealId: uuid("deal_id").references(() => deals.id, { onDelete: "set null" }),
  checkVersion: text("check_version").notNull(),
  blockedAt: timestamp("blocked_at", { withTimezone: true, mode: "date" }),
  blockCode: text("block_code"),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
}, t => [
  index("document_files_object_idx").on(t.objectId),
  uniqueIndex("document_files_deal_copy_uidx").on(t.sourceDocumentId, t.dealId).where(sql`${t.sourceDocumentId} is not null`),
  check("document_files_block_chk", sql`(${t.blockedAt} is null) = (${t.blockCode} is null)`),
]);

export const documentStorageReservations = pgTable("document_storage_reservations", {
  id: uuid("id").primaryKey(),
  operation: text("operation").notNull(),
  mutationId: uuid("mutation_id").notNull(),
  planId: uuid("plan_id"),
  objectId: uuid("object_id"),
  disposalLocator: text("disposal_locator"),
  storageBytes: bigint("storage_bytes", { mode: "number" }).notNull().default(0),
  storeReadBytes: bigint("store_read_bytes", { mode: "number" }).notNull().default(0),
  browserBytes: bigint("browser_bytes", { mode: "number" }).notNull().default(0),
  originTransferBytes: bigint("origin_transfer_bytes", { mode: "number" }).notNull().default(0),
  simpleOps: integer("simple_ops").notNull().default(0),
  advancedOps: integer("advanced_ops").notNull().default(0),
  // Set when an upload's one token is issued. Kept on the ledger row itself, so the "never got a
  // token" decision survives the intent's erasure.
  tokenIssuedAt: timestamp("token_issued_at", { withTimezone: true, mode: "date" }),
  outcome: text("outcome").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  settledAt: timestamp("settled_at", { withTimezone: true, mode: "date" }),
}, t => [
  uniqueIndex("document_storage_reservations_mutation_uidx").on(t.mutationId, t.operation),
  index("document_storage_reservations_created_idx").on(t.createdAt),
  index("document_storage_reservations_plan_idx").on(t.planId),
  check("document_storage_reservations_operation_chk", sql`${t.operation} in ('upload','verify','read','page_read','delete')`),
  check("document_storage_reservations_outcome_chk", sql`${t.outcome} in ('reserved','succeeded','failed','uncertain','released')`),
  check("document_storage_reservations_bytes_chk", sql`least(${t.storageBytes}, ${t.storeReadBytes}, ${t.browserBytes}, ${t.originTransferBytes}, ${t.simpleOps}, ${t.advancedOps}) >= 0`),
]);
