CREATE TABLE "rule_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_type" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"source_id" text,
	"state" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"cursor" text,
	"lease_until" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rule_jobs_idempotency_idx" UNIQUE("job_type","idempotency_key"),
	CONSTRAINT "rule_jobs_state" CHECK ("rule_jobs"."state" IN ('pending','leased','succeeded','failed','postponed','uncertain')),
	CONSTRAINT "rule_jobs_attempts" CHECK ("rule_jobs"."attempts" BETWEEN 0 AND 3)
);
--> statement-breakpoint
CREATE TABLE "rule_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"budget_bucket" text NOT NULL,
	"period" text NOT NULL,
	"reserved_credits" integer DEFAULT 0 NOT NULL,
	"actual_credits" integer,
	"reserved_input_tokens" integer DEFAULT 0 NOT NULL,
	"reserved_output_tokens" integer DEFAULT 0 NOT NULL,
	"actual_input_tokens" integer,
	"actual_output_tokens" integer,
	"reserved_cost_micros" bigint DEFAULT 0 NOT NULL,
	"actual_cost_micros" bigint,
	"reserved_at" timestamp with time zone DEFAULT now() NOT NULL,
	"settled_at" timestamp with time zone,
	CONSTRAINT "rule_usage_job_idx" UNIQUE("job_id"),
	CONSTRAINT "rule_usage_nonnegative" CHECK ("rule_usage"."reserved_credits" >= 0 AND "rule_usage"."actual_credits" >= 0 AND "rule_usage"."reserved_input_tokens" >= 0 AND "rule_usage"."reserved_output_tokens" >= 0 AND "rule_usage"."actual_input_tokens" >= 0 AND "rule_usage"."actual_output_tokens" >= 0 AND "rule_usage"."reserved_cost_micros" >= 0 AND "rule_usage"."actual_cost_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "rule_jobs" ADD CONSTRAINT "rule_jobs_source_id_rule_sources_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."rule_sources"("source_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rule_usage" ADD CONSTRAINT "rule_usage_job_id_rule_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."rule_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "rule_jobs_source_idx" ON "rule_jobs" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX "rule_usage_budget_idx" ON "rule_usage" USING btree ("provider","budget_bucket","period");