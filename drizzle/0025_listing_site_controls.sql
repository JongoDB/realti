CREATE TABLE "listing_site_controls" (
	"site_key" text PRIMARY KEY NOT NULL,
	"read_enabled" boolean DEFAULT false NOT NULL,
	"display_enabled" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"reason" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_site_controls_site_chk" CHECK ("listing_site_controls"."site_key" in ('zillow', 'redfin', 'realtor')),
	CONSTRAINT "listing_site_controls_revision_chk" CHECK ("listing_site_controls"."revision" >= 1),
	CONSTRAINT "listing_site_controls_reason_chk" CHECK ("listing_site_controls"."reason" is null or char_length("listing_site_controls"."reason") <= 200)
);
--> statement-breakpoint
INSERT INTO "listing_site_controls" ("site_key", "read_enabled", "display_enabled", "reason") VALUES ('zillow', true, true, 'seeded enabled at rollout'), ('redfin', true, true, 'seeded enabled at rollout'), ('realtor', true, true, 'seeded enabled at rollout') ON CONFLICT ("site_key") DO NOTHING;
