CREATE TABLE "comments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"home_id" uuid NOT NULL,
	"author_user_id" text NOT NULL,
	"author_role" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "comments_body_chk" CHECK (char_length("comments"."body") between 1 and 2000),
	CONSTRAINT "comments_role_chk" CHECK ("comments"."author_role" in ('buyer', 'partner', 'realtor'))
);
--> statement-breakpoint
CREATE TABLE "household_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"home_id" uuid NOT NULL,
	"author_user_id" text NOT NULL,
	"author_role" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "household_notes_body_chk" CHECK (char_length("household_notes"."body") between 1 and 2000),
	CONSTRAINT "household_notes_role_chk" CHECK ("household_notes"."author_role" in ('buyer', 'partner', 'realtor'))
);
--> statement-breakpoint
CREATE TABLE "votes" (
	"home_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"vote" text NOT NULL,
	"note" text,
	"voter_role" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "votes_home_id_user_id_pk" PRIMARY KEY("home_id","user_id"),
	CONSTRAINT "votes_vote_chk" CHECK ("votes"."vote" in ('yes', 'maybe', 'no')),
	CONSTRAINT "votes_note_chk" CHECK ("votes"."note" is null or char_length("votes"."note") between 1 and 500),
	CONSTRAINT "votes_role_chk" CHECK ("votes"."voter_role" in ('buyer', 'partner', 'realtor'))
);
--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_notes" ADD CONSTRAINT "household_notes_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "household_notes" ADD CONSTRAINT "household_notes_author_user_id_user_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votes" ADD CONSTRAINT "votes_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "votes" ADD CONSTRAINT "votes_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_home_created_idx" ON "comments" USING btree ("home_id","created_at");--> statement-breakpoint
CREATE INDEX "comments_author_created_idx" ON "comments" USING btree ("author_user_id","created_at");--> statement-breakpoint
CREATE INDEX "household_notes_home_created_idx" ON "household_notes" USING btree ("home_id","created_at");