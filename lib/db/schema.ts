import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Lookup } from "../jurisdictions/model";
import type { BuyerBrief, TraitFacts } from "../brief/model";
import type { CriterionValue } from "../criteria/fields";

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name"),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at", { mode: "date" }).notNull(),
  updatedAt: timestamp("updated_at", { mode: "date" }).notNull(),
});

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
      .unique()
      .references(() => user.id),
    name: text("name").notNull(),
    brief: jsonb("brief").$type<BuyerBrief>(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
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
    fieldProvenance: jsonb("field_provenance").$type<Record<string, "user">>().notNull().default({}),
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
