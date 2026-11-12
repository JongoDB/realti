CREATE TABLE "deals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"home_id" uuid,
	"home_snapshot" jsonb NOT NULL,
	"origin_offer_intent_id" uuid,
	"status" text NOT NULL,
	"effective_on" date NOT NULL,
	"closed_on" date,
	"terminated_on" date,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deals_status_chk" CHECK ("deals"."status" in ('under_contract', 'closed', 'terminated')),
	CONSTRAINT "deals_dates_chk" CHECK (("deals"."status" = 'under_contract' and "deals"."closed_on" is null and "deals"."terminated_on" is null) or ("deals"."status" = 'closed' and "deals"."closed_on" is not null and "deals"."closed_on" >= "deals"."effective_on" and "deals"."terminated_on" is null) or ("deals"."status" = 'terminated' and "deals"."terminated_on" is not null and "deals"."terminated_on" >= "deals"."effective_on" and "deals"."closed_on" is null)),
	CONSTRAINT "deals_snapshot_object_chk" CHECK (jsonb_typeof("deals"."home_snapshot") = 'object' and "deals"."home_snapshot" ?& array['addressLine','city','state','zip'] and "deals"."home_snapshot" - array['addressLine','city','state','zip'] = '{}'::jsonb),
	CONSTRAINT "deals_snapshot_addressLine_chk" CHECK (jsonb_typeof("deals"."home_snapshot"->'addressLine') in ('string','null')),
	CONSTRAINT "deals_snapshot_city_chk" CHECK (jsonb_typeof("deals"."home_snapshot"->'city') in ('string','null')),
	CONSTRAINT "deals_snapshot_state_chk" CHECK (jsonb_typeof("deals"."home_snapshot"->'state') in ('string','null')),
	CONSTRAINT "deals_snapshot_zip_chk" CHECK (jsonb_typeof("deals"."home_snapshot"->'zip') in ('string','null'))
);
--> statement-breakpoint
CREATE TABLE "document_grants" (
	"document_id" uuid NOT NULL,
	"participant_id" uuid NOT NULL,
	"granted_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_grants_document_id_participant_id_pk" PRIMARY KEY("document_id","participant_id")
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"deal_id" uuid,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"uploaded_by_user_id" text,
	"storage_ref" text,
	"mime_type" text,
	"byte_size" bigint,
	"content_sha256" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_type_chk" CHECK ("documents"."type" in ('preapproval_letter','buyer_agreement','purchase_contract','disclosure','hoa_package','condo_package','inspection_report','loan_estimate','closing_disclosure')),
	CONSTRAINT "documents_title_chk" CHECK (char_length("documents"."title") between 1 and 200),
	CONSTRAINT "documents_size_chk" CHECK ("documents"."byte_size" is null or "documents"."byte_size" > 0),
	CONSTRAINT "documents_hash_chk" CHECK ("documents"."content_sha256" is null or "documents"."content_sha256" ~ '^[0-9a-fA-F]{64}$')
);
--> statement-breakpoint
CREATE TABLE "participants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"deal_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"invited_by_user_id" text,
	"legacy_membership_id" uuid,
	"legacy_invite_epoch" uuid,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "participants_role_chk" CHECK ("participants"."role" in ('agent','lender','title','attorney','inspector','insurance')),
	CONSTRAINT "participants_membership_role_chk" CHECK ("participants"."role" = 'agent' or "participants"."legacy_membership_id" is null)
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"search_id" uuid NOT NULL,
	"facts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_facts_object_chk" CHECK (jsonb_typeof("plans"."facts") = 'object'),
	CONSTRAINT "plans_financing_type_chk" CHECK ("plans"."facts"->'financing_type' is null or "plans"."facts"->'financing_type' = 'null'::jsonb or "plans"."facts"->'financing_type' in ('"cash"'::jsonb, '"conventional"'::jsonb, '"fha"'::jsonb, '"va"'::jsonb, '"usda"'::jsonb, '"other"'::jsonb)),
	CONSTRAINT "plans_first_time_buyer_chk" CHECK ("plans"."facts"->'first_time_buyer' is null or jsonb_typeof("plans"."facts"->'first_time_buyer') in ('boolean', 'null')),
	CONSTRAINT "plans_home_to_sell_chk" CHECK ("plans"."facts"->'home_to_sell' is null or jsonb_typeof("plans"."facts"->'home_to_sell') in ('boolean', 'null')),
	CONSTRAINT "plans_hoa_or_condo_chk" CHECK ("plans"."facts"->'hoa_or_condo' is null or jsonb_typeof("plans"."facts"->'hoa_or_condo') in ('boolean', 'null')),
	CONSTRAINT "plans_well_chk" CHECK ("plans"."facts"->'well' is null or jsonb_typeof("plans"."facts"->'well') in ('boolean', 'null')),
	CONSTRAINT "plans_septic_chk" CHECK ("plans"."facts"->'septic' is null or jsonb_typeof("plans"."facts"->'septic') in ('boolean', 'null'))
);
--> statement-breakpoint
CREATE TABLE "step_documents" (
	"step_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"shared_with_participant_id" uuid,
	CONSTRAINT "step_documents_step_id_document_id_pk" PRIMARY KEY("step_id","document_id")
);
--> statement-breakpoint
CREATE TABLE "steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"plan_id" uuid NOT NULL,
	"deal_id" uuid,
	"title" text NOT NULL,
	"domain" text NOT NULL,
	"owner_role" text NOT NULL,
	"assigned_user_id" text,
	"reason" text NOT NULL,
	"status" text DEFAULT 'todo' NOT NULL,
	"due_on" date,
	"source_kind" text NOT NULL,
	"source_url" text,
	"source_quote" text,
	"source_document_id" uuid,
	"source_locator" text,
	"source_rule_key" text,
	"source_rule_version" text,
	"counts_from_key" text,
	"counts_from_on" date,
	"period_days" integer,
	"day_basis" text,
	"counting_convention" jsonb,
	"completed_at" timestamp with time zone,
	"completed_by_user_id" text,
	"completed_actor_erased" boolean DEFAULT false NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "steps_title_chk" CHECK (char_length("steps"."title") between 1 and 200),
	CONSTRAINT "steps_reason_chk" CHECK (char_length("steps"."reason") between 1 and 4000),
	CONSTRAINT "steps_domain_chk" CHECK ("steps"."domain" in ('general','financing','title','inspection','insurance')),
	CONSTRAINT "steps_owner_role_chk" CHECK ("steps"."owner_role" in ('buyer','partner','agent','lender','title','attorney','inspector','insurance')),
	CONSTRAINT "steps_status_chk" CHECK ("steps"."status" in ('todo','in_progress','done')),
	CONSTRAINT "steps_completion_chk" CHECK (("steps"."status" = 'done' and "steps"."completed_at" is not null and (("steps"."completed_by_user_id" is not null and not "steps"."completed_actor_erased") or "steps"."completed_actor_erased")) or ("steps"."status" <> 'done' and "steps"."completed_at" is null and "steps"."completed_by_user_id" is null and not "steps"."completed_actor_erased")),
	CONSTRAINT "steps_source_kind_chk" CHECK ("steps"."source_kind" in ('manual','state_rule','document')),
	CONSTRAINT "steps_source_url_chk" CHECK ("steps"."source_url" is null or (char_length("steps"."source_url") <= 2000 and "steps"."source_url" ~ '^https://[^[:space:]]+$')),
	CONSTRAINT "steps_source_quote_chk" CHECK ("steps"."source_quote" is null or char_length("steps"."source_quote") <= 20000),
	CONSTRAINT "steps_source_locator_chk" CHECK ("steps"."source_locator" is null or char_length("steps"."source_locator") <= 500),
	CONSTRAINT "steps_source_rule_key_chk" CHECK ("steps"."source_rule_key" is null or char_length("steps"."source_rule_key") <= 200),
	CONSTRAINT "steps_source_rule_version_chk" CHECK ("steps"."source_rule_version" is null or char_length("steps"."source_rule_version") <= 200),
	CONSTRAINT "steps_source_fields_chk" CHECK (("steps"."source_kind" = 'manual' and ("steps"."source_url" is null) = ("steps"."source_quote" is null) and "steps"."source_document_id" is null and "steps"."source_rule_key" is null and "steps"."source_rule_version" is null) or ("steps"."source_kind" = 'state_rule' and "steps"."source_url" is not null and "steps"."source_quote" is not null and "steps"."source_rule_key" is not null and "steps"."source_rule_version" is not null and "steps"."source_document_id" is null) or ("steps"."source_kind" = 'document' and "steps"."source_quote" is not null and "steps"."source_url" is null and "steps"."source_rule_key" is null and "steps"."source_rule_version" is null)),
	CONSTRAINT "steps_counts_from_key_chk" CHECK ("steps"."counts_from_key" is null or char_length("steps"."counts_from_key") <= 200),
	CONSTRAINT "steps_period_days_chk" CHECK ("steps"."period_days" is null or "steps"."period_days" between 0 and 3660),
	CONSTRAINT "steps_day_basis_chk" CHECK ("steps"."day_basis" is null or "steps"."day_basis" in ('calendar','business')),
	CONSTRAINT "steps_period_fields_chk" CHECK (("steps"."period_days" is null and "steps"."day_basis" is null and "steps"."counts_from_key" is null) or ("steps"."period_days" is not null and "steps"."day_basis" is not null and "steps"."counts_from_key" is not null)),
	CONSTRAINT "steps_counting_convention_chk" CHECK ("steps"."counting_convention" is null or jsonb_typeof("steps"."counting_convention") = 'object')
);
--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_origin_offer_intent_id_offer_intents_id_fk" FOREIGN KEY ("origin_offer_intent_id") REFERENCES "public"."offer_intents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deals" ADD CONSTRAINT "deals_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_grants" ADD CONSTRAINT "document_grants_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_grants" ADD CONSTRAINT "document_grants_participant_id_participants_id_fk" FOREIGN KEY ("participant_id") REFERENCES "public"."participants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_grants" ADD CONSTRAINT "document_grants_granted_by_user_id_user_id_fk" FOREIGN KEY ("granted_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_user_id_user_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_invited_by_user_id_user_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "participants" ADD CONSTRAINT "participants_legacy_membership_id_memberships_id_fk" FOREIGN KEY ("legacy_membership_id") REFERENCES "public"."memberships"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_documents" ADD CONSTRAINT "step_documents_step_id_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_documents" ADD CONSTRAINT "step_documents_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_documents" ADD CONSTRAINT "step_documents_shared_with_participant_id_participants_id_fk" FOREIGN KEY ("shared_with_participant_id") REFERENCES "public"."participants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_deal_id_deals_id_fk" FOREIGN KEY ("deal_id") REFERENCES "public"."deals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_assigned_user_id_user_id_fk" FOREIGN KEY ("assigned_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_completed_by_user_id_user_id_fk" FOREIGN KEY ("completed_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "steps" ADD CONSTRAINT "steps_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deals_plan_idx" ON "deals" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "deals_home_idx" ON "deals" USING btree ("home_id");--> statement-breakpoint
CREATE INDEX "deals_offer_idx" ON "deals" USING btree ("origin_offer_intent_id");--> statement-breakpoint
CREATE INDEX "deals_creator_idx" ON "deals" USING btree ("created_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "deals_one_active_uidx" ON "deals" USING btree ("plan_id") WHERE "deals"."status" = 'under_contract';--> statement-breakpoint
CREATE INDEX "document_grants_participant_idx" ON "document_grants" USING btree ("participant_id");--> statement-breakpoint
CREATE INDEX "document_grants_granter_idx" ON "document_grants" USING btree ("granted_by_user_id");--> statement-breakpoint
CREATE INDEX "documents_plan_idx" ON "documents" USING btree ("plan_id");--> statement-breakpoint
CREATE INDEX "documents_deal_idx" ON "documents" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "documents_uploader_idx" ON "documents" USING btree ("uploaded_by_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "participants_active_user_uidx" ON "participants" USING btree ("deal_id","user_id") WHERE "participants"."removed_at" is null;--> statement-breakpoint
CREATE INDEX "participants_deal_idx" ON "participants" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "participants_user_idx" ON "participants" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "participants_inviter_idx" ON "participants" USING btree ("invited_by_user_id");--> statement-breakpoint
CREATE INDEX "participants_membership_idx" ON "participants" USING btree ("legacy_membership_id");--> statement-breakpoint
CREATE UNIQUE INDEX "plans_search_uidx" ON "plans" USING btree ("search_id");--> statement-breakpoint
CREATE INDEX "step_documents_document_idx" ON "step_documents" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "step_documents_participant_idx" ON "step_documents" USING btree ("shared_with_participant_id");--> statement-breakpoint
CREATE INDEX "steps_scope_status_due_idx" ON "steps" USING btree ("plan_id","deal_id","status","due_on");--> statement-breakpoint
CREATE INDEX "steps_deal_idx" ON "steps" USING btree ("deal_id");--> statement-breakpoint
CREATE INDEX "steps_assignee_idx" ON "steps" USING btree ("assigned_user_id");--> statement-breakpoint
CREATE INDEX "steps_source_document_idx" ON "steps" USING btree ("source_document_id");--> statement-breakpoint
CREATE INDEX "steps_completer_idx" ON "steps" USING btree ("completed_by_user_id");--> statement-breakpoint
CREATE INDEX "steps_creator_idx" ON "steps" USING btree ("created_by_user_id");