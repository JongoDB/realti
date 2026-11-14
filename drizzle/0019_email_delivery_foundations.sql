CREATE TABLE "mail_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"envelope_id" uuid,
	"kind" text NOT NULL,
	"user_id" text,
	"recipient_hash" text NOT NULL,
	"hash_key_version" text NOT NULL,
	"reserved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"outcome" text DEFAULT 'reserved' NOT NULL,
	"provider_id" text,
	CONSTRAINT "mail_attempts_kind" CHECK ("mail_attempts"."kind" in ('magic_link','invitation','offer','notification','security_notice')),
	CONSTRAINT "mail_attempts_outcome" CHECK ("mail_attempts"."outcome" in ('reserved','accepted','delivered','delayed','failed','unknown','bounced','complained','suppressed'))
);
--> statement-breakpoint
CREATE TABLE "mail_suppressions" (
	"recipient_hash" text NOT NULL,
	"hash_key_version" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mail_suppressions_hash_key_version_recipient_hash_pk" PRIMARY KEY("hash_key_version","recipient_hash"),
	CONSTRAINT "mail_suppressions_reason" CHECK ("mail_suppressions"."reason" in ('bounced','complained','suppressed'))
);
--> statement-breakpoint
CREATE TABLE "mail_webhook_receipts" (
	"event_id" text PRIMARY KEY NOT NULL,
	"provider_id" text NOT NULL,
	"recipient_hash" text,
	"hash_key_version" text,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "mail_webhook_receipts_status" CHECK ("mail_webhook_receipts"."status" in ('sent','delivered','delayed','failed','bounced','complained','suppressed'))
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"search_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"batch_on" date NOT NULL,
	"reminders" boolean DEFAULT false NOT NULL,
	"digest" boolean DEFAULT false NOT NULL,
	"counts" jsonb,
	"fingerprint" text,
	"preference_revision" integer,
	"user_revision" integer,
	"template_version" integer DEFAULT 1 NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"first_attempt_at" timestamp with time zone,
	"signing_issued_at" timestamp with time zone,
	"signing_key_version" text,
	"sender_fingerprint" text,
	"recipient_hash" text,
	"hash_key_version" text,
	"evaluated_at" timestamp with time zone,
	"retry_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"runtime_generation" integer,
	"provider_id" text,
	"reason" text,
	CONSTRAINT "notification_deliveries_daily" UNIQUE("search_id","user_id","batch_on"),
	CONSTRAINT "notification_deliveries_state" CHECK ("notification_deliveries"."state" in ('pending','claimed','accepted','delivered','skipped','failed','unknown')),
	CONSTRAINT "notification_deliveries_attempts" CHECK ("notification_deliveries"."attempt_count" between 0 and 3),
	CONSTRAINT "notification_deliveries_reason" CHECK ("notification_deliveries"."reason" in ('ineligible','suppressed','expired','attempt_limit','retry_window','transport','timeout','server','concurrent','rate_limit','daily_quota','monthly_quota','configuration','payload_mismatch','recipient','schema','bounced','complained','failed','suppressed_by_provider'))
);
--> statement-breakpoint
CREATE TABLE "notification_opportunities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"search_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"step_id" uuid,
	"due_on" date,
	"lead" integer,
	"zone" text,
	"cutoff" timestamp with time zone,
	"window_start" timestamp with time zone,
	"window_end" timestamp with time zone,
	"reporting_from" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"fingerprint" text NOT NULL,
	"coordinator" boolean DEFAULT false NOT NULL,
	"warning" boolean DEFAULT false NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempted_at" timestamp with time zone,
	"envelope_id" uuid,
	CONSTRAINT "notification_opportunities_step" UNIQUE("step_id","user_id","due_on","lead"),
	CONSTRAINT "notification_opportunities_week" UNIQUE("search_id","user_id","window_end"),
	CONSTRAINT "notification_opportunities_state" CHECK ("notification_opportunities"."state" in ('pending','selected','accepted','delivered','skipped','failed','unknown')),
	CONSTRAINT "notification_opportunities_kind" CHECK (("notification_opportunities"."kind" = 'reminder' and "notification_opportunities"."step_id" is not null and "notification_opportunities"."due_on" is not null and "notification_opportunities"."lead" is not null and "notification_opportunities"."lead" in (0,1,3) and "notification_opportunities"."window_start" is null and "notification_opportunities"."window_end" is null and "notification_opportunities"."reporting_from" is null) or ("notification_opportunities"."kind" = 'digest' and "notification_opportunities"."step_id" is null and "notification_opportunities"."due_on" is null and "notification_opportunities"."lead" is null and "notification_opportunities"."zone" is null and "notification_opportunities"."cutoff" is null and "notification_opportunities"."window_start" is not null and "notification_opportunities"."window_end" is not null and "notification_opportunities"."window_end" > "notification_opportunities"."window_start" and "notification_opportunities"."reporting_from" is not null))
);
--> statement-breakpoint
CREATE TABLE "notification_preferences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"search_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"reminders" boolean DEFAULT false NOT NULL,
	"digest" boolean DEFAULT false NOT NULL,
	"copies" boolean DEFAULT false NOT NULL,
	"reminders_enabled_at" timestamp with time zone,
	"digest_enabled_at" timestamp with time zone,
	"reminder_copy_version" integer,
	"digest_copy_version" integer,
	"revision" integer DEFAULT 0 NOT NULL,
	"access_epoch" jsonb,
	CONSTRAINT "notification_preferences_search_user" UNIQUE("search_id","user_id"),
	CONSTRAINT "notification_preferences_copies" CHECK (not "notification_preferences"."copies" or "notification_preferences"."reminders"),
	CONSTRAINT "notification_preferences_consent" CHECK ((not "notification_preferences"."reminders" or ("notification_preferences"."reminders_enabled_at" is not null and "notification_preferences"."reminder_copy_version" is not null)) and (not "notification_preferences"."digest" or ("notification_preferences"."digest_enabled_at" is not null and "notification_preferences"."digest_copy_version" is not null)))
);
--> statement-breakpoint
CREATE TABLE "notification_runtime" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"sender_origin" text,
	"project_id" text,
	"generation" integer DEFAULT 0 NOT NULL,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"run_started_at" timestamp with time zone,
	"last_success_at" timestamp with time zone,
	"cursor" uuid,
	"batch_on" date,
	"capture_started_at" timestamp with time zone,
	"next_attempt_at" timestamp with time zone,
	"mail_lease_token" uuid,
	"mail_lease_expires_at" timestamp with time zone,
	"paused_until" timestamp with time zone,
	"pause_reason" text,
	"hash_key_checks" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "notification_runtime_key_checks" CHECK (jsonb_typeof("notification_runtime"."hash_key_checks") = 'object'),
	CONSTRAINT "notification_runtime_singleton" CHECK ("notification_runtime"."id" = 1),
	CONSTRAINT "notification_runtime_generation" CHECK ("notification_runtime"."generation" >= 0),
	CONSTRAINT "notification_runtime_pause_reason" CHECK ("notification_runtime"."pause_reason" in ('daily_quota','monthly_quota','configuration','payload_mismatch'))
);
--> statement-breakpoint
CREATE TABLE "notification_users" (
	"user_id" text PRIMARY KEY NOT NULL,
	"stop_all" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"disabled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "mail_attempts" ADD CONSTRAINT "mail_attempts_envelope_id_notification_deliveries_id_fk" FOREIGN KEY ("envelope_id") REFERENCES "public"."notification_deliveries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mail_attempts" ADD CONSTRAINT "mail_attempts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opportunities" ADD CONSTRAINT "notification_opportunities_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opportunities" ADD CONSTRAINT "notification_opportunities_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opportunities" ADD CONSTRAINT "notification_opportunities_step_id_steps_id_fk" FOREIGN KEY ("step_id") REFERENCES "public"."steps"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_opportunities" ADD CONSTRAINT "notification_opportunities_envelope_id_notification_deliveries_id_fk" FOREIGN KEY ("envelope_id") REFERENCES "public"."notification_deliveries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_search_id_searches_id_fk" FOREIGN KEY ("search_id") REFERENCES "public"."searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_users" ADD CONSTRAINT "notification_users_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mail_attempts_time" ON "mail_attempts" USING btree ("reserved_at");--> statement-breakpoint
CREATE INDEX "mail_attempts_recipient" ON "mail_attempts" USING btree ("hash_key_version","recipient_hash","reserved_at");--> statement-breakpoint
CREATE INDEX "mail_attempts_envelope" ON "mail_attempts" USING btree ("envelope_id");--> statement-breakpoint
CREATE INDEX "mail_attempts_user" ON "mail_attempts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "mail_attempts_provider" ON "mail_attempts" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "mail_webhook_receipts_time" ON "mail_webhook_receipts" USING btree ("processed_at");--> statement-breakpoint
CREATE INDEX "mail_webhook_receipts_provider" ON "mail_webhook_receipts" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_user" ON "notification_deliveries" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_due" ON "notification_deliveries" USING btree ("state","retry_at");--> statement-breakpoint
CREATE INDEX "notification_deliveries_payload_expiry" ON "notification_deliveries" USING btree ("expires_at") WHERE "notification_deliveries"."counts" is not null;--> statement-breakpoint
CREATE INDEX "notification_deliveries_provider" ON "notification_deliveries" USING btree ("provider_id");--> statement-breakpoint
CREATE INDEX "notification_opportunities_user" ON "notification_opportunities" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "notification_opportunities_search_state" ON "notification_opportunities" USING btree ("search_id","state","expires_at");--> statement-breakpoint
CREATE INDEX "notification_opportunities_envelope" ON "notification_opportunities" USING btree ("envelope_id");--> statement-breakpoint
CREATE INDEX "notification_preferences_user" ON "notification_preferences" USING btree ("user_id");