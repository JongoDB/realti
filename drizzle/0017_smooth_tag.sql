CREATE TABLE "plan_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"step_id" uuid,
	"deal_id" uuid,
	"actor_user_id" text,
	"actor_role" text NOT NULL,
	"actor_erased" boolean DEFAULT false NOT NULL,
	"event" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"mutation_id" uuid,
	"parent_event_id" uuid,
	CONSTRAINT "plan_events_event_chk" CHECK ("plan_events"."event" in ('plan.facts_saved', 'plan.context_changed', 'plan.steps_generated', 'plan.change_reviewed', 'plan.step_removed', 'step.date_confirmed', 'step.date_changed', 'step.assignment_changed', 'step.edited', 'step.started', 'step.reset', 'step.completed', 'step.reopened')),
	CONSTRAINT "plan_events_role_chk" CHECK ("plan_events"."actor_role" in ('buyer','partner','agent','lender','title','attorney','inspector','insurance')),
	CONSTRAINT "plan_events_payload_chk" CHECK (jsonb_typeof("plan_events"."payload") = 'object'),
	CONSTRAINT "plan_events_mutation_parent_chk" CHECK ("plan_events"."mutation_id" is null or "plan_events"."parent_event_id" is null)
);
--> statement-breakpoint
ALTER TABLE "plan_events" ADD CONSTRAINT "plan_events_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_events" ADD CONSTRAINT "plan_events_step_id_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."steps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_events" ADD CONSTRAINT "plan_events_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_events" ADD CONSTRAINT "plan_events_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plan_events" ADD CONSTRAINT "plan_events_parent_fk" FOREIGN KEY ("parent_event_id") REFERENCES "public"."plan_events"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_events_plan_time_idx" ON "plan_events" USING btree ("plan_id","created_at","id");--> statement-breakpoint
CREATE INDEX "plan_events_step_time_idx" ON "plan_events" USING btree ("step_id","created_at","id");--> statement-breakpoint
CREATE INDEX "plan_events_deal_idx" ON "plan_events" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "plan_events_actor_idx" ON "plan_events" USING btree ("actor_user_id");--> statement-breakpoint
CREATE INDEX "plan_events_parent_idx" ON "plan_events" USING btree ("parent_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plan_events_mutation_uidx" ON "plan_events" USING btree ("plan_id","mutation_id");