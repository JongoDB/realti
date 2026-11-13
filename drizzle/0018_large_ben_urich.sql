CREATE TABLE "plan_step_origins" (
	"step_id" uuid PRIMARY KEY NOT NULL,
	"plan_id" uuid NOT NULL,
	"context_key" text NOT NULL,
	"origin_kind" text NOT NULL,
	"semantic_key" text NOT NULL,
	"origin_version" text,
	"phase" text NOT NULL,
	"input_hash" text NOT NULL,
	"generated_fields" jsonb NOT NULL,
	"date_proposal" jsonb,
	"reviewed_proposal_hash" text,
	"superseded_at" timestamp with time zone,
	"earlier_at" timestamp with time zone,
	"dismissed_at" timestamp with time zone,
	"superseded_by_step_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_step_origins_kind_chk" CHECK ("plan_step_origins"."origin_kind" in ('national','rule','gap')),
	CONSTRAINT "plan_step_origins_phase_chk" CHECK ("plan_step_origins"."phase" in ('pre_offer','under_contract','closing','post_close')),
	CONSTRAINT "plan_step_origins_context_chk" CHECK ("plan_step_origins"."context_key" = 'household' or "plan_step_origins"."context_key" ~ '^home:[0-9a-f-]{36}:[a-f0-9]{64}$'),
	CONSTRAINT "plan_step_origins_key_chk" CHECK (length("plan_step_origins"."semantic_key") between 1 and 200),
	CONSTRAINT "plan_step_origins_hash_chk" CHECK ("plan_step_origins"."input_hash" ~ '^[a-f0-9]{64}$' and ("plan_step_origins"."reviewed_proposal_hash" is null or "plan_step_origins"."reviewed_proposal_hash" ~ '^[a-f0-9]{64}$')),
	CONSTRAINT "plan_step_origins_generated_chk" CHECK (jsonb_typeof("plan_step_origins"."generated_fields") = 'object' and not ("plan_step_origins"."generated_fields" ? 'dateProposal') and not ("plan_step_origins"."generated_fields" ? 'date_proposal')),
	CONSTRAINT "plan_step_origins_proposal_chk" CHECK ("plan_step_origins"."date_proposal" is null or jsonb_typeof("plan_step_origins"."date_proposal") = 'object')
);
--> statement-breakpoint
ALTER TABLE "plan_step_origins" ADD CONSTRAINT "plan_step_origins_step_id_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_step_origins" ADD CONSTRAINT "plan_step_origins_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_step_origins" ADD CONSTRAINT "plan_step_origins_superseded_by_step_id_steps_id_fk" FOREIGN KEY ("superseded_by_step_id") REFERENCES "public"."steps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_step_origins_plan_idx" ON "plan_step_origins" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "plan_step_origins_successor_idx" ON "plan_step_origins" USING btree ("superseded_by_step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_step_origins_active_uidx" ON "plan_step_origins" USING btree ("plan_id","context_key","semantic_key") WHERE "plan_step_origins"."superseded_at" is null and "plan_step_origins"."earlier_at" is null and "plan_step_origins"."dismissed_at" is null;