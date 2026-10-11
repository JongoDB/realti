CREATE TABLE "offer_intent_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"offer_intent_id" uuid NOT NULL,
	"from_status" text,
	"to_status" text NOT NULL,
	"action" text NOT NULL,
	"actor_user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offer_intent_events_from_chk" CHECK ("offer_intent_events"."from_status" is null or "offer_intent_events"."from_status" in ('draft', 'sent', 'acknowledged', 'withdrawn')),
	CONSTRAINT "offer_intent_events_to_chk" CHECK ("offer_intent_events"."to_status" in ('draft', 'sent', 'acknowledged', 'withdrawn')),
	CONSTRAINT "offer_intent_events_action_chk" CHECK ("offer_intent_events"."action" in ('create', 'send', 'acknowledge', 'withdraw'))
);
--> statement-breakpoint
CREATE TABLE "offer_intents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"home_id" uuid NOT NULL,
	"search_id" uuid NOT NULL,
	"created_by_user_id" text NOT NULL,
	"offer_price_cents" bigint NOT NULL,
	"inspection" boolean DEFAULT false NOT NULL,
	"financing" boolean DEFAULT false NOT NULL,
	"appraisal" boolean DEFAULT false NOT NULL,
	"sale_of_current_home" boolean DEFAULT false NOT NULL,
	"contingency_other" text,
	"note" text,
	"ack_note" text,
	"status" text NOT NULL,
	"sent_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"acknowledged_by_user_id" text,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "offer_intents_price_chk" CHECK ("offer_intents"."offer_price_cents" > 0 and "offer_intents"."offer_price_cents" <= 10000000000),
	CONSTRAINT "offer_intents_status_chk" CHECK ("offer_intents"."status" in ('draft', 'sent', 'acknowledged', 'withdrawn')),
	CONSTRAINT "offer_intents_other_chk" CHECK ("offer_intents"."contingency_other" is null or char_length("offer_intents"."contingency_other") between 1 and 500),
	CONSTRAINT "offer_intents_note_chk" CHECK ("offer_intents"."note" is null or char_length("offer_intents"."note") between 1 and 2000),
	CONSTRAINT "offer_intents_ack_chk" CHECK ("offer_intents"."ack_note" is null or char_length("offer_intents"."ack_note") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "offer_intent_events" ADD CONSTRAINT "offer_intent_events_offer_intent_id_offer_intents_id_fk" FOREIGN KEY ("offer_intent_id") REFERENCES "public"."offer_intents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_intent_events" ADD CONSTRAINT "offer_intent_events_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_intents" ADD CONSTRAINT "offer_intents_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_intents" ADD CONSTRAINT "offer_intents_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_intents" ADD CONSTRAINT "offer_intents_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_intents" ADD CONSTRAINT "offer_intents_acknowledged_by_user_id_user_id_fk" FOREIGN KEY ("acknowledged_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offer_intents" ADD CONSTRAINT "offer_intents_withdrawn_by_user_id_user_id_fk" FOREIGN KEY ("withdrawn_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "offer_intents_one_open_uidx" ON "offer_intents" USING btree ("home_id") WHERE "offer_intents"."status" in ('draft', 'sent', 'acknowledged');