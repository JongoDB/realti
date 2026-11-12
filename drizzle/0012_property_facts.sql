CREATE TABLE "property_fact_area_data" (
	"source_id" text NOT NULL,
	"area_key" text NOT NULL,
	"resolution" smallint NOT NULL,
	"first_requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb,
	"manifest" jsonb,
	"checked_at" timestamp with time zone,
	"byte_size" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "property_fact_area_data_source_id_area_key_pk" PRIMARY KEY("source_id","area_key"),
	CONSTRAINT "property_fact_area_data_cell_chk" CHECK (("property_fact_area_data"."source_id" = 'fcc.fixed.hex8' and "property_fact_area_data"."resolution" = 8 and "property_fact_area_data"."area_key" ~ '^88[0-9a-f]{13}$') or ("property_fact_area_data"."source_id" = 'fcc.mobile.hex9' and "property_fact_area_data"."resolution" = 9 and "property_fact_area_data"."area_key" ~ '^89[0-9a-f]{13}$')),
	CONSTRAINT "property_fact_area_data_release_chk" CHECK (("property_fact_area_data"."payload" is null and "property_fact_area_data"."manifest" is null and "property_fact_area_data"."checked_at" is null) or ("property_fact_area_data"."payload" is not null and "property_fact_area_data"."manifest" is not null and "property_fact_area_data"."checked_at" is not null and jsonb_typeof("property_fact_area_data"."payload") = 'object' and jsonb_typeof("property_fact_area_data"."manifest") = 'object')),
	CONSTRAINT "property_fact_area_data_bytes_chk" CHECK ("property_fact_area_data"."byte_size" between 0 and 32768 and octet_length(coalesce("property_fact_area_data"."payload"::text, '')) + octet_length(coalesce("property_fact_area_data"."manifest"::text, '')) <= "property_fact_area_data"."byte_size")
);
--> statement-breakpoint
CREATE TABLE "property_fact_sources" (
	"home_id" uuid NOT NULL,
	"source_id" text NOT NULL,
	"schema_version" integer NOT NULL,
	"input_key" text NOT NULL,
	"status" text NOT NULL,
	"attempt_id" uuid,
	"lease_until" timestamp with time zone,
	"attempted_at" timestamp with time zone,
	"retry_after" timestamp with time zone,
	"checked_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"reason" text,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "property_fact_sources_home_id_source_id_pk" PRIMARY KEY("home_id","source_id"),
	CONSTRAINT "property_fact_sources_source_id_chk" CHECK (char_length("property_fact_sources"."source_id") between 1 and 100),
	CONSTRAINT "property_fact_sources_schema_version_chk" CHECK ("property_fact_sources"."schema_version" > 0),
	CONSTRAINT "property_fact_sources_input_key_chk" CHECK ("property_fact_sources"."input_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "property_fact_sources_status_chk" CHECK ("property_fact_sources"."status" in ('pending', 'ready', 'partial', 'missing', 'unavailable', 'disabled')),
	CONSTRAINT "property_fact_sources_reason_chk" CHECK ("property_fact_sources"."reason" is null or "property_fact_sources"."reason" in ('no_context', 'no_match', 'ambiguous', 'disabled', 'no_dataset', 'timeout', 'rate_limit', 'bad_response', 'source_error')),
	CONSTRAINT "property_fact_sources_facts_chk" CHECK (jsonb_typeof("property_fact_sources"."facts") = 'object' and octet_length("property_fact_sources"."facts"::text) <= 32768)
);
--> statement-breakpoint
ALTER TABLE "property_fact_sources" ADD CONSTRAINT "property_fact_sources_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;