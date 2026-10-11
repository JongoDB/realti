CREATE TABLE "criteria" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"search_id" uuid NOT NULL,
	"polarity" text NOT NULL,
	"field" text NOT NULL,
	"operator" text NOT NULL,
	"value" jsonb NOT NULL,
	"position" integer NOT NULL,
	"created_by_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "criteria_polarity_chk" CHECK ("criteria"."polarity" in ('must_have', 'must_not')),
	CONSTRAINT "criteria_field_chk" CHECK ("criteria"."field" in ('price', 'beds', 'baths', 'sqft', 'lot_sqft', 'hoa_monthly', 'tax_annual', 'year_built', 'days_on_market', 'property_type', 'status', 'city', 'state', 'zip', 'parking_spaces', 'garage')),
	CONSTRAINT "criteria_operator_chk" CHECK ("criteria"."operator" in ('eq', 'gte', 'lte', 'between', 'in', 'not_in')),
	CONSTRAINT "criteria_position_chk" CHECK ("criteria"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "criteria" ADD CONSTRAINT "criteria_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "criteria" ADD CONSTRAINT "criteria_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "criteria_search_position_idx" ON "criteria" USING btree ("search_id","position");