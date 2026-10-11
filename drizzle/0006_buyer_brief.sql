ALTER TABLE "searches" ADD COLUMN "brief" jsonb;
--> statement-breakpoint
ALTER TABLE "searches" ADD CONSTRAINT "searches_brief_chk" CHECK ("brief" is null or jsonb_typeof("brief") = 'object');
--> statement-breakpoint
ALTER TABLE "homes" ADD COLUMN "trait_facts" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "homes" ADD CONSTRAINT "homes_trait_facts_chk" CHECK (jsonb_typeof("trait_facts") = 'object');
