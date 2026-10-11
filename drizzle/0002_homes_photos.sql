CREATE TABLE "homes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"search_id" uuid NOT NULL,
	"source" text NOT NULL,
	"source_listing_id" text,
	"source_url" text NOT NULL,
	"canonical_url" text NOT NULL,
	"address_line" text,
	"city" text,
	"state" text,
	"zip" text,
	"price_cents" bigint,
	"beds" numeric(4, 1),
	"baths" numeric(4, 1),
	"sqft" integer,
	"lot_sqft" integer,
	"hoa_monthly_cents" bigint,
	"tax_annual_cents" bigint,
	"year_built" integer,
	"days_on_market" integer,
	"property_type" text,
	"status" text,
	"parking_spaces" numeric(4, 1),
	"garage" boolean,
	"summary" text,
	"field_provenance" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"saved_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "homes_source_chk" CHECK ("homes"."source" in ('zillow', 'redfin', 'realtor', 'other')),
	CONSTRAINT "homes_source_url_chk" CHECK (char_length("homes"."source_url") between 1 and 2000),
	CONSTRAINT "homes_canonical_chk" CHECK (char_length("homes"."canonical_url") between 1 and 2000),
	CONSTRAINT "homes_listing_id_chk" CHECK ("homes"."source_listing_id" is null or char_length("homes"."source_listing_id") between 1 and 64),
	CONSTRAINT "homes_address_chk" CHECK ("homes"."address_line" is null or char_length("homes"."address_line") <= 200),
	CONSTRAINT "homes_city_chk" CHECK ("homes"."city" is null or char_length("homes"."city") <= 80),
	CONSTRAINT "homes_state_chk" CHECK ("homes"."state" is null or "homes"."state" in ('AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY')),
	CONSTRAINT "homes_zip_chk" CHECK ("homes"."zip" is null or "homes"."zip" ~ '^[0-9]{5}(-[0-9]{4})?$'),
	CONSTRAINT "homes_price_chk" CHECK ("homes"."price_cents" is null or ("homes"."price_cents" > 0 and "homes"."price_cents" <= 10000000000)),
	CONSTRAINT "homes_beds_chk" CHECK ("homes"."beds" is null or ("homes"."beds" >= 0 and "homes"."beds" <= 99 and "homes"."beds" = trunc("homes"."beds"))),
	CONSTRAINT "homes_baths_chk" CHECK ("homes"."baths" is null or ("homes"."baths" >= 0 and "homes"."baths" <= 99 and "homes"."baths" * 2 = trunc("homes"."baths" * 2))),
	CONSTRAINT "homes_sqft_chk" CHECK ("homes"."sqft" is null or "homes"."sqft" between 1 and 1000000),
	CONSTRAINT "homes_lot_chk" CHECK ("homes"."lot_sqft" is null or "homes"."lot_sqft" between 1 and 1000000),
	CONSTRAINT "homes_hoa_chk" CHECK ("homes"."hoa_monthly_cents" is null or ("homes"."hoa_monthly_cents" >= 0 and "homes"."hoa_monthly_cents" <= 10000000000)),
	CONSTRAINT "homes_tax_chk" CHECK ("homes"."tax_annual_cents" is null or ("homes"."tax_annual_cents" >= 0 and "homes"."tax_annual_cents" <= 10000000000)),
	CONSTRAINT "homes_year_chk" CHECK ("homes"."year_built" is null or "homes"."year_built" between 1700 and 2100),
	CONSTRAINT "homes_dom_chk" CHECK ("homes"."days_on_market" is null or "homes"."days_on_market" between 0 and 100000),
	CONSTRAINT "homes_property_chk" CHECK ("homes"."property_type" is null or "homes"."property_type" in ('single_family', 'condo', 'townhouse', 'multi_family', 'manufactured', 'land', 'other')),
	CONSTRAINT "homes_status_chk" CHECK ("homes"."status" is null or "homes"."status" in ('active', 'pending', 'contingent', 'sold', 'off_market', 'unsure')),
	CONSTRAINT "homes_parking_chk" CHECK ("homes"."parking_spaces" is null or ("homes"."parking_spaces" >= 0 and "homes"."parking_spaces" <= 99 and "homes"."parking_spaces" * 2 = trunc("homes"."parking_spaces" * 2))),
	CONSTRAINT "homes_summary_chk" CHECK ("homes"."summary" is null or char_length("homes"."summary") <= 500)
);
--> statement-breakpoint
CREATE TABLE "photo_uploads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"home_id" uuid NOT NULL,
	"uploaded_by_user_id" text NOT NULL,
	"storage_key" text NOT NULL,
	"declared_content_type" text NOT NULL,
	"declared_byte_size" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "photo_uploads_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"home_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"position" smallint NOT NULL,
	"uploaded_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photos_position_chk" CHECK ("photos"."position" between 0 and 7),
	CONSTRAINT "photos_type_chk" CHECK ("photos"."content_type" = 'image/webp'),
	CONSTRAINT "photos_size_chk" CHECK ("photos"."byte_size" between 1 and 4000000)
);
--> statement-breakpoint
ALTER TABLE "homes" ADD CONSTRAINT "homes_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "homes" ADD CONSTRAINT "homes_saved_by_user_id_user_id_fk" FOREIGN KEY ("saved_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_uploads" ADD CONSTRAINT "photo_uploads_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photo_uploads" ADD CONSTRAINT "photo_uploads_uploaded_by_user_id_user_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_uploaded_by_user_id_user_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "homes_search_canonical_uidx" ON "homes" USING btree ("search_id","canonical_url");--> statement-breakpoint
CREATE UNIQUE INDEX "homes_source_listing_uidx" ON "homes" USING btree ("search_id","source","source_listing_id") WHERE "homes"."source_listing_id" is not null;--> statement-breakpoint
CREATE INDEX "homes_search_created_idx" ON "homes" USING btree ("search_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "photo_uploads_home_idx" ON "photo_uploads" USING btree ("home_id");--> statement-breakpoint
CREATE UNIQUE INDEX "photos_home_position_uidx" ON "photos" USING btree ("home_id","position");